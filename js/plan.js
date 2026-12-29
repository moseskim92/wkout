// Planned sets: what you intend to do on a day, before any of it is done.
// The database only ever holds sets that were really done, so the plan lives in this
// device's localStorage, one entry per user and date. Checking a planned row off logs it
// and removes it from here; a plan with no exercises left is deleted.
//
// Plan  { exercises: [{ exercise_id, sets: PlannedSet[] }], tags: string[], partner: {id, name} | null }
//       tags and partner wait here until the day's workout exists (it is created by the first
//       logged set), so a copied workout that never happens leaves no trace in the database.
// PlannedSet { id, weight_lb, reps, duration_sec, distance_mi, notes }   (null = left blank)
//
// Everything except loadPlan / savePlan / updatePlan is pure and safe to import from Node.

import { isCardio } from "./cardio.js";
import { repointItems } from "./store.js";

const PREFIX = "workout-tracker:plan:";
const FIELDS = ["weight_lb", "reps", "duration_sec", "distance_mi", "notes"];

export function emptyPlan() {
  return { exercises: [], tags: [], partner: null };
}

let counter = 0;
export function plannedSet(values = {}) {
  counter += 1;
  const set = { id: `p${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 7)}` };
  for (const f of FIELDS) set[f] = values[f] ?? null;
  return set;
}

export function plannedCount(plan) {
  return plan ? plan.exercises.reduce((n, e) => n + e.sets.length, 0) : 0;
}

// ---- changes (all return the plan they were given, modified) ----------------------------

export function addPlanned(plan, exerciseId, sets, { front = false } = {}) {
  let entry = plan.exercises.find((e) => e.exercise_id === exerciseId);
  if (!entry) {
    entry = { exercise_id: exerciseId, sets: [] };
    plan.exercises.push(entry);
  }
  entry.sets = front ? [...sets, ...entry.sets] : [...entry.sets, ...sets];
  return plan;
}

export function removePlannedSet(plan, exerciseId, setId) {
  for (const e of plan.exercises) {
    if (e.exercise_id === exerciseId) e.sets = e.sets.filter((s) => s.id !== setId);
  }
  plan.exercises = plan.exercises.filter((e) => e.sets.length);
  return plan;
}

export function removePlannedExercise(plan, exerciseId) {
  plan.exercises = plan.exercises.filter((e) => e.exercise_id !== exerciseId);
  return plan;
}

export function patchPlannedSet(plan, setId, patch) {
  for (const e of plan.exercises) {
    for (const s of e.sets) if (s.id === setId) Object.assign(s, patch);
  }
  return plan;
}

/**
 * Add copied exercises to a plan. Exercises already planned, or already logged that day
 * (`loggedIds`), are skipped so nothing is doubled.
 * @param {Array<{exercise_id: string, sets: object[]}>} items
 */
export function mergePlan(plan, items, loggedIds = []) {
  const taken = new Set([...plan.exercises.map((e) => e.exercise_id), ...loggedIds]);
  let added = 0;
  for (const item of items) {
    if (taken.has(item.exercise_id) || !item.sets.length) continue;
    taken.add(item.exercise_id);
    addPlanned(plan, item.exercise_id, item.sets.map(plannedSet));
    added += 1;
  }
  return { plan, added };
}

/**
 * The sets to plan for one copied exercise.
 * @param {object} exercise
 * @param {object[]} source  the copied workout's sets of this exercise
 * @param {"mine"|"source"|"blank"} mode
 * @param {object[]|null} mine  my latest session of it, if any
 * @param {number} delta  lb added to every set (never below 0)
 *
 * "mine" keeps the source's number of sets; if my session was shorter, its last set repeats.
 * "blank" leaves out the weight (strength) or the distance (cardio) and keeps reps / time.
 */
export function copySets(exercise, source, mode, mine, delta = 0) {
  const cardio = isCardio(exercise);
  return source.map((src, i) => {
    const from = mode === "mine" && mine?.length ? mine[Math.min(i, mine.length - 1)] : src;
    if (cardio) {
      return {
        duration_sec: from.duration_sec,
        distance_mi: mode === "blank" ? null : from.distance_mi,
        notes: from.notes || null,
      };
    }
    // A routine saved from a plan can have sets without a weight.
    const weight = mode === "blank" || from.weight_lb == null ? null : Math.max(0, Math.round((from.weight_lb + delta) * 100) / 100);
    return { weight_lb: weight, reps: from.reps };
  });
}

// ---- storage ----------------------------------------------------------------------------

const keyFor = (userId, date) => `${PREFIX}${userId}:${date}`;

/** The saved plan for a day, or null. */
export function loadPlan(userId, date) {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(keyFor(userId, date)));
  } catch {
    /* unreadable or unavailable: same as no plan */
  }
  if (!raw || !Array.isArray(raw.exercises) || !raw.exercises.length) return null;
  return { ...emptyPlan(), ...raw };
}

export function savePlan(userId, date, plan) {
  try {
    if (plan.exercises.length) localStorage.setItem(keyFor(userId, date), JSON.stringify(plan));
    else localStorage.removeItem(keyFor(userId, date));
  } catch (err) {
    throw new Error(`Could not save the plan on this device: ${err.message}`);
  }
}

/** After two exercises were merged: use the kept one in every plan on this device. */
export function repointPlans(fromId, intoId) {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith(PREFIX)) keys.push(key);
  }
  for (const key of keys) {
    try {
      const plan = JSON.parse(localStorage.getItem(key));
      if (!plan?.exercises?.some((e) => e.exercise_id === fromId)) continue;
      plan.exercises = repointItems(plan.exercises, fromId, intoId);
      localStorage.setItem(key, JSON.stringify(plan));
    } catch {
      /* unreadable plan: it is ignored everywhere else too */
    }
  }
}

/** Load, change with `fn(plan)`, save. */
export function updatePlan(userId, date, fn) {
  const plan = loadPlan(userId, date) || emptyPlan();
  fn(plan);
  savePlan(userId, date, plan);
}
