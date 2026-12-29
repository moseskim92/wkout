// Training together: two or more people link their workouts for a day.
//
// Each linked phone publishes the day's exercise list (store.setSharedDay). A partner's phone
// reads it, together with the partner's logged sets, and adds whatever is new to its own plan
// with its owner's numbers. Nothing is ever logged for someone else, and removing an exercise
// on one phone never removes it on another.
//
// A link has a direction: my row lists who I train with. Someone who listed me, and whom I
// haven't listed back, shows up as an invitation to join.
//
// Everything above "On this device" is pure and safe to import from Node.

import { copySets } from "./plan.js";
import { groupByExercise } from "./stats.js";

/**
 * Where I stand on a day.
 * @param {object[]} rows  everyone's SharedDay rows for that day
 * @param {string[]} hidden  people whose invitation I answered "Not now"
 * @returns {{ meId: string, mine: object|null, partners: string[], invites: string[] }}
 */
export function linkState(rows, meId, hidden = []) {
  const mine = rows.find((r) => r.user_id === meId) || null;
  const partners = mine ? mine.with_ids.filter((id) => id !== meId) : [];
  const invites = rows
    .filter((r) => r.user_id !== meId && r.with_ids.includes(meId) && !partners.includes(r.user_id) && !hidden.includes(r.user_id))
    .map((r) => r.user_id);
  return { meId, mine, partners, invites };
}

/**
 * What my partners have in their workouts, in the order it showed up there:
 * [{ exercise_id, user_id, sets }], `sets` being that partner's logged sets of it (maybe none
 * yet). An exercise that several partners have is listed once, for the first of them.
 * @param {object[]} workouts  the partners' workouts of that day (missing ones left out)
 */
export function partnerExercises(partnerIds, rows, workouts) {
  const out = new Map();
  for (const id of partnerIds) {
    const row = rows.find((r) => r.user_id === id);
    const logged = groupByExercise(workouts.find((w) => w.user_id === id)?.sets || []);
    const setsOf = new Map(logged.map((g) => [g.exercise_id, g.sets]));
    for (const exerciseId of new Set([...(row?.exercise_ids || []), ...setsOf.keys()])) {
      if (!out.has(exerciseId)) out.set(exerciseId, { exercise_id: exerciseId, user_id: id, sets: setsOf.get(exerciseId) || [] });
    }
  }
  return [...out.values()];
}

/**
 * Which of the partners' exercises to add to my plan now.
 * @param {object[]} items  from partnerExercises()
 * @param {object} o
 * @param {string[]} o.seen  exercise ids dealt with before (added, or already mine, or removed by me)
 * @param {Iterable<string>} o.present  exercise ids in my workout now, done or planned
 * @param {Iterable<string>} o.known  exercise ids this phone knows about
 * @returns {{ add: object[], seen: string[] }}  `seen` is the list to remember from now on
 *
 * An exercise this phone doesn't know yet is left for the next round, when it has arrived.
 */
export function freshFromPartners(items, { seen = [], present = [], known = [] }) {
  const done = new Set(seen);
  const mine = new Set(present);
  const have = new Set(known);
  const add = [];
  for (const it of items) {
    if (done.has(it.exercise_id) || !have.has(it.exercise_id)) continue;
    done.add(it.exercise_id);
    if (!mine.has(it.exercise_id)) add.push(it);
  }
  return { add, seen: [...done] };
}

/**
 * The rows to plan for an exercise a partner added: my numbers from last time if I have
 * done it before, else the partner's sets without the weight, else one empty row.
 */
export function rowsFor(exercise, mineLast, partnerSets) {
  if (mineLast?.length) return copySets(exercise, mineLast, "source", null);
  if (partnerSets?.length) return copySets(exercise, partnerSets, "blank", null);
  return [{}];
}

/** "Mk", "Mk and Jk", "Mk, Jk and Sam". */
export function nameList(names) {
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A string that changes when anything a partner shares changes. */
export function partnerSignature(link, workouts) {
  const rows = link.rows
    .filter((r) => link.partners.includes(r.user_id) || r.with_ids.includes(link.meId))
    .map((r) => [r.user_id, r.with_ids, r.exercise_ids]);
  const sets = workouts.map((w) => [w.user_id, w.sets.map((s) => [s.id, s.weight_lb, s.reps, s.duration_sec, s.distance_mi])]);
  return JSON.stringify([rows, sets]);
}

// ---- On this device -----------------------------------------------------------------------
// Per person and day: which partner exercises were dealt with (`seen`), and whose invitation
// was declined (`hidden`).

const PREFIX = "workout-tracker:together:";
const KEPT_DAYS = 14;
const keyFor = (userId, date) => `${PREFIX}${userId}:${date}`;

export function loadLocal(userId, date) {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(keyFor(userId, date)));
  } catch {
    /* unreadable or unavailable: same as nothing saved */
  }
  return { seen: [], hidden: [], ...(raw && typeof raw === "object" ? raw : {}) };
}

export function saveLocal(userId, date, value) {
  try {
    localStorage.setItem(keyFor(userId, date), JSON.stringify(value));
    forgetOldDays(date);
  } catch {
    /* storage unavailable: an exercise may be offered twice, nothing worse */
  }
}

function forgetOldDays(date) {
  const [y, m, d] = date.split("-").map(Number);
  const cutoff = new Date(Date.UTC(y, m - 1, d - KEPT_DAYS)).toISOString().slice(0, 10);
  const old = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith(PREFIX) && key.slice(-10) < cutoff) old.push(key);
  }
  for (const key of old) localStorage.removeItem(key);
}
