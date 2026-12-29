// Backups: turns store.exportAll() into a JSON file or a spreadsheet (CSV).
// Everything except downloadFile() is pure and safe to import from Node.

import { fmtDistance, isCardio } from "./cardio.js";

export const BACKUP_VERSION = 1;

/** Every table plus a version and a timestamp. */
export function buildBackup(data, now = new Date()) {
  const { users, exercises, workouts, sets, routines, exercise_settings } = data;
  return { app: "workout-log", version: BACKUP_VERSION, exported_at: now.toISOString(), users, exercises, workouts, sets, routines, exercise_settings };
}

/**
 * One CSV field. Text that a spreadsheet would run as a formula gets a leading apostrophe,
 * and anything with a comma, quote or line break is quoted.
 */
export function csvField(value) {
  if (value == null) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = ["Date", "Person", "Exercise", "Equipment", "Kind", "Set", "Weight (lb)", "Reps", "Time", "Distance (mi)", "Notes", "Tags", "Partner", "Workout notes"];

/** Always h:mm:ss, because spreadsheets read "28:30" as 28 hours and 30 minutes. */
function clock(sec) {
  const t = Math.round(Number(sec) || 0);
  const two = (n) => String(n).padStart(2, "0");
  return `${Math.floor(t / 3600)}:${two(Math.floor((t % 3600) / 60))}:${two(t % 60)}`;
}

/** One row per logged set, oldest day first. Sets are numbered per exercise, like in the app. */
export function buildCSV({ users, exercises, workouts, sets }) {
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const exerciseById = new Map(exercises.map((e) => [e.id, e]));
  const setsOf = new Map();
  for (const s of sets) {
    if (!setsOf.has(s.workout_id)) setsOf.set(s.workout_id, []);
    setsOf.get(s.workout_id).push(s);
  }
  const name = (id) => userName.get(id) || "";
  const days = [...workouts].sort((a, b) => String(a.date).localeCompare(String(b.date)) || name(a.user_id).localeCompare(name(b.user_id)));

  const rows = [CSV_COLUMNS];
  for (const w of days) {
    const counts = new Map();
    const mine = (setsOf.get(w.id) || []).sort((a, b) => a.set_order - b.set_order || String(a.created_at).localeCompare(String(b.created_at)));
    for (const s of mine) {
      const ex = exerciseById.get(s.exercise_id);
      const cardio = isCardio(ex);
      const n = (counts.get(s.exercise_id) || 0) + 1;
      counts.set(s.exercise_id, n);
      rows.push([
        w.date,
        name(w.user_id),
        ex?.name || "Unknown exercise",
        ex?.equipment || "",
        ex?.kind || "strength",
        n,
        cardio ? "" : Number(s.weight_lb) || 0,
        cardio ? "" : Number(s.reps) || 0,
        s.duration_sec == null ? "" : clock(s.duration_sec),
        s.distance_mi == null ? "" : Number(fmtDistance(s.distance_mi)),
        s.notes || "",
        (w.tags || []).join(", "),
        name(w.partner_id),
        w.notes || "",
      ]);
    }
  }
  return `${rows.map((r) => r.map(csvField).join(",")).join("\r\n")}\r\n`;
}

export function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // phones may still be reading it
}
