// OfflineStore: the store interface (see store.js) for a phone with weak or no signal.
//
// It sits in front of SupabaseStore and keeps the app usable without a connection:
//
//   mirror   A copy of the data held in memory and saved in this browser (IndexedDB).
//            Every screen reads from it, so the app opens and moves instantly.
//   outbox   Every change is applied to the mirror at once, written to localStorage,
//            and sent to Supabase in order as soon as there is a connection.
//   pull     The mirror is refreshed from Supabase: everything once in a while, the
//            last few weeks often.
//
// Rows created here get their id on the phone (a uuid), so a set logged offline keeps
// the same id once it reaches the database and a retried upload can't duplicate it.
//
// Not queued: adding a person, and editing or merging exercises. Those need a
// connection, because they change things everyone shares.

import { LocalStore } from "./store-local.js";

const OUTBOX_KEY = "workout-tracker:outbox:v1";
const ALIAS_KEY = "workout-tracker:id-alias:v1";
const META_KEY = "workout-tracker:sync-meta:v1";
const REJECTED_KEY = "workout-tracker:sync-rejected:v1";

/** Bump when schema.sql changes, so "the database is up to date" is checked again. */
export const SCHEMA_VERSION = 4;

const RECENT_DAYS = 21; // how far back the frequent pull looks
const SHARED_DAYS = 3; // training-together rows only matter on the day itself
const FULL_EVERY_MS = 12 * 60 * 60 * 1000; // everything, twice a day
const STALE_MS = 20 * 1000; // a screen asks for a pull when the mirror is older than this
const READ_WAIT_MS = 1200; // ...and waits this long for it before showing what it has
const OP_TIMEOUT_MS = 15 * 1000;
const PULL_TIMEOUT_MS = 25 * 1000;
const RETRY_MS = 15 * 1000;
const MAX_TRIES = 8; // for errors that are not clearly "no connection"

export const NEEDS_CONNECTION = "This needs a connection. Try again when you have signal.";

/**
 * Changes that are queued. `collection` marks methods that create a row: the row's id is
 * chosen here. `upsert` means sending it twice is harmless and replaying must overwrite.
 * `latest` gives a key: a newer change with the same key replaces an older one still waiting.
 */
const QUEUED = {
  createExercise: { collection: "exercises" },
  createWorkout: { collection: "workouts" },
  updateWorkout: {},
  deleteWorkout: {},
  addSet: { collection: "sets" },
  updateSet: {},
  deleteSet: {},
  saveRoutine: { collection: "routines", upsert: true },
  deleteRoutine: {},
  setExerciseSetting: {},
  setSharedDay: { latest: (args) => `${args[0]}|${args[1]}` },
};

/** Creates that carry the time they happened. */
const STAMPED = new Set(["createWorkout", "addSet"]);

/** Changes that go straight to the database and fail without a connection. */
const ONLINE_ONLY = new Set(["createUser", "updateExercise", "mergeExercises"]);

/** Tables that are small enough to fetch on every pull: [table, order columns, optional filter]. */
const SMALL_TABLES = [
  ["users", ["id"]],
  ["exercises", ["id"]],
  ["routines", ["id"]],
  ["exercise_settings", ["user_id", "exercise_id"]],
  ["shared_days", ["user_id", "date"], (q) => q.gte("date", isoDaysAgo(SHARED_DAYS))],
];

// Postgres / PostgREST codes that mean "this database is older than the app".
const OUTDATED_CODES = new Set(["42P01", "42703", "42501", "PGRST200", "PGRST204", "PGRST205"]);

// ---- small helpers ------------------------------------------------------------------------

function uuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s || "").trim().toLowerCase();

function isoDaysAgo(days, now = Date.now()) {
  const d = new Date(now - days * 86400000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Timed out"), { timeout: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * What a failed upload means:
 *   "duplicate"  the row (or one with the same name / day) is already there
 *   "schema"     the database is older than this app: keep the change and wait
 *   "rejected"   the database will never accept it: drop it and say so
 *   "gone"       the row it changes no longer exists: drop it quietly
 *   "retry"      no connection, a timeout, or a server hiccup: try again later
 */
export function classifyError(err) {
  const code = String(err?.cause?.code ?? err?.code ?? "");
  if (code === "23505") return "duplicate";
  if (OUTDATED_CODES.has(code)) return "schema";
  if (code === "PGRST116") return "gone";
  if (/^(22|23)[0-9A-Z]{3}$/.test(code)) return "rejected";
  return "retry";
}

function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

// ---- the mirror ---------------------------------------------------------------------------

/** A LocalStore whose "database" is an object in memory instead of a localStorage string. */
class MirrorStore extends LocalStore {
  constructor() {
    super(null);
    this.db = null;
    this.onSave = () => {};
  }
  _load() {
    if (!this.db) throw new Error("Your data hasn't been loaded on this phone yet.");
    return this.db;
  }
  _save(db) {
    this.db = db;
    this.onSave();
  }
}

/** Collections every mirror must have, so LocalStore code never meets `undefined`. */
function shape(db) {
  const out = { ...db };
  for (const key of ["users", "exercises", "workouts", "sets", ...SMALL_TABLES.map(([t]) => t)]) {
    if (!Array.isArray(out[key])) out[key] = [];
  }
  for (const ex of out.exercises) {
    if (!Array.isArray(ex.muscles)) ex.muscles = [];
    if (!ex.kind) ex.kind = "strength";
  }
  for (const w of out.workouts) if (!Array.isArray(w.tags)) w.tags = [];
  return out;
}

/** Put a pull of the last few weeks into a full mirror. */
export function mergeRecent(db, recent, since) {
  const replaced = new Set(recent.workouts.map((w) => w.id));
  for (const w of db.workouts) if (w.date >= since) replaced.add(w.id);
  const out = { ...db };
  for (const [table] of SMALL_TABLES) if (Array.isArray(recent[table])) out[table] = recent[table];
  out.workouts = db.workouts.filter((w) => !replaced.has(w.id)).concat(recent.workouts);
  out.sets = db.sets.filter((s) => !replaced.has(s.workout_id)).concat(recent.sets);
  return out;
}

// ---- where the mirror is kept between visits ------------------------------------------------

const IDB_NAME = "workout-tracker";
const IDB_STORE = "kv";
const MIRROR_ID = "mirror:v1";

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbRun(mode, fn) {
  return openIdb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, mode);
        const req = fn(tx.objectStore(IDB_STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req ? req.result : undefined);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

/** Where a mirror is kept. `namespace` keeps a practice copy apart from the real one. */
export function idbPersist(namespace = "") {
  const id = MIRROR_ID + namespace;
  return {
    load: () => idbRun("readonly", (s) => s.get(id)),
    save: (db) => idbRun("readwrite", (s) => s.put(db, id)),
    clear: () => idbRun("readwrite", (s) => s.delete(id)),
  };
}

// ---- reading whole tables from Supabase ------------------------------------------------------

function raise(error) {
  throw Object.assign(new Error(error.message || String(error)), { cause: error });
}

async function fetchAll(db, table, order, filter = (q) => q) {
  const size = 1000; // the API returns at most 1000 rows per request
  const rows = [];
  for (let from = 0; ; from += size) {
    let q = filter(db.from(table).select("*"));
    for (const col of order) q = q.order(col, { ascending: true });
    const { data, error } = await q.range(from, from + size - 1);
    if (error) raise(error);
    rows.push(...(data || []));
    if (!data || data.length < size) return rows;
  }
}

/** The two pulls, on a supabase-js client. */
export function supabaseSource(db) {
  const small = async () => {
    const lists = await Promise.all(SMALL_TABLES.map(([table, order, filter]) => fetchAll(db, table, order, filter)));
    return Object.fromEntries(SMALL_TABLES.map(([table], i) => [table, lists[i]]));
  };
  return {
    async pullAll() {
      const [tables, workouts, sets] = await Promise.all([
        small(),
        fetchAll(db, "workouts", ["id"]),
        fetchAll(db, "sets", ["id"]),
      ]);
      return { ...tables, workouts, sets };
    },
    async pullRecent(since) {
      const [tables, workouts] = await Promise.all([
        small(),
        fetchAll(db, "workouts", ["id"], (q) => q.gte("date", since)),
      ]);
      const sets = [];
      const ids = workouts.map((w) => w.id);
      for (let i = 0; i < ids.length; i += 80) {
        const chunk = ids.slice(i, i + 80);
        sets.push(...(await fetchAll(db, "sets", ["id"], (q) => q.in("workout_id", chunk))));
      }
      return { ...tables, workouts, sets };
    },
  };
}

// ---- the store ----------------------------------------------------------------------------

export class OfflineStore {
  /**
   * @param {object} o
   * @param {() => Promise<{remote: object, source: object}>} o.loadRemote  the real store and its pulls
   * @param {{load: Function, save: Function}} [o.persist]  where the mirror is kept
   * @param {Storage} [o.storage]  where the outbox is kept (must write synchronously)
   * @param {() => boolean} [o.isOnline]
   * @param {string} [o.namespace]  suffix for everything saved, so a practice store can't mix with the real one
   */
  constructor({ loadRemote, persist, storage = globalThis.localStorage, isOnline, namespace = "" } = {}) {
    this.mode = "supabase";
    this.offlineCapable = true;
    this.loadRemote = loadRemote;
    this.namespace = namespace;
    this.persist = persist || idbPersist(namespace);
    this.storage = storage;
    this.isOnline = isOnline || (() => globalThis.navigator?.onLine !== false);
    this.mirror = new MirrorStore();
    this.mirror.onSave = () => this._persistSoon();
    this.memory = {}; // stand-in when localStorage is unavailable
    this.inFlight = new Set();
    this.listeners = new Set();
    this.dataListeners = new Set();
    this.schemaOutdated = false;
    this.syncing = false;
    this.lastCycleOk = null;
    this.cycle = null;
    this.again = false;
    this.wantFull = false;
    this.wantPull = false;
    this.lastPullHash = null;

    // Every public method of the local store, routed by what it does.
    for (let proto = LocalStore.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === "constructor" || name.startsWith("_") || name in this) continue;
        if (typeof proto[name] !== "function") continue;
        if (QUEUED[name]) this[name] = (...args) => this._write(name, args);
        else if (ONLINE_ONLY.has(name)) this[name] = (...args) => this._direct(name, args);
        else this[name] = (...args) => this._read(name, args);
      }
    }
  }

  // ---- small persistent values ---------------------------------------------------------

  _get(key, fallback) {
    key += this.namespace;
    try {
      const raw = this.storage ? this.storage.getItem(key) : this.memory[key];
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return key in this.memory ? JSON.parse(this.memory[key]) : fallback;
    }
  }

  _set(key, value) {
    key += this.namespace;
    const raw = JSON.stringify(value);
    this.memory[key] = raw;
    try {
      if (this.storage) this.storage.setItem(key, raw);
      return true;
    } catch {
      return false;
    }
  }

  _ops() {
    return this._get(OUTBOX_KEY, []);
  }
  _meta() {
    return this._get(META_KEY, {});
  }
  _patchMeta(patch) {
    this._set(META_KEY, { ...this._meta(), ...patch });
  }

  // ---- status ---------------------------------------------------------------------------

  /** { online, pending, syncing, rejected: [{what, why, at}], lastSync, loaded } */
  get status() {
    return {
      online: this.isOnline(),
      pending: this._ops().length,
      syncing: this.syncing,
      rejected: this._get(REJECTED_KEY, []),
      lastSync: this._meta().lastPull || null,
      loaded: Boolean(this.mirror.db),
    };
  }

  /** Call `fn(status)` whenever the sync status changes. Returns an unsubscribe function. */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Call `fn()` when a pull brought in something new from the database. */
  onData(fn) {
    this.dataListeners.add(fn);
    return () => this.dataListeners.delete(fn);
  }

  _emit() {
    const status = this.status;
    for (const fn of this.listeners) {
      try {
        fn(status);
      } catch {
        /* a listener must not break syncing */
      }
    }
  }

  clearRejected() {
    this._set(REJECTED_KEY, []);
    this._emit();
  }

  // ---- start-up -------------------------------------------------------------------------

  /**
   * Load the saved mirror and start syncing. The first time on a device there is no mirror
   * yet, so this waits for a full pull and fails without a connection.
   */
  async init() {
    let saved = null;
    try {
      saved = await this.persist.load();
    } catch {
      saved = null;
    }
    if (saved && Array.isArray(saved.users)) {
      this.mirror.db = shape(saved);
      await this._replay();
      this.sync();
    } else {
      this.wantFull = true;
      await this.sync();
      if (!this.mirror.db && !this.schemaOutdated) {
        throw new Error(
          this.isOnline()
            ? "Couldn't load your workouts. Check your connection and try again."
            : "You're offline, and this phone hasn't saved your workouts yet. Open the app once with a connection.",
        );
      }
    }
    this._listen();
    return this;
  }

  _listen() {
    const w = globalThis.window;
    if (!w || this.listening) return;
    this.listening = true;
    w.addEventListener("online", () => {
      this._emit();
      this.sync();
    });
    w.addEventListener("offline", () => this._emit());
    w.addEventListener("storage", (e) => {
      // Another tab queued something: show it here too.
      if (e.key === OUTBOX_KEY + this.namespace && this.mirror.db) this._replay().then(() => this._emit());
    });
    globalThis.document?.addEventListener("visibilitychange", () => {
      if (globalThis.document.visibilityState === "visible") this.sync();
      else this._persistNow();
    });
    w.addEventListener("pagehide", () => this._persistNow());
    setInterval(() => {
      if (this.isOnline() && (this._ops().length || this.lastCycleOk === false)) this.sync();
    }, RETRY_MS);
  }

  async checkSchema() {
    if (this.schemaOutdated) return { ok: false };
    if (this._meta().schemaOk === SCHEMA_VERSION) return { ok: true };
    if (!this.isOnline()) return { ok: true }; // can't tell: the app runs from the mirror
    try {
      const { remote } = await this._remote();
      const result = await withTimeout(remote.checkSchema(), 8000);
      if (!result.ok) this.schemaOutdated = true;
      return result;
    } catch {
      return { ok: true };
    }
  }

  // ---- reads ----------------------------------------------------------------------------

  async _read(method, args) {
    await this._fresh();
    return this.mirror[method](...this._aliased(args));
  }

  /** Before a read: ask for a pull if the mirror is old, and wait a moment for it. */
  async _fresh() {
    if (!this.mirror.db || !this.isOnline()) return;
    if (Date.now() - (this._meta().lastPull || 0) < STALE_MS) return;
    this.wantPull = true;
    const cycle = this.sync();
    // After a failed or slow sync, screens stop waiting until one works again.
    if (this.lastCycleOk === false) return;
    await Promise.race([cycle, sleep(READ_WAIT_MS)]);
  }

  /** Raw rows of every table, for the backup. From the database when it can be reached. */
  async exportAll() {
    if (this.isOnline()) {
      try {
        await this._drain();
        if (!this._ops().length) {
          const { remote } = await this._remote();
          return await withTimeout(remote.exportAll(), 30000);
        }
      } catch {
        /* fall back to the copy on this phone */
      }
    }
    return this.mirror.exportAll();
  }

  // ---- writes ---------------------------------------------------------------------------

  async _write(method, args) {
    args = this._aliased(args);
    const spec = QUEUED[method];
    if (spec.collection && isObject(args[0]) && !args[0].id) args[0] = { ...args[0], id: uuid() };
    // A set logged in a dead spot keeps the time it was done, not the time it was uploaded.
    if (STAMPED.has(method) && !args[0].created_at) args[0] = { ...args[0], created_at: new Date().toISOString() };
    const result = await this.mirror[method](...args); // throws on bad input: nothing is queued
    if (!this._cancelsOut(method, args)) {
      let ops = this._ops();
      if (spec.latest) {
        const key = spec.latest(args);
        ops = ops.filter((op) => op.method !== method || spec.latest(op.args) !== key || this.inFlight.has(op.n));
      }
      ops.push({ n: uuid(), method, args, at: Date.now(), tries: 0 });
      // Can't keep it safe on the phone: it must reach the database now, or fail loudly.
      if (!this._set(OUTBOX_KEY, ops)) await this._sendNow(method, args);
    }
    this._emit();
    clearTimeout(this.kick);
    this.kick = setTimeout(() => this.sync(), 60);
    return result;
  }

  async _sendNow(method, args) {
    if (!this.isOnline()) throw new Error("This phone's storage is full, so the change couldn't be saved offline.");
    const { remote } = await this._remote();
    await withTimeout(remote[method](...args), OP_TIMEOUT_MS);
  }

  /**
   * Deleting something that was created here and never uploaded: forget both, so nothing
   * is sent at all. Returns true when the delete needs no upload.
   */
  _cancelsOut(method, args) {
    const target = method === "deleteSet" ? "addSet" : method === "deleteWorkout" ? "createWorkout" : null;
    if (!target) return false;
    const id = args[0];
    const ops = this._ops();
    const created = ops.find((op) => op.method === target && op.args[0]?.id === id);
    if (!created || this.inFlight.has(created.n)) return false;
    const mentions = (op) => JSON.stringify(op.args).includes(id);
    if (ops.some((op) => mentions(op) && this.inFlight.has(op.n))) return false;
    this._set(OUTBOX_KEY, ops.filter((op) => !mentions(op)));
    return true;
  }

  /** Changes that are never queued: send, then repeat on the mirror. */
  async _direct(method, args) {
    if (!this.isOnline()) throw new Error(NEEDS_CONNECTION);
    args = this._aliased(args);
    await this._drain(); // earlier changes go first
    if (this._ops().length) throw new Error("Still saving earlier changes. Try again in a moment.");
    const { remote } = await this._remote();
    const result = await remote[method](...args);
    try {
      if (method === "createUser") await this.mirror.createUser(args[0], { id: result.id });
      else await this.mirror[method](...args);
    } catch {
      /* the pull below puts the mirror right */
    }
    this.wantPull = this.wantFull = true;
    this.sync();
    return result;
  }

  // ---- ids that changed -----------------------------------------------------------------
  // A day or an exercise created offline can turn out to exist already (made on another
  // phone). The local id then becomes an alias of the real one, everywhere.

  _aliased(args) {
    const alias = this._get(ALIAS_KEY, {});
    const from = Object.keys(alias);
    if (!from.length || !args.length) return args;
    let text = JSON.stringify(args);
    for (const id of from) if (text.includes(id)) text = text.split(id).join(alias[id]);
    return JSON.parse(text);
  }

  _alias(from, to) {
    if (!from || !to || from === to) return;
    const alias = this._get(ALIAS_KEY, {});
    alias[from] = to;
    const keys = Object.keys(alias);
    for (const old of keys.slice(0, Math.max(0, keys.length - 50))) delete alias[old];
    this._set(ALIAS_KEY, alias);
    const swap = (value) => JSON.parse(JSON.stringify(value).split(from).join(to));
    this._set(OUTBOX_KEY, swap(this._ops()));
    if (this.mirror.db) {
      const db = swap(this.mirror.db);
      // Two copies of the same row can now exist: keep the first of each id.
      for (const key of Object.keys(db)) {
        if (!Array.isArray(db[key])) continue;
        const seen = new Set();
        db[key] = db[key].filter((row) => !row || row.id == null || (!seen.has(row.id) && seen.add(row.id)));
      }
      this.mirror.db = db;
      this._persistSoon();
    }
    this.wantPull = true;
  }

  // ---- replay: put queued changes back on top of a mirror ---------------------------------

  async _replay() {
    for (let pass = 0; pass < 20; pass++) {
      let renamed = false;
      for (const op of this._ops()) {
        const spec = QUEUED[op.method];
        if (!spec) continue;
        const row = spec.collection && isObject(op.args[0]) ? op.args[0] : null;
        const db = this.mirror.db;
        if (row && !spec.upsert && (db[spec.collection] || []).some((r) => r.id === row.id)) continue;
        if (row && this._adopt(op, row)) {
          renamed = true;
          break; // ids changed under us: start over with the rewritten outbox
        }
        try {
          await this.mirror[op.method](...op.args);
        } catch {
          /* the mirror moved on, e.g. that day was deleted on another phone */
        }
      }
      if (!renamed) return;
    }
  }

  /**
   * If the row this queued op would create already exists under another id (same person
   * and day, or same exercise name and equipment), use that one. Returns true if it did.
   */
  _adopt(op, row) {
    const db = this.mirror.db;
    let twin = null;
    if (op.method === "createWorkout") {
      twin = db.workouts.find((w) => w.user_id === row.user_id && w.date === row.date && w.id !== row.id);
    } else if (op.method === "createExercise") {
      twin = db.exercises.find(
        (e) => lower(e.name) === lower(row.name) && e.equipment === row.equipment && e.id !== row.id,
      );
    }
    if (!twin) return false;
    this._set(OUTBOX_KEY, this._ops().filter((o) => o.n !== op.n));
    this._alias(row.id, twin.id);
    return true;
  }

  // ---- sync: upload the outbox, then refresh the mirror -----------------------------------

  /** Upload what is waiting and refresh the mirror if it is due. Never rejects. */
  sync({ full = false } = {}) {
    if (full) this.wantFull = this.wantPull = true;
    if (this.cycle) {
      this.again = true;
      return this.cycle;
    }
    this.cycle = this._locked(() => this._cycle()).finally(() => {
      this.cycle = null;
      if (this.again) {
        this.again = false;
        if (this.lastCycleOk) this.sync();
      }
    });
    return this.cycle;
  }

  /** Wait until the outbox is empty, or until an upload fails. */
  async _drain() {
    await this.sync();
    for (let i = 0; i < 5 && this._ops().length && this.lastCycleOk !== false; i++) await this.sync();
  }

  /** "Sync now": upload, then fetch everything again. */
  syncNow() {
    return this.sync({ full: true });
  }

  /** Only one tab uploads at a time. */
  _locked(fn) {
    const locks = globalThis.navigator?.locks;
    return locks?.request ? locks.request(`workout-tracker-sync${this.namespace}`, fn) : fn();
  }

  async _cycle() {
    this.syncing = true;
    this._emit();
    try {
      if (!this.isOnline()) throw new Error("offline");
      const { remote, source } = await this._remote();
      await this._flush(remote);
      if (this._pullDue()) await this._pull(source);
      this.lastCycleOk = true;
    } catch (err) {
      this.lastCycleOk = false;
      this.lastError = err;
      if (classifyError(err) === "schema") {
        this.schemaOutdated = true;
        this._patchMeta({ schemaOk: null });
      }
    } finally {
      this.syncing = false;
      this._emit();
    }
  }

  _remote() {
    if (!this.remoteReady) {
      this.remoteReady = withTimeout(Promise.resolve().then(() => this.loadRemote()), PULL_TIMEOUT_MS)
        .catch((err) => {
          this.remoteReady = null; // try again next time
          throw err;
        });
    }
    return this.remoteReady;
  }

  async _flush(remote) {
    for (;;) {
      const op = this._ops()[0];
      if (!op) return;
      this.inFlight.add(op.n);
      let done = false;
      try {
        try {
          await withTimeout(remote[op.method](...op.args), OP_TIMEOUT_MS);
        } catch (err) {
          const kind = classifyError(err);
          const stuck = kind === "retry" && !err.timeout && err?.cause?.code && (op.tries || 0) + 1 >= MAX_TRIES;
          if (kind === "duplicate") await this._alreadyThere(remote, op, err);
          else if (kind === "rejected" || stuck) this._reject(op, err);
          else if (kind !== "gone") {
            this._set(OUTBOX_KEY, this._ops().map((o) => (o.n === op.n ? { ...o, tries: (o.tries || 0) + 1 } : o)));
            throw err;
          }
        }
        done = true;
      } finally {
        this.inFlight.delete(op.n);
        if (done) {
          this._set(OUTBOX_KEY, this._ops().filter((o) => o.n !== op.n));
          this._emit();
        }
      }
    }
  }

  /** The database said "already exists". Usually that means an earlier try got through. */
  async _alreadyThere(remote, op, err) {
    const row = op.args[0];
    if (op.method === "addSet") return; // same id: it was saved by an earlier try
    if (op.method === "createWorkout") {
      const existing = await withTimeout(remote.getWorkoutByDate(row.user_id, row.date), OP_TIMEOUT_MS);
      if (existing && existing.id !== row.id) {
        this._alias(row.id, existing.id);
        // Keep what the offline day added: its tags, and who it was trained with.
        const tags = [...new Set([...(existing.tags || []), ...(row.tags || [])])];
        const patch = {};
        if (tags.length !== (existing.tags || []).length) patch.tags = tags;
        if (row.partner_id && !existing.partner_id) patch.partner_id = row.partner_id;
        if (Object.keys(patch).length) await withTimeout(remote.updateWorkout(existing.id, patch), OP_TIMEOUT_MS);
      }
      return;
    }
    if (op.method === "createExercise") {
      const all = await withTimeout(remote.getExercises(), OP_TIMEOUT_MS);
      const existing = all.find((e) => lower(e.name) === lower(row.name) && e.equipment === row.equipment);
      if (existing && existing.id !== row.id) this._alias(row.id, existing.id);
      return;
    }
    this._reject(op, err);
  }

  _reject(op, err) {
    const list = this._get(REJECTED_KEY, []);
    list.push({ what: op.method, why: err?.message || String(err), at: Date.now() });
    this._set(REJECTED_KEY, list.slice(-20));
    this.wantPull = true; // the mirror shows something the database refused: put it right
  }

  _pullDue() {
    const meta = this._meta();
    return (
      !this.mirror.db ||
      this.wantFull ||
      this.wantPull ||
      Date.now() - (meta.lastPull || 0) >= STALE_MS ||
      Date.now() - (meta.lastFull || 0) >= FULL_EVERY_MS
    );
  }

  async _pull(source) {
    const meta = this._meta();
    const full = !this.mirror.db || this.wantFull || Date.now() - (meta.lastFull || 0) >= FULL_EVERY_MS;
    const since = isoDaysAgo(RECENT_DAYS);
    const data = await withTimeout(full ? source.pullAll() : source.pullRecent(since), full ? PULL_TIMEOUT_MS * 2 : PULL_TIMEOUT_MS);
    // The mirror may have changed while the pull was on its way; start from what it is now.
    this.mirror.db = shape(full || !this.mirror.db ? data : mergeRecent(this.mirror.db, data, since));
    await this._replay();
    this.wantFull = this.wantPull = false;
    const now = Date.now();
    this._patchMeta({ lastPull: now, schemaOk: SCHEMA_VERSION, ...(full ? { lastFull: now } : {}) });
    this.schemaOutdated = false;
    this._persistNow();
    const digest = `${full ? "full" : "recent"}:${hash(JSON.stringify(data))}`;
    const changed = this.lastPullHash !== null && this.lastPullHash.split(":")[0] === digest.split(":")[0] && this.lastPullHash !== digest;
    this.lastPullHash = digest;
    if (changed) {
      for (const fn of this.dataListeners) {
        try {
          fn();
        } catch {
          /* a listener must not break syncing */
        }
      }
    }
  }

  // ---- keeping the mirror between visits ---------------------------------------------------

  _persistSoon() {
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this._persistNow(), 700);
  }

  _persistNow() {
    clearTimeout(this.persistTimer);
    if (!this.mirror.db) return;
    Promise.resolve()
      .then(() => this.persist.save(this.mirror.db))
      .catch(() => {
        /* no room or private mode: the app still works while it is open */
      });
  }
}

/** The OfflineStore for a real Supabase project. */
export function createOfflineStore(url, anonKey) {
  let attempt = 0;
  return new OfflineStore({
    async loadRemote() {
      // A failed import can stick for the life of the page; a new query string asks again.
      const mod = await import(attempt++ ? `./store-supabase.js?retry=${attempt}` : "./store-supabase.js");
      const remote = new mod.SupabaseStore(url, anonKey);
      return { remote, source: supabaseSource(remote.db) };
    },
  });
}

const PRACTICE_OFF = "workout-tracker:practice-offline";

/**
 * A practice OfflineStore for trying the offline behaviour without touching Supabase:
 * open the app with ?local=1&sync=1. The "database" is the local-mode data in this
 * browser. Typing  sessionStorage.setItem("workout-tracker:practice-offline", "1")  in the
 * console cuts the pretend connection, and removing it brings the connection back.
 */
export function createPracticeStore() {
  const base = new LocalStore();
  const cut = () => {
    try {
      return sessionStorage.getItem(PRACTICE_OFF) === "1";
    } catch {
      return false;
    }
  };
  const lost = () => Object.assign(new Error("Can't reach the database (practice mode)."), { cause: { message: "Failed to fetch" } });
  const remote = new Proxy(base, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== "function" || String(prop).startsWith("_")) return value;
      return async (...args) => {
        await sleep(150);
        if (cut()) throw lost();
        try {
          return await value.apply(target, args);
        } catch (err) {
          // Speak the database's language, so the same handling runs as with Supabase.
          const code = /already exists/i.test(err.message) ? "23505" : /not found|Unknown user/i.test(err.message) ? "23503" : null;
          throw code ? Object.assign(err, { cause: { code, message: err.message } }) : err;
        }
      };
    },
  });
  const rows = () => {
    const { users, exercises, workouts, sets, routines, exercise_settings, shared_days } = base._load();
    return JSON.parse(JSON.stringify({ users, exercises, workouts, sets, routines, exercise_settings, shared_days }));
  };
  const source = {
    async pullAll() {
      await sleep(150);
      if (cut()) throw lost();
      return rows();
    },
    async pullRecent(since) {
      const all = await this.pullAll();
      const workouts = all.workouts.filter((w) => w.date >= since);
      const ids = new Set(workouts.map((w) => w.id));
      return { ...all, workouts, sets: all.sets.filter((s) => ids.has(s.workout_id)) };
    },
  };
  return new OfflineStore({
    loadRemote: async () => ({ remote, source }),
    namespace: ":practice",
    isOnline: () => globalThis.navigator?.onLine !== false && !cut(),
  });
}
