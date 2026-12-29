// Pure cardio helpers: time, distance and pace. No DOM, no storage; safe to import from Node.

export const MAX_DURATION_SEC = 86400;
export const MAX_DISTANCE_MI = 999;

export function isCardio(ex) {
  return ex?.kind === "cardio";
}

const round2 = (n) => Math.round(n * 100) / 100;

/** 1800 -> "30:00", 3900 -> "1:05:00". */
export function fmtDuration(sec) {
  const t = Math.round(Number(sec) || 0);
  const hrs = Math.floor(t / 3600);
  const min = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, "0");
  return hrs ? `${hrs}:${String(min).padStart(2, "0")}:${ss}` : `${min}:${ss}`;
}

/**
 * Read a typed time as seconds. "30" and "30.5" are minutes, "28:30" is m:ss, "1:05:00" is
 * h:mm:ss. Phone number pads often have no colon, so four or more digits are read as if it
 * were there: "2830" is 28:30 and "10500" is 1:05:00.
 * Returns null for an empty field and NaN for anything unusable.
 */
export function parseDuration(text) {
  let raw = String(text ?? "").trim().replace(",", ".");
  if (!raw) return null;
  if (/^\d{4}$/.test(raw)) raw = `${raw.slice(0, 2)}:${raw.slice(2)}`;
  else if (/^\d{5,6}$/.test(raw)) raw = `${raw.slice(0, -4)}:${raw.slice(-4, -2)}:${raw.slice(-2)}`;
  let sec;
  if (/^\d+(\.\d+)?$/.test(raw)) sec = Math.round(Number(raw) * 60);
  else if (/^\d+:[0-5]\d$/.test(raw) || /^\d+:[0-5]?\d:[0-5]\d$/.test(raw)) {
    sec = raw.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
  } else return NaN;
  return sec <= MAX_DURATION_SEC ? sec : NaN;
}

/** Miles from a typed value: null when empty, NaN when unusable. */
export function parseDistance(text) {
  const raw = String(text ?? "").trim().replace(",", ".");
  if (!raw) return null;
  const v = /^(\d+\.?\d*|\.\d+)$/.test(raw) ? round2(Number(raw)) : NaN;
  return v <= MAX_DISTANCE_MI ? v : NaN;
}

export function fmtDistance(mi) {
  return String(round2(Number(mi) || 0));
}

/** Seconds per mile, or null unless both time and distance are known. */
export function paceSec(e) {
  const t = Number(e?.duration_sec) || 0;
  const d = Number(e?.distance_mi) || 0;
  return t > 0 && d > 0 ? t / d : null;
}

/** "9:41/mi", or "" without both numbers. */
export function fmtPace(e) {
  const p = paceSec(e);
  return p == null ? "" : `${fmtDuration(p)}/mi`;
}

/** "30:00 · 3.1 mi · 9:41/mi", leaving out what isn't known. */
export function fmtCardio(e) {
  if (!e) return "";
  const parts = [];
  if (Number(e.duration_sec) > 0) parts.push(fmtDuration(e.duration_sec));
  if (Number(e.distance_mi) > 0) parts.push(`${fmtDistance(e.distance_mi)} mi`);
  const pace = fmtPace(e);
  if (pace) parts.push(pace);
  return parts.join(" · ") || "–";
}

/** Total time and distance of several entries. */
export function cardioTotal(sets) {
  const sum = (list, k) => list.reduce((n, s) => n + (Number(s[k]) || 0), 0);
  const all = sets || [];
  return { duration_sec: sum(all, "duration_sec"), distance_mi: round2(sum(all, "distance_mi")) };
}

/** One line for several entries: "42:00 · 4.2 mi · 10:00/mi". Pace only if every entry has a distance. */
export function fmtCardioTotal(sets) {
  const total = cardioTotal(sets);
  if ((sets || []).every((s) => paceSec(s) != null)) return fmtCardio(total);
  return [fmtCardio({ duration_sec: total.duration_sec }), total.distance_mi ? `${fmtDistance(total.distance_mi)} mi` : ""]
    .filter(Boolean)
    .join(" · ");
}

/** Per-session totals for the Progress charts, oldest first. */
export function cardioSeries(sessions) {
  return (sessions || [])
    .map((s) => ({ date: s.date, ...cardioTotal(s.sets), sets: s.sets }))
    .filter((r) => r.duration_sec > 0 || r.distance_mi > 0);
}

/** Stats for the Progress view. Distance and time are session totals; pace is the best single entry. */
export function cardioSummary(sessions) {
  const rows = cardioSeries(sessions);
  const paces = rows.flatMap((r) => r.sets.map(paceSec)).filter((p) => p != null);
  return {
    longestDistance: Math.max(0, ...rows.map((r) => r.distance_mi)),
    longestTime: Math.max(0, ...rows.map((r) => r.duration_sec)),
    bestPace: paces.length ? Math.min(...paces) : null,
    sessions: rows.length,
    lastDate: rows.length ? rows.at(-1).date : null,
  };
}
