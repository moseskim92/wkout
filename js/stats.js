// Pure workout math. No DOM, no storage; safe to import from Node for testing.
// Cardio entries never count here: they have no weight, so no volume, PR or 1RM.

import { isCardio } from "./cardio.js";

/** The strength sets of a list (cardio entries left out). */
export function lifts(sets) {
  return (sets || []).filter((s) => !isCardio(s.exercise));
}

/** Estimated one-rep max (Epley): w * (1 + reps / 30). A single rep is the weight itself. */
export function epley1RM(weight, reps) {
  const w = Number(weight) || 0;
  const r = Number(reps) || 0;
  if (r <= 0 || w <= 0) return 0;
  if (r === 1) return w;
  return w * (1 + r / 30);
}

/** True if set `a` beats set `b`: heavier, or same weight with more reps. */
export function isBetterSet(a, b) {
  if (!b) return Boolean(a);
  if (!a) return false;
  const aw = Number(a.weight_lb) || 0;
  const bw = Number(b.weight_lb) || 0;
  if (aw !== bw) return aw > bw;
  return (Number(a.reps) || 0) > (Number(b.reps) || 0);
}

/** The top set: heaviest weight, ties broken by reps. Sets with 0 reps are ignored. */
export function topSet(sets) {
  let best = null;
  for (const s of lifts(sets)) {
    if ((Number(s.reps) || 0) <= 0) continue;
    if (isBetterSet(s, best)) best = s;
  }
  return best;
}

/** Total volume in lb (sum of weight * reps). */
export function volume(sets) {
  let v = 0;
  for (const s of lifts(sets)) v += (Number(s.weight_lb) || 0) * (Number(s.reps) || 0);
  return v;
}

/** Best estimated 1RM across a list of sets. */
export function best1RM(sets) {
  let best = 0;
  for (const s of lifts(sets)) best = Math.max(best, epley1RM(s.weight_lb, s.reps));
  return best;
}

/** Most reps in a single set (used for bodyweight-only movements). */
export function maxReps(sets) {
  let best = 0;
  for (const s of lifts(sets)) best = Math.max(best, Number(s.reps) || 0);
  return best;
}

/**
 * Is the top set of `currentSets` a PR versus all earlier sessions?
 * `priorSessions` are sessions ({date, sets}) strictly before the current one.
 * The first ever session is not counted as a PR (there is nothing to beat).
 */
export function isPR(currentSets, priorSessions) {
  const current = topSet(currentSets);
  if (!current) return false;
  let prior = null;
  for (const session of priorSessions || []) {
    const t = topSet(session.sets);
    if (isBetterSet(t, prior)) prior = t;
  }
  if (!prior) return false;
  return isBetterSet(current, prior);
}

/** Group a workout's sets by exercise, preserving the order exercises first appear. */
export function groupByExercise(sets) {
  const groups = new Map();
  for (const s of sets || []) {
    let g = groups.get(s.exercise_id);
    if (!g) {
      g = { exercise_id: s.exercise_id, exercise: s.exercise, sets: [] };
      groups.set(s.exercise_id, g);
    }
    g.sets.push(s);
  }
  return [...groups.values()];
}

/**
 * Mark PRs across a list of workouts (any users, any order).
 * Returns a Set of keys `${workout_id}|${exercise_id}` whose top set beat every
 * earlier session of that user on that exercise.
 */
export function computePRKeys(workouts) {
  const ordered = [...(workouts || [])].sort(
    (a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.created_at).localeCompare(String(b.created_at)),
  );
  const bestByUserExercise = new Map();
  const keys = new Set();
  for (const w of ordered) {
    for (const g of groupByExercise(w.sets)) {
      const k = `${w.user_id}|${g.exercise_id}`;
      const t = topSet(g.sets);
      if (!t) continue;
      const prev = bestByUserExercise.get(k);
      if (prev && isBetterSet(t, prev)) keys.add(`${w.id}|${g.exercise_id}`);
      if (isBetterSet(t, prev)) bestByUserExercise.set(k, t);
    }
  }
  return keys;
}

/**
 * Per-session series for the Progress chart, from getExerciseHistory() output.
 * Returns [{date, topWeight, topReps, e1rm, maxReps, sets}], oldest first,
 * skipping sessions with no completed reps.
 */
export function sessionSeries(sessions) {
  const out = [];
  for (const s of sessions || []) {
    const t = topSet(s.sets);
    if (!t) continue;
    out.push({
      date: s.date,
      topWeight: Number(t.weight_lb) || 0,
      topReps: Number(t.reps) || 0,
      e1rm: best1RM(s.sets),
      maxReps: maxReps(s.sets),
      sets: s.sets,
    });
  }
  return out;
}

/** Summary stats for the Progress view. */
export function exerciseSummary(sessions) {
  let bestSet = null;
  let bestE1RM = 0;
  let count = 0;
  let last = null;
  for (const s of sessions || []) {
    const t = topSet(s.sets);
    if (!t) continue;
    count += 1;
    if (isBetterSet(t, bestSet)) bestSet = t;
    bestE1RM = Math.max(bestE1RM, best1RM(s.sets));
    if (!last || s.date > last) last = s.date;
  }
  return { bestSet, bestE1RM, sessions: count, lastDate: last };
}

/** Someone counts as training now if their newest set is at most this old. */
export const TRAINING_NOW_MS = 90 * 60 * 1000;

/**
 * Is this workout happening right now? It must be dated `today` with its newest set logged
 * within the last 90 minutes. Returns { minutes } since its first set, or null.
 */
export function trainingNow(w, today, now = Date.now()) {
  if (!w || w.date !== today || !w.sets?.length) return null;
  const times = w.sets.map((s) => Date.parse(s.created_at)).filter(Number.isFinite);
  if (!times.length || now - Math.max(...times) > TRAINING_NOW_MS) return null;
  return { startedAt: Math.min(...times), minutes: Math.max(0, Math.round((now - Math.min(...times)) / 60000)) };
}

/**
 * How the best set so far compares with last time: "5 lb over last time", "2 reps over last
 * time", or "" when it isn't better (or there is nothing to compare with).
 */
export function overLastTime(currentSets, lastSets) {
  const now = topSet(currentSets);
  const then = topSet(lastSets);
  if (!now || !then || !isBetterSet(now, then)) return "";
  const lb = Math.round((now.weight_lb - then.weight_lb) * 100) / 100;
  if (lb > 0) return `${lb} lb over last time`;
  const reps = now.reps - then.reps;
  return `${reps} rep${reps === 1 ? "" : "s"} over last time`;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * What to try today, from the most recent earlier session of an exercise. The rule:
 *   - Look at the sets done at that session's heaviest weight.
 *   - At least two of them, all with the same reps: go up, by 5 lb (2.5 lb below 20 lb).
 *   - Otherwise stay at that weight and aim for up to 2 more reps per set, but no more than
 *     the best set had.
 *   - No weight at all (bodyweight): one more rep on each set.
 *
 * Returns { weight_lb, reps, text } or null when there is nothing to go on. `reps` is the aim
 * per set, or null to leave the reps alone.
 */
export function suggestNext(lastSets) {
  const done = lifts(lastSets).filter((s) => Number(s.reps) > 0);
  if (!done.length) return null;
  const weight = Math.max(...done.map((s) => Number(s.weight_lb) || 0));
  const top = done.filter((s) => (Number(s.weight_lb) || 0) === weight);
  const reps = top.map((s) => Number(s.reps));
  const best = Math.max(...reps);

  if (weight === 0) {
    const aim = reps.map((r) => r + 1);
    const text =
      aim.length > 1
        ? `Last time: ${reps.join(", ")} reps. Try one more on each: ${aim.join(", ")}.`
        : `Last time: ${reps[0]} ${reps[0] === 1 ? "rep" : "reps"}. Try ${aim[0]} today.`;
    return { weight_lb: 0, reps: aim, text };
  }
  if (top.length === 1) {
    return { weight_lb: weight, reps: [best], text: `Last time: only one set at ${weight} (${best} ${best === 1 ? "rep" : "reps"}). Stay at ${weight} and match it on every set.` };
  }
  if (reps.every((r) => r === best)) {
    const next = round2(weight + (weight < 20 ? 2.5 : 5));
    const sets = `${top.length === 2 ? "both" : `all ${top.length}`} ${top.length < done.length ? "top sets" : "sets"}`;
    return { weight_lb: next, reps: null, text: `Last time: ${weight} × ${best} on ${sets}. Try ${next} today.` };
  }
  const aim = reps.map((r) => Math.min(best, r + 2));
  const dropped = reps.every((r, i) => i === 0 || r <= reps[i - 1]);
  return {
    weight_lb: weight,
    reps: aim,
    text: `Last time reps ${dropped ? "dropped" : "varied"} (${reps.join(", ")}) at ${weight}. Stay at ${weight} and aim for ${aim.join(", ")}.`,
  };
}
