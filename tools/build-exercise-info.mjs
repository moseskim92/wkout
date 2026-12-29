// One-off build step: download free-exercise-db and write two files:
//   js/exercise-info.js     photos and instructions for the starter exercises
//   js/exercise-library.js  name, equipment and muscles of every strength exercise, for the
//                           picker's "From the library" section and for muscle suggestions
//
//   node tools/build-exercise-info.mjs             both files
//   node tools/build-exercise-info.mjs --library   only the library
//
// free-exercise-db (https://github.com/yuhonas/free-exercise-db) is public domain
// (Unlicense). We don't load its whole JSON at runtime; this script picks the
// entries that match our seed exercises (hand-curated MAP below) and writes a small
// module with two step photos, the written instructions and the muscles for each.
//
// Re-run it after changing MAP or adding seed exercises. Needs Node 18+ (global fetch).

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { EXERCISE_SEED, exerciseKey, MUSCLES } from "../js/exercises-seed.js";

const SOURCE_URL = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json";
const OUT = fileURLToPath(new URL("../js/exercise-info.js", import.meta.url));
const LIBRARY_OUT = fileURLToPath(new URL("../js/exercise-library.js", import.meta.url));

// Our seed exercise (name|equipment) -> free-exercise-db `name`.
// Matched by hand: same movement, same equipment where the database has it.
// Entries marked "approx." are the closest movement the database offers.
const MAP = {
  "bench press|barbell": "Barbell Bench Press - Medium Grip",
  "incline bench press|barbell": "Barbell Incline Bench Press - Medium Grip",
  "back squat|barbell": "Barbell Squat",
  "front squat|barbell": "Front Barbell Squat",
  "deadlift|barbell": "Barbell Deadlift",
  "romanian deadlift|barbell": "Romanian Deadlift",
  "overhead press|barbell": "Standing Military Press",
  "bent-over row|barbell": "Bent Over Barbell Row",
  "biceps curl|barbell": "Barbell Curl",
  "hip thrust|barbell": "Barbell Hip Thrust",

  "bench press|dumbbell": "Dumbbell Bench Press",
  "incline bench press|dumbbell": "Incline Dumbbell Press",
  "chest fly|dumbbell": "Dumbbell Flyes",
  "shoulder press|dumbbell": "Dumbbell Shoulder Press",
  "lateral raise|dumbbell": "Side Lateral Raise",
  "one-arm row|dumbbell": "One-Arm Dumbbell Row",
  "biceps curl|dumbbell": "Dumbbell Bicep Curl",
  "hammer curl|dumbbell": "Hammer Curls",
  "goblet squat|dumbbell": "Goblet Squat", // database shows it with a kettlebell
  "walking lunge|dumbbell": "Dumbbell Lunges",
  "romanian deadlift|dumbbell": "Stiff-Legged Dumbbell Deadlift", // approx.

  "leg press|machine": "Leg Press",
  "leg extension|machine": "Leg Extensions",
  "leg curl|machine": "Lying Leg Curls",
  "calf raise|machine": "Standing Calf Raises",
  "chest press|machine": "Leverage Chest Press",
  "pec deck|machine": "Butterfly",
  "shoulder press|machine": "Machine Shoulder (Military) Press",

  "bench press|smith": "Smith Machine Bench Press",
  "incline bench press|smith": "Smith Machine Incline Bench Press",
  "squat|smith": "Smith Machine Squat",

  "lat pulldown|cable": "Wide-Grip Lat Pulldown",
  "seated row|cable": "Seated Cable Rows",
  "triceps pushdown|cable": "Triceps Pushdown",
  "face pull|cable": "Face Pull",
  "cable fly|cable": "Cable Crossover",
  "cable crunch|cable": "Cable Crunch",

  "pull-up|bodyweight": "Pullups",
  "chin-up|bodyweight": "Chin-Up",
  "push-up|bodyweight": "Pushups",
  "dip|bodyweight": "Dips - Chest Version",
  "hanging leg raise|bodyweight": "Hanging Leg Raise",

  "kettlebell swing|kettlebell": "One-Arm Kettlebell Swings", // approx.: no two-hand swing in the database
};

// The database entry for "One-Arm Kettlebell Swings" has photos but no written steps.
// These short steps are our own, used only when the database has none.
const INSTRUCTION_FALLBACK = {
  "kettlebell swing|kettlebell": [
    "Stand with feet a little wider than hip width, kettlebell on the floor about a foot in front of you.",
    "Hinge at the hips with a flat back and grab the handle with both hands. Hike the bell back between your legs.",
    "Drive your hips forward hard and squeeze your glutes so the bell floats up to about chest height. Your arms just guide it.",
    "Let the bell fall back, hinge again as your forearms meet your thighs, and go straight into the next rep.",
  ],
};

// free-exercise-db muscle names -> our body-map regions.
const MUSCLE_MAP = {
  abdominals: "abs",
  abductors: "glutes",
  adductors: "adductors",
  biceps: "biceps",
  calves: "calves",
  chest: "chest",
  forearms: "forearms",
  glutes: "glutes",
  hamstrings: "hamstrings",
  lats: "lats",
  "lower back": "lower back",
  "middle back": "middle back",
  neck: "traps",
  quadriceps: "quads",
  shoulders: "shoulders",
  traps: "traps",
  triceps: "triceps",
};

function regions(list) {
  const out = [];
  for (const m of list || []) {
    const r = MUSCLE_MAP[m];
    if (r && MUSCLES.includes(r) && !out.includes(r)) out.push(r);
  }
  return out;
}

const res = await fetch(SOURCE_URL);
if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
const db = await res.json();
const byName = new Map(db.map((e) => [e.name, e]));
console.log(`free-exercise-db: ${db.length} exercises`);

const info = {};
const unmatched = [];
for (const seed of EXERCISE_SEED) {
  const key = exerciseKey(seed);
  const target = MAP[key];
  const entry = target && byName.get(target);
  if (!entry) {
    unmatched.push(`${key}${target ? ` (mapped to missing "${target}")` : ""}`);
    continue;
  }
  const primary = regions(entry.primaryMuscles);
  const secondary = regions(entry.secondaryMuscles).filter((m) => !primary.includes(m));
  const instructions = (entry.instructions || []).map((s) => s.trim()).filter(Boolean);
  info[key] = {
    source: entry.name,
    images: (entry.images || []).slice(0, 2),
    instructions: instructions.length ? instructions : INSTRUCTION_FALLBACK[key] || [],
    primary,
    secondary,
  };
  if (!instructions.length) console.log(`  note: "${entry.name}" has no instructions${INSTRUCTION_FALLBACK[key] ? " (using fallback)" : ""}`);
  if ((entry.images || []).length < 2) console.log(`  note: "${entry.name}" has ${entry.images.length} image(s)`);
}

const header = `// Generated by tools/build-exercise-info.mjs. Do not edit by hand; re-run the script.
//
// How-to photos and instructions from free-exercise-db by yuhonas
// (https://github.com/yuhonas/free-exercise-db), released into the public domain (Unlicense).
// Keyed by exerciseKey(): "name|equipment". Image paths are relative to IMAGE_BASE.

export const IMAGE_BASE = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/";

export const EXERCISE_INFO = `;

const libraryOnly = process.argv.includes("--library");
if (!libraryOnly) await writeFile(OUT, `${header}${JSON.stringify(info, null, 2)};\n`, "utf8");
if (!libraryOnly) console.log(`Wrote ${Object.keys(info).length} of ${EXERCISE_SEED.length} seed exercises to js/exercise-info.js`);
if (unmatched.length) console.log(`No match for:\n  ${unmatched.join("\n  ")}`);

// ---- js/exercise-library.js -----------------------------------------------------------------

// Stretches and foam rolling aren't logged as sets, and cardio has its own short list.
const SKIP_CATEGORIES = new Set(["stretching", "cardio"]);
const SKIP_EQUIPMENT = new Set(["foam roll"]);

const EQUIPMENT_MAP = {
  barbell: "barbell",
  "e-z curl bar": "barbell",
  dumbbell: "dumbbell",
  machine: "machine",
  cable: "cable",
  "body only": "bodyweight",
  kettlebells: "kettlebell",
  bands: "band",
};

/** Our equipment value. The database files Smith machines under "machine" and many bodyweight moves under "other". */
function equipmentOf(entry) {
  const name = entry.name.toLowerCase();
  if (/\bsmith\b/.test(name)) return "smith";
  if (/^bodyweight\b/.test(name)) return "bodyweight";
  const mapped = EQUIPMENT_MAP[entry.equipment];
  if (mapped) return mapped;
  if (/\btrap bar\b|\baxle\b/.test(name)) return "barbell";
  if (/\bband\b/.test(name)) return "band";
  if (/sled|ball/.test(name)) return "other";
  if (/\b(dips?|pull[- ]?ups?|chin([- ]ups?)?|chins|push-up|muscle up|inverted row|bodyweight|hyperextensions|jump|hops?|raise on parallel bars)\b/.test(name)) return "bodyweight";
  return "other";
}

const GROUP_OF = {
  chest: "chest",
  lats: "back",
  "middle back": "back",
  "lower back": "back",
  traps: "back",
  shoulders: "shoulders",
  biceps: "arms",
  triceps: "arms",
  forearms: "arms",
  abs: "core",
  obliques: "core",
  glutes: "legs",
  quads: "legs",
  hamstrings: "legs",
  adductors: "legs",
  calves: "legs",
};

// The database names one main muscle per exercise. These bring its big families in line with
// how the starter exercises are tagged: [name pattern, only if this muscle is listed, result].
const REFINE = [
  [/oblique|side bend|twist|russian|side (plank|bridge)|wood ?chop|heel touch|windmill/i, "abs", ["obliques", "abs"]],
  [/upright row/i, null, ["shoulders", "traps"]],
  [/rear[- ]delt|rear lateral|reverse fly|bent-over .*lateral/i, "shoulders", ["shoulders", "middle back"]],
  [/\brows?\b/i, "middle back", ["middle back", "lats"]],
  [/\brows?\b/i, "lats", ["lats", "middle back"]],
  [/squat|lunge|leg press|step-?ups?\b/i, "quads", ["quads", "glutes"]],
  [/deadlift|good morning|stiff/i, "hamstrings", ["hamstrings", "glutes"]],
  [/deadlift/i, "lower back", ["hamstrings", "glutes", "lower back"]],
  [/incline.*(press|bench)/i, "chest", ["chest", "shoulders"]],
  [/\bdips?\b/i, "chest", ["chest", "triceps"]],
  [/hammer|reverse .*curl/i, "biceps", ["biceps", "forearms"]],
];
function refine(name, muscles) {
  const hit = REFINE.find(([pattern, muscle]) => pattern.test(name) && (!muscle || muscles.includes(muscle)));
  return hit ? hit[2] : muscles;
}

const seedFor = new Map();
for (const seed of EXERCISE_SEED) if (MAP[exerciseKey(seed)]) seedFor.set(MAP[exerciseKey(seed)], seed);

const rows = [];
for (const entry of db) {
  if (SKIP_CATEGORIES.has(entry.category) || SKIP_EQUIPMENT.has(entry.equipment) || entry.name.length > 60) continue;
  // Entries behind a starter exercise use our own hand-checked equipment and muscles, and
  // carry that exercise's key so the app knows they are the same thing.
  const seed = seedFor.get(entry.name);
  const muscles = seed ? seed.primary : refine(entry.name, regions(entry.primaryMuscles));
  if (!muscles.length) continue;
  const row = [entry.name, seed ? seed.equipment : equipmentOf(entry), seed ? seed.muscle_group : GROUP_OF[muscles[0]], muscles.join(",")];
  if (seed) row.push(exerciseKey(seed));
  rows.push(row);
}
rows.sort((a, b) => a[0].localeCompare(b[0], "en"));

const libraryHeader = `// Generated by tools/build-exercise-info.mjs. Do not edit by hand; re-run the script.
//
// Names, equipment and main muscles from free-exercise-db by yuhonas
// (https://github.com/yuhonas/free-exercise-db), released into the public domain (Unlicense).
// Equipment and muscles are mapped to this app's own values (see js/exercises-seed.js).
// Row: name, equipment, muscle group, muscles, and the key of the starter exercise that is
// the same movement, if there is one.

const ROWS = [
`;
const libraryFooter = `];

export const EXERCISE_LIBRARY = ROWS.map(([name, equipment, muscle_group, muscles, seed]) => ({
  name,
  equipment,
  muscle_group,
  muscles: muscles.split(","),
  seed: seed || null,
}));
`;
const library = libraryHeader + rows.map((r) => `  ${JSON.stringify(r)},\n`).join("") + libraryFooter;
await writeFile(LIBRARY_OUT, library, "utf8");
console.log(`Wrote ${rows.length} exercises to js/exercise-library.js (${Math.round(library.length / 1024)} KB)`);
