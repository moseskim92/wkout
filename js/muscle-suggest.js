// Works out muscles, muscle group and equipment from an exercise's name, so nobody has to
// know anatomy to add one. Pure functions, no DOM; safe to import from Node.
//
// suggestFor() looks, in this order, for: the same name among the exercises already in the
// app and in the bundled library, a keyword ("curl", "pushdown", "row"), and at last the
// library entry that shares most words. It returns null when nothing fits.

import { EXERCISE_LIBRARY } from "./exercise-library.js";
import { EXERCISE_SEED, exerciseKey } from "./exercises-seed.js";

// ---- names --------------------------------------------------------------------------------

// Spellings that mean the same thing, applied to the cleaned-up lower-case name.
const SPELLINGS = [
  [/\bdb\b/g, "dumbbell"],
  [/\bbb\b/g, "barbell"],
  [/\bkb\b/g, "kettlebell"],
  [/\bohp\b/g, "overhead press"],
  [/\brdl\b/g, "romanian deadlift"],
  [/\bbw\b/g, "bodyweight"],
  [/\bbody weight\b/g, "bodyweight"],
  [/\bhammer strength\b/g, "machine"], // the brand, not a hammer curl
  [/\bdead lift\b/g, "deadlift"],
  [/\btbar\b/g, "t bar"],
  [/\bskull ?crusher\b/g, "skull crusher"],
  [/\b(pull|push|chin|sit|step) ?up\b/g, "$1 up"],
  [/\b(pull|push|press) down\b/g, "$1down"],
  [/\bpressdown\b/g, "pushdown"],
  [/\bkick back\b/g, "kickback"],
  [/\b(fly|flye|flie)\b/g, "fly"],
  [/\bez bar\b/g, "barbell"],
  [/\babdominal\b/g, "ab"],
  [/\bdeltoid\b/g, "delt"],
];

function singular(word) {
  if (word === "abs") return "ab";
  if (word === "calves") return "calf";
  if (word.length < 4 || !word.endsWith("s") || word.endsWith("ss")) return word;
  if (/(ss|ch|sh|x)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("ies") && word !== "flies") return `${word.slice(0, -3)}y`;
  return word.slice(0, -1);
}

/** "Cable Push-Downs" -> "cable pushdown": lower case, no punctuation, singular, one spelling. */
export function normalizeName(name) {
  let text = String(name || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map(singular)
    .join(" ");
  for (const [pattern, to] of SPELLINGS) text = text.replace(pattern, to);
  return text;
}

/** Same words, ignoring spaces: "face pulls" and "Facepull" are equal. */
const compact = (normalized) => normalized.replace(/ /g, "");

// ---- equipment ----------------------------------------------------------------------------

const EQUIPMENT_WORDS = [
  ["smith", /\bsmith( machine)?\b/g],
  ["kettlebell", /\bkettlebell\b/g],
  ["dumbbell", /\bdumbbell\b/g],
  ["barbell", /\b(barbell|trap bar)\b/g],
  ["cable", /\bcable\b/g],
  ["band", /\b(band|banded)\b/g],
  ["bodyweight", /\bbodyweight\b/g],
  ["machine", /\bmachine\b/g],
];
const CARDIO_EQUIPMENT_WORDS = [
  ["treadmill", /\btreadmill\b/g],
  ["outdoor", /\b(outdoor|outside|trail|street|road)\b/g],
  ["stationary", /\b(stationary|spin|spinning|peloton)\b/g],
  ["pool", /\bpool\b/g],
  ["machine", /\bmachine\b/g],
];

/** The equipment named in an exercise name, or null. */
export function equipmentFromName(name, kind = "strength") {
  const text = normalizeName(name);
  const words = kind === "cardio" ? CARDIO_EQUIPMENT_WORDS : EQUIPMENT_WORDS;
  return words.find(([, pattern]) => text.search(pattern) >= 0)?.[0] || null;
}

/** The normalized name without its equipment words; the whole name if nothing else is left. */
function movement(name) {
  const text = normalizeName(name);
  let rest = text;
  for (const [, pattern] of EQUIPMENT_WORDS) rest = rest.replace(pattern, " ");
  return rest.replace(/ +/g, " ").trim() || text;
}

// ---- keyword rules ------------------------------------------------------------------------

// First match wins, so the specific ones come first. Matched against normalizeName().
const REAR_SHOULDERS = /\b(face ?pull|rear delt|reverse (fly|pec|cable cross|machine fly)|rear lateral)/;
const RULES = [
  [REAR_SHOULDERS, "shoulders", ["shoulders", "middle back"]],
  // legs that share a word with something else ("curl", "press", "raise", "extension")
  [/\b(leg|hamstring) curl|\bhamstring|\bnordic\b|\bglute ham\b/, "legs", ["hamstrings"]],
  [/\bleg extension|\bsissy\b/, "legs", ["quads"]],
  [/\bcalf\b|\bheel raise|\btibiali/, "legs", ["calves"]],
  [/\badduct|\binner thigh|\bcopenhagen/, "legs", ["adductors"]],
  [/\babduct|\bouter thigh|\bclam ?shell|\bfire hydrant|\bmonster walk/, "legs", ["glutes"]],
  [/\bhip (thrust|raise|extension)|\bglute|\bdonkey kick/, "legs", ["glutes"]],
  // core
  [/\boblique|\bside (bend|plank|crunch)|\btwist|\bwood ?chop|\bpallof|\bwindmill/, "core", ["obliques", "abs"]],
  [/\b(leg|knee|hip) raise|\bknee tuck|\btoe to bar|\bcrunch|\bsit up|\bplank|\bab\b|\bcore\b|\bhollow|\bdead bug|\broll ?out|\bv up|\bflutter|\bmountain climber|\bl sit/, "core", ["abs"]],
  // arms
  [/\bwrist|\bforearm|\bgripper|\bfinger curl/, "arms", ["forearms"]],
  [/\bfarmer|\bcarry\b/, "arms", ["forearms", "traps"]],
  [/\btricep|\bpushdown|\bskull|\boverhead extension|\bfrench press|\bjm press|\bkickback|\bclose grip (bench|press)|\bbench dip/, "arms", ["triceps"]],
  [/\bhammer|\breverse curl|\bzottman/, "arms", ["biceps", "forearms"]],
  [/\bcurl|\bbicep|\bpreacher/, "arms", ["biceps"]],
  // back
  [/\bromanian|\bstiff leg|\bstraight leg deadlift|\bgood morning/, "legs", ["hamstrings", "glutes"]],
  [/\bdeadlift|\brack pull/, "back", ["hamstrings", "glutes", "lower back"]],
  [/\bback extension|\bhyperextension|\bsuperman/, "back", ["lower back"]],
  [/\bshrug/, "back", ["traps"]],
  [/\bupright row|\bhigh pull/, "shoulders", ["shoulders", "traps"]],
  // shoulders, before the chest's "press", "fly" and "push up"
  [/\b(lateral|front|side|y) raise|\bdelt|\barnold|\b(shoulder|overhead|military|push|landmine|viking|z|cuban) press|\bpike push up|\bhandstand|\bshoulder/, "shoulders", ["shoulders"]],
  [/\bchin up/, "back", ["lats", "biceps"]],
  [/\bpulldown|\bpull up|\blat\b|\bmuscle up/, "back", ["lats"]],
  [/\bpullover/, "back", ["lats", "chest"]],
  [/\brow\b/, "back", ["middle back", "lats"]],
  // chest
  [/\bincline .*(press|bench)|\bincline bench/, "chest", ["chest", "shoulders"]],
  [/\bdip\b/, "chest", ["chest", "triceps"]],
  [/\bbench|\bchest|\bpec\b|\bpush up|\bfly\b|\bcrossover|\bcross over|\bfloor press|\bsvend/, "chest", ["chest"]],
  // legs
  [/\bswing\b|\bpull through/, "legs", ["glutes", "hamstrings"]],
  [/\bthruster|\bwall ball/, "legs", ["quads", "glutes", "shoulders"]],
  [/\bclean\b|\bsnatch/, "legs", ["quads", "glutes", "traps"]],
  [/\bsquat|\blunge|\bleg press|\bstep up|\bwall sit|\bsled|\bbox jump|\bleg\b|\bquad\b/, "legs", ["quads", "glutes"]],
];

const CARDIO_RULES = [
  [/\bincline walk|\bstair|\bstep mill/, ["glutes", "quads", "calves"]],
  [/\brun|\bjog|\bsprint/, ["quads", "hamstrings", "calves"]],
  [/\bwalk|\bruck|\bjump rope|\bskip/, ["calves", "quads"]],
  [/\bhike|\bhiking|\bclimb/, ["quads", "glutes", "calves"]],
  [/\bbike|\bbiking|\bcycl|\bspin|\bellip|\bskat/, ["quads", "glutes"]],
  [/\brow|\berg\b/, ["middle back", "lats", "quads"]],
  [/\bswim|\bfreestyle|\bbackstroke|\bbreaststroke/, ["lats", "shoulders"]],
  [/\bbox|\bkickbox/, ["shoulders", "abs"]],
];

// ---- suggestions --------------------------------------------------------------------------

const GROUP_OF_MUSCLE = {
  chest: "chest",
  shoulders: "shoulders",
  biceps: "arms",
  triceps: "arms",
  forearms: "arms",
  abs: "core",
  obliques: "core",
  traps: "back",
  lats: "back",
  "middle back": "back",
  "lower back": "back",
  glutes: "legs",
  quads: "legs",
  hamstrings: "legs",
  adductors: "legs",
  calves: "legs",
};

/** The muscle group most of these muscles belong to (the first one on a tie), or "other". */
export function groupForMuscles(muscles) {
  const votes = new Map();
  for (const m of muscles || []) {
    const g = GROUP_OF_MUSCLE[m];
    if (g) votes.set(g, (votes.get(g) || 0) + 1);
  }
  let best = "other";
  for (const [g, n] of votes) if (n > (votes.get(best) || 0)) best = g;
  return best;
}

const indexed = (list) => list.map((ex) => ({ ex, text: compact(normalizeName(ex.name)), move: movement(ex.name) }));
let libraryIndex = null;
const library = () => (libraryIndex ||= indexed(EXERCISE_LIBRARY));

const sortedWords = (text) => text.split(" ").sort().join(" ");

/**
 * What an exercise with this name most likely works.
 * @param {string} name
 * @param {{ kind?: "strength"|"cardio", exercises?: object[] }} options  exercises already in the app
 * @returns {{ muscle_group: string, muscles: string[], equipment: string|null } | null}
 */
export function suggestFor(name, { kind = "strength", exercises = [] } = {}) {
  const text = normalizeName(name);
  if (text.length < 3) return null;
  const equipment = equipmentFromName(name, kind);
  const answer = (muscle_group, muscles) => ({ muscle_group, muscles: [...muscles], equipment });

  if (kind === "cardio") {
    const known = indexed(exercises.filter((e) => e.kind === "cardio")).find((x) => x.text === compact(text) && x.ex.muscles?.length);
    if (known) return answer("other", known.ex.muscles);
    const rule = CARDIO_RULES.find(([pattern]) => pattern.test(text));
    return rule ? answer("other", rule[1]) : null;
  }

  // Our regions have no "rear shoulders", so this family gets its upper-back part added.
  if (REAR_SHOULDERS.test(text)) return answer(RULES[0][1], RULES[0][2]);

  const usable = (e) => e.kind !== "cardio" && (e.muscles || e.primary)?.length;
  const known = [...indexed(EXERCISE_SEED.filter(usable)), ...library(), ...indexed(exercises.filter(usable))];
  const from = (x) => answer(x.ex.muscle_group, x.ex.primary || x.ex.muscles);
  const same = known.find((x) => x.text === compact(text));
  if (same) return from(same);
  const move = sortedWords(movement(name));
  const close = known.find((x) => sortedWords(x.move) === move);
  if (close) return from(close);

  const rule = RULES.find(([pattern]) => pattern.test(text));
  if (rule) return answer(rule[1], rule[2]);

  // Last resort: the library entry sharing most words with it.
  const words = new Set(movement(name).split(" "));
  let best = null;
  let bestScore = 0.59;
  for (const x of library()) {
    const theirs = new Set(x.move.split(" "));
    const shared = [...words].filter((w) => theirs.has(w)).length;
    const score = shared / (words.size + theirs.size - shared);
    if (score > bestScore) [best, bestScore] = [x, score];
  }
  return best ? from(best) : null;
}

// ---- finding things that are already there ------------------------------------------------

/**
 * Exercises that look like the one being typed: the same name apart from case, spacing,
 * punctuation or plural, or the same library entry. The same movement on different equipment
 * is a separate exercise, so `equipment` narrows it down when it is known (null = any).
 */
export function findDuplicates(name, equipment, exercises, kind = "strength") {
  const text = compact(normalizeName(name));
  if (text.length < 3) return [];
  const wanted = equipmentFromName(name, kind) || equipment;
  const move = compact(movement(name));
  const seeds = new Set(library().filter((x) => x.text === text && x.ex.seed).map((x) => x.ex.seed));
  return exercises.filter((ex) => {
    if ((ex.kind === "cardio") !== (kind === "cardio")) return false;
    if (seeds.has(exerciseKey(ex))) return true;
    if (wanted && ex.equipment !== wanted) return false;
    return compact(normalizeName(ex.name)) === text || compact(movement(ex.name)) === move;
  });
}

/** Does every typed word appear in this text? Also matches other spellings ("push downs"). */
export function matchesSearch(haystack, query) {
  const raw = haystack.toLowerCase();
  const terms = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.every((t) => raw.includes(t))) return true;
  const plain = ` ${normalizeName(haystack)}`;
  const words = normalizeName(query).split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => plain.includes(` ${w}`));
}

/**
 * Library entries matching a search, best first, leaving out what the app already has.
 * @param {{ equipment?: string|null, muscle_group?: string|null }} filters
 */
export function searchLibrary(query, exercises, { equipment = null, muscle_group = null } = {}) {
  const typed = normalizeName(query);
  if (typed.length < 2) return [];
  const have = new Set(exercises.map(exerciseKey));
  const haveNames = new Set(exercises.map((e) => `${compact(movement(e.name))}|${e.equipment}`));
  return library()
    .filter(({ ex, move }) => {
      if (equipment && ex.equipment !== equipment) return false;
      if (muscle_group && ex.muscle_group !== muscle_group) return false;
      if (have.has(exerciseKey(ex)) || (ex.seed && have.has(ex.seed)) || haveNames.has(`${compact(move)}|${ex.equipment}`)) return false;
      return matchesSearch(`${ex.name} ${ex.equipment} ${ex.muscle_group} ${ex.muscles.join(" ")}`, query);
    })
    .map((x) => ({ ...x, inName: matchesSearch(x.ex.name, query) }))
    .sort((a, b) => b.inName - a.inName || a.ex.name.length - b.ex.name.length || a.ex.name.localeCompare(b.ex.name))
    .map((x) => x.ex);
}
