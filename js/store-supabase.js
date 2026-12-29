// SupabaseStore: the store interface on top of Supabase (see store.js for the contract).
// Talks to the tables created by schema.sql using the public anon key; access is
// governed by the RLS policies in schema.sql.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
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

// One request loads a workout with its owner and its sets (each joined to its exercise).
// workouts points at users twice (owner and partner), so each join names its foreign key.
const PARTNER = "partner:users!workouts_partner_id_fkey(id, name)";
const WORKOUT_SELECT = `*, user:users!workouts_user_id_fkey(id, name), ${PARTNER}, sets(*, exercise:exercises(*))`;
const SET_SELECT = "*, exercise:exercises(*)";
const ROUTINE_SELECT = "*, user:users!routines_user_id_fkey(id, name)";
// For per-exercise history: sets joined (inner) to their workout so we can filter by user/date.
const SET_HISTORY_SELECT = "*, exercise:exercises(*), workout:workouts!inner(id, date, user_id)";

// Errors that mean "the database is older than this app": missing table, column or
// relationship, as reported by Postgres (42...) or by the API's schema cache (PGRST...).
const OUTDATED_CODES = new Set(["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"]);

function friendlyError(error) {
  const msg = error?.message || String(error);
  switch (error?.code) {
    case "23505":
      return "That already exists (names must be unique).";
    case "23503":
      return "That item is still referenced by logged sets, so it can't be removed.";
    case "23514":
      return "That value isn't allowed (check the numbers).";
    case "42P01":
      return "Database tables are missing. Run schema.sql in the Supabase SQL Editor.";
    case "42501":
      return "Permission denied by the database. Re-run schema.sql to restore the access policies.";
    default:
      if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
        return "Can't reach Supabase. Check your connection (or whether the project is paused).";
      }
      return msg;
  }
}

function unwrap({ data, error }) {
  if (error) {
    const err = new Error(friendlyError(error));
    err.cause = error;
    throw err;
  }
  return data;
}

/** The API returns at most this many rows per request (Supabase's default). */
const PAGE = 1000;

/**
 * Every row of a query, however many there are. `query` builds a fresh one each time and must
 * have a total order (end with the primary key), or rows could repeat between pages.
 */
async function allRows(query) {
  const rows = [];
  for (;;) {
    const page = unwrap(await query().range(rows.length, rows.length + PAGE - 1)) || [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export class SupabaseStore {
  constructor(url, anonKey) {
    this.mode = "supabase";
    this.db = createClient(url, anonKey, {
      // No Supabase Auth is used: identity is "pick your name".
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }

  /** Cheap look at the newest columns, so an old database is caught before it breaks a view. */
  async checkSchema() {
    const results = await Promise.all([
      this.db.from("exercises").select("kind").limit(1),
      this.db.from("workouts").select(`partner_id, ${PARTNER}`).limit(1),
      this.db.from("sets").select("duration_sec, distance_mi").limit(1),
      this.db.from("routines").select(`items, ${ROUTINE_SELECT}`).limit(1),
      this.db.from("exercise_settings").select("note").limit(1),
      this.db.from("shared_days").select("with_ids, exercise_ids").limit(1),
    ]);
    return { ok: !results.some(({ error }) => error && OUTDATED_CODES.has(error.code)) };
  }

  /**
   * Insert a row and return it. With a client-made id, a row that is already there (the same
   * create sent twice) is returned as it is instead of failing.
   */
  async _create(table, id, row, select = "*") {
    const result = await this.db.from(table).insert(id ? { id, ...row } : row).select(select).single();
    if (id && result.error?.code === "23505") {
      const before = unwrap(await this.db.from(table).select(select).eq("id", id).maybeSingle());
      if (before) return before;
    }
    return unwrap(result);
  }

  // ---- users -------------------------------------------------------------------------

  async getUsers() {
    return unwrap(await this.db.from("users").select("*").order("name", { ascending: true }));
  }

  async createUser(name, { id = null } = {}) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Name can't be empty.");
    return this._create("users", id, { name: clean });
  }

  // ---- exercises ---------------------------------------------------------------------

  async getExercises() {
    const rows = await allRows(() =>
      this.db
        .from("exercises")
        .select("*")
        .order("name", { ascending: true })
        .order("equipment", { ascending: true })
        .order("id", { ascending: true }),
    );
    return rows.map((e) => ({ ...e, muscles: Array.isArray(e.muscles) ? e.muscles : [] }));
  }

  async createExercise({ id = null, name, equipment, muscle_group, muscles = [], kind = "strength", created_by = null }) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Exercise name can't be empty.");
    try {
      return await this._create("exercises", id, { name: clean, equipment, muscle_group, muscles: cleanMuscles(muscles), kind, created_by });
    } catch (err) {
      if (err.cause?.code === "23505") throw duplicateExerciseError(clean, equipment);
      throw err;
    }
  }

  async updateExercise(id, patch) {
    const clean = {};
    if (patch.name !== undefined) {
      clean.name = String(patch.name || "").trim();
      if (!clean.name) throw new Error("Exercise name can't be empty.");
    }
    if (patch.equipment !== undefined) clean.equipment = patch.equipment;
    if (patch.muscle_group !== undefined) clean.muscle_group = patch.muscle_group;
    if (patch.muscles !== undefined) clean.muscles = cleanMuscles(patch.muscles);
    const result = await this.db.from("exercises").update(clean).eq("id", id).select().maybeSingle();
    if (result.error?.code === "23505") throw duplicateExerciseError(clean.name || "That name", clean.equipment || "same equipment");
    const row = unwrap(result);
    if (!row) throw new Error("Exercise not found.");
    return row;
  }

  async countExerciseSets(id) {
    const result = await this.db.from("sets").select("id", { count: "exact", head: true }).eq("exercise_id", id);
    unwrap(result);
    return result.count || 0;
  }

  /**
   * Several requests, so not atomic. The delete comes last: if anything fails before it, both
   * exercises still exist and running the merge again finishes the job.
   */
  async mergeExercises(fromId, intoId) {
    if (fromId === intoId) throw new Error("Pick a different exercise to merge into.");
    const pair = unwrap(await this.db.from("exercises").select("id, kind").in("id", [fromId, intoId])) || [];
    const from = pair.find((e) => e.id === fromId);
    const into = pair.find((e) => e.id === intoId);
    if (!into) throw new Error("The exercise to merge into no longer exists.");
    if (!from) return { moved: 0 }; // already merged
    if ((from.kind === "cardio") !== (into.kind === "cardio")) throw new Error("Strength and cardio exercises can't be merged.");

    const sets = await this.db.from("sets").update({ exercise_id: intoId }, { count: "exact" }).eq("exercise_id", fromId);
    unwrap(sets);

    const routines = await allRows(() => this.db.from("routines").select("id, items").order("id", { ascending: true }));
    for (const r of routines) {
      const items = cleanRoutineItems(r.items);
      if (!items.some((it) => it.exercise_id === fromId)) continue;
      unwrap(await this.db.from("routines").update({ items: repointItems(items, fromId, intoId) }).eq("id", r.id));
    }

    // A note someone already has on the kept exercise wins.
    const settings = unwrap(await this.db.from("exercise_settings").select("*").in("exercise_id", [fromId, intoId])) || [];
    const hasNote = new Set(settings.filter((x) => x.exercise_id === intoId && x.note).map((x) => x.user_id));
    const moving = settings.filter((x) => x.exercise_id === fromId && x.note && !hasNote.has(x.user_id));
    if (moving.length) {
      unwrap(
        await this.db.from("exercise_settings").upsert(
          moving.map((x) => ({ ...x, exercise_id: intoId })),
          { onConflict: "user_id,exercise_id" },
        ),
      );
    }

    unwrap(await this.db.from("exercises").delete().eq("id", fromId)); // its own settings rows cascade
    return { moved: sets.count || 0 };
  }

  // ---- workouts ----------------------------------------------------------------------

  async getWorkouts({ userId, limit } = {}) {
    const query = () => {
      let q = this.db.from("workouts").select(WORKOUT_SELECT);
      if (userId) q = q.eq("user_id", userId);
      return q
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .order("set_order", { referencedTable: "sets", ascending: true });
    };
    const rows = limit ? unwrap(await query().limit(limit)) || [] : await allRows(query);
    return rows.map(normalizeWorkout).sort(byDateDesc);
  }

  async getWorkoutByDate(userId, date) {
    const row = unwrap(
      await this.db
        .from("workouts")
        .select(WORKOUT_SELECT)
        .eq("user_id", userId)
        .eq("date", date)
        .order("set_order", { referencedTable: "sets", ascending: true })
        .maybeSingle(),
    );
    return row ? normalizeWorkout(row) : null;
  }

  async createWorkout({ id = null, user_id, date, notes = null, tags = [], partner_id = null, created_at = null }) {
    // created_at is only sent by the offline layer: when it happened, not when it was uploaded.
    const row = await this._create("workouts", id, { user_id, date, notes, tags: cleanTags(tags), partner_id, ...(created_at ? { created_at } : {}) }, WORKOUT_SELECT);
    return normalizeWorkout(row);
  }

  async updateWorkout(id, patch) {
    const clean = {};
    if (patch.notes !== undefined) clean.notes = patch.notes;
    if (patch.date !== undefined) clean.date = patch.date;
    if (patch.tags !== undefined) clean.tags = cleanTags(patch.tags);
    if (patch.partner_id !== undefined) clean.partner_id = patch.partner_id;
    const row = unwrap(
      await this.db.from("workouts").update(clean).eq("id", id).select(`*, ${PARTNER}`).single(),
    );
    return { ...row, tags: cleanTags(row.tags) };
  }

  async deleteWorkout(id) {
    unwrap(await this.db.from("workouts").delete().eq("id", id));
  }

  // ---- sets --------------------------------------------------------------------------

  async addSet({ id = null, workout_id, exercise_id, set_order, reps = 0, weight_lb = 0, duration_sec = null, distance_mi = null, notes = null, created_at = null }) {
    const row = await this._create("sets", id, { workout_id, exercise_id, set_order, reps, weight_lb, duration_sec, distance_mi, notes, ...(created_at ? { created_at } : {}) }, SET_SELECT);
    return normalizeSet(row);
  }

  async updateSet(id, patch) {
    const clean = {};
    for (const k of ["reps", "weight_lb", "duration_sec", "distance_mi", "set_order", "notes", "exercise_id"]) {
      if (patch[k] !== undefined) clean[k] = patch[k];
    }
    const row = unwrap(await this.db.from("sets").update(clean).eq("id", id).select(SET_SELECT).single());
    return normalizeSet(row);
  }

  async deleteSet(id) {
    unwrap(await this.db.from("sets").delete().eq("id", id));
  }

  // ---- history -----------------------------------------------------------------------

  async getLastSetsForExercise(userId, exerciseId, beforeDate) {
    const rows = await allRows(() =>
      this.db
        .from("sets")
        .select(SET_HISTORY_SELECT)
        .eq("exercise_id", exerciseId)
        .eq("workout.user_id", userId)
        .lt("workout.date", beforeDate)
        .order("set_order", { ascending: true })
        .order("id", { ascending: true }),
    );
    const sessions = groupSetsIntoSessions(rows);
    return sessions.length ? sessions[sessions.length - 1] : null;
  }

  async getExerciseHistory(userId, exerciseId) {
    const rows = await allRows(() =>
      this.db
        .from("sets")
        .select(SET_HISTORY_SELECT)
        .eq("exercise_id", exerciseId)
        .eq("workout.user_id", userId)
        .order("set_order", { ascending: true })
        .order("id", { ascending: true }),
    );
    const sessions = groupSetsIntoSessions(rows);
    for (const s of sessions) s.sets.sort(bySetOrder);
    return sessions;
  }

  async getRecentActivity(limit = 30) {
    return this.getWorkouts({ limit });
  }

  // ---- machine settings --------------------------------------------------------------

  async getExerciseSettings(userId) {
    return allRows(() =>
      this.db
        .from("exercise_settings")
        .select("exercise_id, note, updated_at")
        .eq("user_id", userId)
        .neq("note", "")
        .order("exercise_id", { ascending: true }),
    );
  }

  async setExerciseSetting(userId, exerciseId, note) {
    const row = { user_id: userId, exercise_id: exerciseId, note: String(note || "").trim(), updated_at: new Date().toISOString() };
    return unwrap(
      await this.db
        .from("exercise_settings")
        .upsert(row, { onConflict: "user_id,exercise_id" })
        .select("exercise_id, note, updated_at")
        .single(),
    );
  }

  // ---- training together -------------------------------------------------------------

  async getSharedDays(date) {
    const rows = unwrap(await this.db.from("shared_days").select("*").eq("date", date).order("user_id", { ascending: true }));
    return (rows || []).map(normalizeSharedDay);
  }

  async setSharedDay(userId, date, { with_ids = [], exercise_ids = [] } = {}) {
    const row = {
      user_id: userId,
      date,
      with_ids: cleanIds(with_ids).filter((id) => id !== userId),
      exercise_ids: cleanIds(exercise_ids),
      updated_at: new Date().toISOString(),
    };
    const saved = unwrap(await this.db.from("shared_days").upsert(row, { onConflict: "user_id,date" }).select("*").single());
    try {
      // Old days are of no use to anyone; if this fails, the next save clears them.
      await this.db.from("shared_days").delete().eq("user_id", userId).lt("date", daysBefore(date, SHARED_DAYS_KEPT));
    } catch {
      /* not worth failing the save for */
    }
    return normalizeSharedDay(saved);
  }

  // ---- routines ----------------------------------------------------------------------

  async getRoutines({ userId } = {}) {
    const rows = await allRows(() => {
      let q = this.db.from("routines").select(ROUTINE_SELECT);
      if (userId) q = q.eq("user_id", userId);
      return q.order("name", { ascending: true }).order("id", { ascending: true });
    });
    return rows.map(normalizeRoutine).sort(byName);
  }

  async saveRoutine({ id = null, user_id, name, tags = [], items = [] }) {
    const clean = String(name || "").trim();
    if (!clean) throw new Error("Give the routine a name.");
    // created_at is left out: the database fills it in once and an update keeps it.
    const row = { id: id || newId(), user_id, name: clean, tags: cleanTags(tags), items: cleanRoutineItems(items), updated_at: new Date().toISOString() };
    return normalizeRoutine(unwrap(await this.db.from("routines").upsert(row, { onConflict: "id" }).select(ROUTINE_SELECT).single()));
  }

  async deleteRoutine(id) {
    unwrap(await this.db.from("routines").delete().eq("id", id));
  }

  // ---- backup ------------------------------------------------------------------------

  async exportAll() {
    const table = (name, ...keys) =>
      allRows(() => keys.reduce((q, k) => q.order(k, { ascending: true }), this.db.from(name).select("*")));
    const [users, exercises, workouts, sets, routines, exercise_settings] = await Promise.all([
      table("users", "id"),
      table("exercises", "id"),
      table("workouts", "id"),
      table("sets", "id"),
      table("routines", "id"),
      table("exercise_settings", "user_id", "exercise_id"),
    ]);
    return { users, exercises, workouts, sets, routines, exercise_settings };
  }
}
