// Storage layer entry point.
//
// createStore() returns an OfflineStore (SupabaseStore behind a copy of the data kept on the
// phone, see store-offline.js) when config.js has a URL and key, otherwise
// a LocalStore backed by localStorage. Opening the app with ?local=1 forces LocalStore
// for that browser tab (?local=0 undoes it). Both implement the same async interface and
// return the same shapes, so the UI never knows which one it is talking to.
//
// Shapes
//   User      { id, name, created_at }
//   Exercise  { id, name, equipment, muscle_group, muscles: string[], kind, created_by, created_at }
//             (muscles = body-map regions, see MUSCLES in exercises-seed.js;
//              kind = "strength" | "cardio")
//   Set       { id, workout_id, exercise_id, set_order, reps, weight_lb, duration_sec, distance_mi,
//               notes, created_at, exercise: Exercise }
//             (duration_sec / distance_mi are null for strength; reps / weight_lb are 0 for cardio)
//   Workout   { id, user_id, date: "YYYY-MM-DD", notes, tags: string[] (see WORKOUT_TAGS), partner_id, created_at,
//               user: { id, name }, partner: { id, name } | null, sets: Set[] (sorted by set_order) }
//   Session   { date, workout_id, sets: Set[] }   (one workout's sets for one exercise)
//   Routine   { id, user_id, name, tags: string[], items: RoutineItem[], created_at, updated_at,
//               user: { id, name } }
//   RoutineItem { exercise_id, sets: [{ weight_lb, reps, duration_sec, distance_mi }] }
//             (null = left blank. exercise_id may point at an exercise that is gone: skip it)
//   ExerciseSetting { exercise_id, note, updated_at }   (one person's machine settings)
//   SharedDay { user_id, date, with_ids: string[], exercise_ids: string[], updated_at }
//             (training together, see together.js: who this person trains with that day, and
//              the exercises in their workout so far. Ids may point at rows that are gone.)
//
// Client ids: every create method takes an optional `id` (a uuid from newId()) that becomes the
// row's id. Creating a row whose id already exists changes nothing and returns the stored row,
// so a create can safely be sent twice. Everything marked [replay] can be sent twice as well.
//
// Interface (every method returns a Promise; W = writes)
//   mode                                         "local" | "supabase"
//   checkSchema()                                -> { ok: boolean } (false: schema.sql must be re-run)
//   getUsers()                                   -> User[] sorted by name
//   createUser(name, {id?})                    W -> User
//   getExercises()                               -> Exercise[] sorted by name, equipment
//   createExercise({id?, name, equipment, muscle_group, muscles, kind, created_by}) W -> Exercise
//   updateExercise(id, patch)                  W -> Exercise [replay]; patch: {name?, equipment?, muscle_group?, muscles?}.
//                                                   Name + equipment taken: rejects with err.code "duplicate-exercise"
//   countExerciseSets(id)                        -> number (everyone's logged sets of it)
//   mergeExercises(fromId, intoId)             W -> { moved: number } [replay]; moves every set, routine
//                                                   entry and machine note to intoId, then deletes fromId.
//                                                   Both must have the same kind. fromId already gone: moved 0
//   getWorkouts({userId?, limit?})               -> Workout[] newest first
//   getWorkoutByDate(userId, date)               -> Workout | null
//   createWorkout({id?, user_id, date, notes, tags, partner_id}) W -> Workout
//   updateWorkout(id, patch)                   W -> Workout (without user and sets);
//                                                   patch: {notes?, date?, tags?, partner_id?}
//   deleteWorkout(id)                          W -> void (sets cascade)
//   addSet({id?, workout_id, exercise_id, set_order, reps, weight_lb, duration_sec, distance_mi, notes}) W -> Set
//   updateSet(id, patch)                       W -> Set
//   deleteSet(id)                              W -> void
//   getLastSetsForExercise(userId, exerciseId, beforeDate) -> Session | null
//   getExerciseHistory(userId, exerciseId)       -> Session[] oldest first
//   getRecentActivity(limit)                     -> Workout[] newest first, all users
//   getExerciseSettings(userId)                  -> ExerciseSetting[] (only the ones with a note)
//   setExerciseSetting(userId, exerciseId, note) W -> ExerciseSetting [replay]; "" clears the note
//   getRoutines({userId?})                       -> Routine[] sorted by name
//   saveRoutine({id?, user_id, name, tags, items}) W -> Routine [replay]; creates it, or replaces the one with that id
//   deleteRoutine(id)                          W -> void [replay]
//   getSharedDays(date)                          -> SharedDay[], everyone's for that day
//   setSharedDay(userId, date, {with_ids, exercise_ids}) W -> SharedDay [replay]; creates the row or replaces it
//   exportAll()                                  -> { users, exercises, workouts, sets, routines, exercise_settings }
//                                                   (every row of every table, as stored; shared_days is
//                                                    left out, it only matters on the day itself)

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import { MUSCLES } from "./exercises-seed.js";

/** Allowed day tags, in display order. Mirrored by the check constraint in schema.sql. */
export const WORKOUT_TAGS = ["push", "pull", "legs", "upper", "lower", "full body", "cardio", "trainer", "other"];

/** Keep only allowed tags, without duplicates, in WORKOUT_TAGS order. */
export function cleanTags(tags) {
  const set = new Set(Array.isArray(tags) ? tags.map((t) => String(t).trim().toLowerCase()) : []);
  return WORKOUT_TAGS.filter((t) => set.has(t));
}

/** Keep only known body-map regions, without duplicates, in MUSCLES order. */
export function cleanMuscles(muscles) {
  const set = new Set(Array.isArray(muscles) ? muscles.map((m) => String(m).trim().toLowerCase()) : []);
  return MUSCLES.filter((m) => set.has(m));
}

/** A workout worth keeping: it has sets, a note, or at least one tag. */
export function workoutHasContent(w) {
  return Boolean(w && ((w.sets && w.sets.length) || (w.notes || "").trim() || (w.tags && w.tags.length)));
}

/** A new random uuid, for the optional `id` of the create methods. */
export function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  // Fallback for non-secure contexts (e.g. http://192.168.x.x on a phone).
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function hasSupabaseConfig() {
  return Boolean(String(SUPABASE_URL || "").trim() && String(SUPABASE_ANON_KEY || "").trim());
}

const LOCAL_FLAG = "workout-tracker:force-local";

/** ?local=1 forces local mode for this browser tab, even with config.js filled in. */
export function isLocalForced() {
  try {
    const param = new URLSearchParams(globalThis.location?.search || "").get("local");
    if (param === "1") sessionStorage.setItem(LOCAL_FLAG, "1");
    else if (param === "0") sessionStorage.removeItem(LOCAL_FLAG);
    return param === "1" || sessionStorage.getItem(LOCAL_FLAG) === "1";
  } catch {
    return false;
  }
}

const DIRECT_FLAG = "workout-tracker:force-direct";

/**
 * ?direct=1 talks to Supabase with no offline layer in between, for this browser tab
 * (?direct=0 undoes it). Only useful when hunting a sync problem.
 */
export function isDirectForced() {
  try {
    const param = new URLSearchParams(globalThis.location?.search || "").get("direct");
    if (param === "1") sessionStorage.setItem(DIRECT_FLAG, "1");
    else if (param === "0") sessionStorage.removeItem(DIRECT_FLAG);
    return param === "1" || sessionStorage.getItem(DIRECT_FLAG) === "1";
  } catch {
    return false;
  }
}

export async function createStore() {
  if (hasSupabaseConfig() && !isLocalForced()) {
    if (isDirectForced()) {
      const { SupabaseStore } = await import("./store-supabase.js");
      return new SupabaseStore(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim());
    }
    // The usual case: Supabase behind a copy kept on the phone, so the gym's signal doesn't matter.
    const { createOfflineStore } = await import("./store-offline.js");
    return createOfflineStore(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim()).init();
  }
  if (isLocalForced() && practiceSync()) {
    // ?local=1&sync=1: the offline layer in front of the local data, to try it safely.
    const { createPracticeStore } = await import("./store-offline.js");
    return createPracticeStore().init();
  }
  const { LocalStore } = await import("./store-local.js");
  return new LocalStore();
}

function practiceSync() {
  try {
    const param = new URLSearchParams(globalThis.location?.search || "").get("sync");
    if (param === "1") sessionStorage.setItem("workout-tracker:practice-sync", "1");
    else if (param === "0") sessionStorage.removeItem("workout-tracker:practice-sync");
    return sessionStorage.getItem("workout-tracker:practice-sync") === "1";
  } catch {
    return false;
  }
}

// ---- Shared helpers used by both adapters -------------------------------------------

export function normalizeSet(s) {
  if (!s) return s;
  return {
    ...s,
    set_order: Number(s.set_order) || 0,
    reps: Number(s.reps) || 0,
    weight_lb: Number(s.weight_lb) || 0,
    duration_sec: s.duration_sec == null ? null : Number(s.duration_sec),
    distance_mi: s.distance_mi == null ? null : Number(s.distance_mi),
  };
}

/** The error for a name + equipment that is taken. The UI offers a merge when it sees the code. */
export function duplicateExerciseError(name, equipment) {
  const err = new Error(`"${name}" (${equipment}) already exists.`);
  err.code = "duplicate-exercise";
  return err;
}

const SET_VALUES = ["weight_lb", "reps", "duration_sec", "distance_mi"];

/** A routine's items with only the known fields; anything unusable is dropped. */
export function cleanRoutineItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it.exercise_id === "string" && Array.isArray(it.sets) && it.sets.length)
    .map((it) => ({
      exercise_id: it.exercise_id,
      sets: it.sets.map((s) => Object.fromEntries(SET_VALUES.map((k) => [k, s?.[k] == null || !Number.isFinite(Number(s[k])) ? null : Number(s[k])]))),
    }));
}

export function normalizeRoutine(r) {
  return r && { ...r, tags: cleanTags(r.tags), items: cleanRoutineItems(r.items), user: r.user || null };
}

/** Routine items with one exercise replaced by another; if both are there, their sets are joined. */
export function repointItems(items, fromId, intoId) {
  const out = [];
  for (const it of items) {
    const exercise_id = it.exercise_id === fromId ? intoId : it.exercise_id;
    const there = out.find((x) => x.exercise_id === exercise_id);
    if (there) there.sets = [...there.sets, ...it.sets];
    else out.push({ ...it, exercise_id });
  }
  return out;
}

/** A list of ids without blanks or repeats, in the order given. */
export function cleanIds(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id))];
}

export function normalizeSharedDay(r) {
  return r && { user_id: r.user_id, date: r.date, with_ids: cleanIds(r.with_ids), exercise_ids: cleanIds(r.exercise_ids), updated_at: r.updated_at || null };
}

/** The ISO date `days` before an ISO date. */
export function daysBefore(date, days) {
  const [y, m, d] = String(date).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - days));
  return t.toISOString().slice(0, 10);
}

/** Shared days older than this many days are deleted when their owner saves a new one. */
export const SHARED_DAYS_KEPT = 14;

export function byName(a, b) {
  return a.name.localeCompare(b.name);
}

export function normalizeWorkout(w) {
  if (!w) return w;
  const sets = Array.isArray(w.sets) ? w.sets.map(normalizeSet) : [];
  sets.sort(bySetOrder);
  return { ...w, tags: cleanTags(w.tags), partner_id: w.partner_id || null, partner: w.partner || null, sets };
}

export function bySetOrder(a, b) {
  return a.set_order - b.set_order || String(a.created_at).localeCompare(String(b.created_at));
}

export function byDateDesc(a, b) {
  return (
    String(b.date).localeCompare(String(a.date)) ||
    String(b.created_at).localeCompare(String(a.created_at))
  );
}

/**
 * Group flat set rows (each carrying `workout: {id, date}`) into sessions, oldest first.
 * The embedded `workout` object is removed from the returned sets.
 */
export function groupSetsIntoSessions(rows) {
  const byWorkout = new Map();
  for (const row of rows) {
    const { workout, ...set } = row;
    if (!workout) continue;
    let session = byWorkout.get(workout.id);
    if (!session) {
      session = { date: workout.date, workout_id: workout.id, sets: [] };
      byWorkout.set(workout.id, session);
    }
    session.sets.push(normalizeSet(set));
  }
  const sessions = [...byWorkout.values()];
  for (const s of sessions) s.sets.sort(bySetOrder);
  sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return sessions;
}
