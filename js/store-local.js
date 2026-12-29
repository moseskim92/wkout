// LocalStore: the store interface on top of localStorage (see store.js for the contract).
// Used when config.js has no Supabase settings, or when the app is opened with ?local=1. Data stays on this device.

import { EXERCISE_SEED, exerciseKey, seedMuscles } from "./exercises-seed.js";
import {
  byDateDesc,
  byName,
  bySetOrder,
  cleanIds,
  cleanMuscles,
  cleanRoutineItems,
  cleanTags,
  daysBefore,
  duplicateExerciseError,
  groupSetsIntoSessions,
  newId,
  normalizeRoutine,
  normalizeSet,
  normalizeSharedDay,
  normalizeWorkout,
  repointItems,
  SHARED_DAYS_KEPT,
} from "./store.js";

const KEY = "workout-tracker:db:v1";

const now = () => new Date().toISOString();
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function seedRow(e, ts) {
  return {
    id: newId(),
    name: e.name,
    equipment: e.equipment,
    muscle_group: e.muscle_group,
    muscles: [...e.primary],
    kind: e.kind || "strength",
    created_by: null,
    created_at: ts,
  };
}

/**
 * Bring data saved by an older version up to the current shape, in place.
 * Additive only: exercises gain `muscles` and `kind`, workouts gain `tags`, and starter
 * exercises that didn't exist yet (the cardio ones) are added. Returns true if changed.
 *
 * `seeded` lists the starter exercises this device has had, so one that was renamed or merged
 * into another doesn't come back.
 */
function migrate(db) {
  let changed = false;
  for (const ex of db.exercises || []) {
    if (!Array.isArray(ex.muscles)) {
      ex.muscles = ex.created_by ? [] : seedMuscles(ex.name, ex.equipment);
      changed = true;
    }
    if (!ex.kind) {
      ex.kind = "strength";
      changed = true;
    }
  }
  const have = new Set([...(db.exercises || []).map(exerciseKey), ...(db.seeded || [])]);
  const missing = EXERCISE_SEED.filter((e) => !have.has(exerciseKey(e)));
  if (missing.length) {
    const ts = now();
    db.exercises = [...(db.exercises || []), ...missing.map((e) => seedRow(e, ts))];
    changed = true;
  }
  if (missing.length || !Array.isArray(db.seeded)) {
    db.seeded = EXERCISE_SEED.map(exerciseKey);
    changed = true;
  }
  for (const table of ["routines", "exercise_settings", "shared_days"]) {
    if (!Array.isArray(db[table])) {
      db[table] = [];
      changed = true;
    }
  }
  for (const w of db.workouts || []) {
    if (!Array.isArray(w.tags)) {
      w.tags = [];
      changed = true;
    }
  }
  return changed;
}

export class LocalStore {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.mode = "local";
  }

  async checkSchema() {
    return { ok: true }; // _load() migrates older data by itself
  }

  // ---- persistence -------------------------------------------------------------------

  _load() {
    let db = null;
    try {
      const raw = this.storage.getItem(KEY);
      if (raw) db = JSON.parse(raw);
    } catch {
      db = null;
    }
    if (!db || !Array.isArray(db.users)) {
      const ts = now();
      db = {
        users: [],
        exercises: EXERCISE_SEED.map((e) => seedRow(e, ts)),
        workouts: [],
        sets: [],
        routines: [],
        exercise_settings: [],
        shared_days: [],
        seeded: EXERCISE_SEED.map(exerciseKey),
      };
      this._save(db);
    } else if (migrate(db)) {
      this._save(db);
    }
    return db;
  }

  _save(db) {
    try {
      this.storage.setItem(KEY, JSON.stringify(db));
    } catch (err) {
      throw new Error(`Could not save to this browser's storage: ${err.message}`);
    }
  }

  _joinWorkout(db, w) {
    const users = new Map(db.users.map((u) => [u.id, u]));
    const exercises = new Map(db.exercises.map((e) => [e.id, e]));
    const u = users.get(w.user_id);
    const sets = db.sets
      .filter((s) => s.workout_id === w.id)
      .map((s) => ({ ...s, exercise: exercises.get(s.exercise_id) || null }))
      .sort(bySetOrder);
    return normalizeWorkout(clone({ ...w, user: u ? { id: u.id, name: u.name } : null, partner: this._partner(db, w), sets }));
  }

  _partner(db, w) {
    const p = w.partner_id ? db.users.find((u) => u.id === w.partner_id) : null;
    return p ? { id: p.id, name: p.name } : null;
  }

  // ---- users -------------------------------------------------------------------------

  async getUsers() {
    const db = this._load();
    return clone(db.users).sort((a, b) => a.name.localeCompare(b.name));
  }

  async createUser(name, { id = null } = {}) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Name can't be empty.");
    const db = this._load();
    const before = id && db.users.find((u) => u.id === id);
    if (before) return clone(before);
    if (db.users.some((u) => sameName(u.name, clean))) {
      throw new Error(`"${clean}" already exists. Pick it from the list instead.`);
    }
    const user = { id: id || newId(), name: clean, created_at: now() };
    db.users.push(user);
    this._save(db);
    return clone(user);
  }

  // ---- exercises ---------------------------------------------------------------------

  async getExercises() {
    const db = this._load();
    return clone(db.exercises).sort(
      (a, b) => a.name.localeCompare(b.name) || a.equipment.localeCompare(b.equipment),
    );
  }

  async createExercise({ id = null, name, equipment, muscle_group, muscles = [], kind = "strength", created_by = null }) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Exercise name can't be empty.");
    const db = this._load();
    const before = id && db.exercises.find((e) => e.id === id);
    if (before) return clone(before);
    if (db.exercises.some((e) => sameName(e.name, clean) && e.equipment === equipment)) {
      throw duplicateExerciseError(clean, equipment);
    }
    const ex = {
      id: id || newId(),
      name: clean,
      equipment,
      muscle_group,
      muscles: cleanMuscles(muscles),
      kind,
      created_by,
      created_at: now(),
    };
    db.exercises.push(ex);
    this._save(db);
    return clone(ex);
  }

  async updateExercise(id, patch) {
    const db = this._load();
    const ex = db.exercises.find((e) => e.id === id);
    if (!ex) throw new Error("Exercise not found.");
    const name = patch.name === undefined ? ex.name : String(patch.name || "").trim();
    if (!name) throw new Error("Exercise name can't be empty.");
    const equipment = patch.equipment ?? ex.equipment;
    if (db.exercises.some((e) => e.id !== id && sameName(e.name, name) && e.equipment === equipment)) {
      throw duplicateExerciseError(name, equipment);
    }
    Object.assign(ex, { name, equipment });
    if (patch.muscle_group !== undefined) ex.muscle_group = patch.muscle_group;
    if (patch.muscles !== undefined) ex.muscles = cleanMuscles(patch.muscles);
    this._save(db);
    return clone(ex);
  }

  async countExerciseSets(id) {
    return this._load().sets.filter((s) => s.exercise_id === id).length;
  }

  async mergeExercises(fromId, intoId) {
    if (fromId === intoId) throw new Error("Pick a different exercise to merge into.");
    const db = this._load();
    const from = db.exercises.find((e) => e.id === fromId);
    const into = db.exercises.find((e) => e.id === intoId);
    if (!into) throw new Error("The exercise to merge into no longer exists.");
    if (!from) return { moved: 0 }; // already merged
    if ((from.kind === "cardio") !== (into.kind === "cardio")) throw new Error("Strength and cardio exercises can't be merged.");
    let moved = 0;
    for (const s of db.sets) {
      if (s.exercise_id !== fromId) continue;
      s.exercise_id = intoId;
      moved += 1;
    }
    for (const r of db.routines) r.items = repointItems(r.items, fromId, intoId);
    // A note someone already has on the kept exercise wins.
    const settings = db.exercise_settings;
    const hasNote = new Set(settings.filter((x) => x.exercise_id === intoId && x.note).map((x) => x.user_id));
    const moving = settings.filter((x) => x.exercise_id === fromId && x.note && !hasNote.has(x.user_id));
    const replaced = new Set(moving.map((x) => x.user_id));
    db.exercise_settings = [
      ...settings.filter((x) => x.exercise_id !== fromId && !(x.exercise_id === intoId && replaced.has(x.user_id))),
      ...moving.map((x) => ({ ...x, exercise_id: intoId })),
    ];
    db.exercises = db.exercises.filter((e) => e.id !== fromId);
    this._save(db);
    return { moved };
  }

  // ---- workouts ----------------------------------------------------------------------

  async getWorkouts({ userId, limit } = {}) {
    const db = this._load();
    let list = db.workouts.filter((w) => !userId || w.user_id === userId).sort(byDateDesc);
    if (limit) list = list.slice(0, limit);
    return list.map((w) => this._joinWorkout(db, w));
  }

  async getWorkoutByDate(userId, date) {
    const db = this._load();
    const w = db.workouts.find((x) => x.user_id === userId && x.date === date);
    return w ? this._joinWorkout(db, w) : null;
  }

  async createWorkout({ id = null, user_id, date, notes = null, tags = [], partner_id = null, created_at = null }) {
    const db = this._load();
    const before = id && db.workouts.find((w) => w.id === id);
    if (before) return this._joinWorkout(db, before);
    if (!db.users.some((u) => u.id === user_id)) throw new Error("Unknown user.");
    if (db.workouts.some((w) => w.user_id === user_id && w.date === date)) {
      throw new Error("A workout already exists for that date.");
    }
    const w = { id: id || newId(), user_id, date, notes, tags: cleanTags(tags), partner_id, created_at: created_at || now() };
    db.workouts.push(w);
    this._save(db);
    return this._joinWorkout(db, w);
  }

  async updateWorkout(id, patch) {
    const db = this._load();
    const w = db.workouts.find((x) => x.id === id);
    if (!w) throw new Error("Workout not found.");
    const { notes, date, tags, partner_id } = patch;
    if (notes !== undefined) w.notes = notes;
    if (date !== undefined) w.date = date;
    if (tags !== undefined) w.tags = cleanTags(tags);
    if (partner_id !== undefined) w.partner_id = partner_id;
    this._save(db);
    return clone({ ...w, partner_id: w.partner_id || null, partner: this._partner(db, w) });
  }

  async deleteWorkout(id) {
    const db = this._load();
    db.workouts = db.workouts.filter((w) => w.id !== id);
    db.sets = db.sets.filter((s) => s.workout_id !== id); // cascade
    this._save(db);
  }

  // ---- sets --------------------------------------------------------------------------

  async addSet({ id = null, workout_id, exercise_id, set_order, reps = 0, weight_lb = 0, duration_sec = null, distance_mi = null, notes = null, created_at = null }) {
    const db = this._load();
    const before = id && db.sets.find((s) => s.id === id);
    if (before) return normalizeSet(clone({ ...before, exercise: db.exercises.find((e) => e.id === before.exercise_id) || null }));
    if (!db.workouts.some((w) => w.id === workout_id)) throw new Error("Workout not found.");
    const ex = db.exercises.find((e) => e.id === exercise_id);
    if (!ex) throw new Error("Exercise not found.");
    const s = {
      id: id || newId(),
      workout_id,
      exercise_id,
      set_order: Number(set_order) || 0,
      reps: Number(reps) || 0,
      weight_lb: Number(weight_lb) || 0,
      duration_sec,
      distance_mi,
      notes,
      created_at: created_at || now(),
    };
    db.sets.push(s);
    this._save(db);
    return normalizeSet(clone({ ...s, exercise: ex }));
  }

  async updateSet(id, patch) {
    const db = this._load();
    const s = db.sets.find((x) => x.id === id);
    if (!s) throw new Error("Set not found.");
    for (const k of ["reps", "weight_lb", "duration_sec", "distance_mi", "set_order", "notes", "exercise_id"]) {
      if (patch[k] !== undefined) s[k] = patch[k];
    }
    this._save(db);
    const ex = db.exercises.find((e) => e.id === s.exercise_id) || null;
    return normalizeSet(clone({ ...s, exercise: ex }));
  }

  async deleteSet(id) {
    const db = this._load();
    db.sets = db.sets.filter((s) => s.id !== id);
    this._save(db);
  }

  // ---- history -----------------------------------------------------------------------

  _setRowsFor(db, userId, exerciseId) {
    const workouts = new Map(
      db.workouts.filter((w) => w.user_id === userId).map((w) => [w.id, w]),
    );
    const ex = db.exercises.find((e) => e.id === exerciseId) || null;
    return db.sets
      .filter((s) => s.exercise_id === exerciseId && workouts.has(s.workout_id))
      .map((s) => {
        const w = workouts.get(s.workout_id);
        return clone({ ...s, exercise: ex, workout: { id: w.id, date: w.date, user_id: w.user_id } });
      });
  }

  async getLastSetsForExercise(userId, exerciseId, beforeDate) {
    const db = this._load();
    const rows = this._setRowsFor(db, userId, exerciseId).filter((r) => r.workout.date < beforeDate);
    const sessions = groupSetsIntoSessions(rows);
    return sessions.length ? sessions[sessions.length - 1] : null;
  }

  async getExerciseHistory(userId, exerciseId) {
    const db = this._load();
    return groupSetsIntoSessions(this._setRowsFor(db, userId, exerciseId));
  }

  async getRecentActivity(limit = 30) {
    return this.getWorkouts({ limit });
  }

  // ---- machine settings --------------------------------------------------------------

  async getExerciseSettings(userId) {
    return this._load()
      .exercise_settings.filter((x) => x.user_id === userId && x.note)
      .map(({ exercise_id, note, updated_at }) => ({ exercise_id, note, updated_at }));
  }

  async setExerciseSetting(userId, exerciseId, note) {
    const db = this._load();
    if (!db.exercises.some((e) => e.id === exerciseId)) throw new Error("Exercise not found.");
    let row = db.exercise_settings.find((x) => x.user_id === userId && x.exercise_id === exerciseId);
    if (!row) db.exercise_settings.push((row = { user_id: userId, exercise_id: exerciseId }));
    Object.assign(row, { note: String(note || "").trim(), updated_at: now() });
    this._save(db);
    return { exercise_id: exerciseId, note: row.note, updated_at: row.updated_at };
  }

  // ---- routines ----------------------------------------------------------------------

  _joinRoutine(db, r) {
    const u = db.users.find((x) => x.id === r.user_id);
    return normalizeRoutine(clone({ ...r, user: u ? { id: u.id, name: u.name } : null }));
  }

  async getRoutines({ userId } = {}) {
    const db = this._load();
    return db.routines
      .filter((r) => !userId || r.user_id === userId)
      .map((r) => this._joinRoutine(db, r))
      .sort(byName);
  }

  async saveRoutine({ id = null, user_id, name, tags = [], items = [] }) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Give the routine a name.");
    const db = this._load();
    if (!db.users.some((u) => u.id === user_id)) throw new Error("Unknown user.");
    const ts = now();
    let row = id && db.routines.find((r) => r.id === id);
    if (!row) db.routines.push((row = { id: id || newId(), created_at: ts }));
    Object.assign(row, { user_id, name: clean, tags: cleanTags(tags), items: cleanRoutineItems(items), updated_at: ts });
    this._save(db);
    return this._joinRoutine(db, row);
  }

  async deleteRoutine(id) {
    const db = this._load();
    db.routines = db.routines.filter((r) => r.id !== id);
    this._save(db);
  }

  // ---- training together -------------------------------------------------------------

  async getSharedDays(date) {
    return this._load()
      .shared_days.filter((r) => r.date === date)
      .map((r) => normalizeSharedDay(clone(r)));
  }

  async setSharedDay(userId, date, { with_ids = [], exercise_ids = [] } = {}) {
    const db = this._load();
    if (!db.users.some((u) => u.id === userId)) throw new Error("Unknown user.");
    let row = db.shared_days.find((r) => r.user_id === userId && r.date === date);
    if (!row) db.shared_days.push((row = { user_id: userId, date }));
    Object.assign(row, { with_ids: cleanIds(with_ids).filter((id) => id !== userId), exercise_ids: cleanIds(exercise_ids), updated_at: now() });
    // Old days are of no use to anyone.
    const cutoff = daysBefore(date, SHARED_DAYS_KEPT);
    db.shared_days = db.shared_days.filter((r) => r.user_id !== userId || r.date >= cutoff);
    this._save(db);
    return normalizeSharedDay(clone(row));
  }

  // ---- backup ------------------------------------------------------------------------

  async exportAll() {
    const { users, exercises, workouts, sets, routines, exercise_settings } = this._load();
    // Rows saved by older versions may lack the newest columns; the database always has them.
    return clone({
      users,
      exercises,
      workouts: workouts.map((w) => ({ partner_id: null, ...w })),
      sets: sets.map((s) => ({ duration_sec: null, distance_mi: null, ...s })),
      routines,
      exercise_settings,
    });
  }
}
