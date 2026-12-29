// Pieces shared by several views: screen header, segmented control, avatars,
// the "training now" card, workout rows, and the inside of a workout card.

import { bodyMap, combineMuscles } from "./bodymap.js";
import { isCardio } from "./cardio.js";
import { musclesFor } from "./exercises-seed.js";
import { groupByExercise, topSet, trainingNow } from "./stats.js";
import { syncChip } from "./sync.js";
import {
  cap,
  confirmDialog,
  exerciseLabel,
  fmtDate,
  fmtSet,
  h,
  icon,
  partnerBadge,
  plural,
  prBadge,
  relativeDay,
  showError,
  tagList,
  todayISO,
} from "./ui.js";

/** Header of a full screen: back button, title, a line below it, and an optional action. */
export function screenHeader({ title, sub = null, backLabel, onBack, action = null }) {
  return h(
    "header",
    { class: "screen-head" },
    h("button", { type: "button", class: "icon-btn", "aria-label": backLabel, title: backLabel, onclick: onBack }, icon("back")),
    h("div", { class: "screen-title" }, h("h2", { text: title }), sub && h("p", { class: "screen-sub" }, sub)),
    syncChip({ compact: true }),
    action,
  );
}

/** A row of mutually exclusive buttons. options: [{ value, label }]. */
export function segmented(label, options, value, onpick) {
  return h(
    "div",
    { class: "segmented", role: "group", "aria-label": label },
    options.map((o) =>
      h("button", {
        type: "button",
        "aria-pressed": String(o.value === value),
        text: o.label,
        onclick: () => o.value !== value && onpick(o.value),
      }),
    ),
  );
}

const AVATAR_HUES = ["orange", "violet", "teal", "blue", "pink", "green", "indigo", "red"];

/** Round initial; the color follows from the user id, so a person keeps theirs. */
export function avatar(user) {
  let n = 0;
  for (const c of String(user?.id || user?.name || "")) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return h("span", {
    class: "avatar",
    "aria-hidden": "true",
    style: { color: `var(--c-${AVATAR_HUES[n % AVATAR_HUES.length]})` },
    text: (user?.name || "?").trim()[0].toUpperCase(),
  });
}

/** "leg day", "full body day", or "workout" for an untagged one. */
export function dayName(tags) {
  if (!tags?.length) return "workout";
  return `${tags[0] === "legs" ? "leg" : tags[0]} day`;
}

/** "Bench Press, Cable Fly +3" */
export function exercisePreview(w, max = 2) {
  const names = groupByExercise(w.sets).map((g) => g.exercise?.name || "Unknown exercise");
  return names.slice(0, max).join(", ") + (names.length > max ? ` +${names.length - max}` : "");
}

/** Friends whose workout is happening right now, most recently started first. */
export function friendsTraining(workouts, meId) {
  return workouts
    .filter((w) => w.user_id !== meId && w.user)
    .map((w) => ({ workout: w, live: trainingNow(w, todayISO()) }))
    .filter((x) => x.live)
    .sort((a, b) => b.live.startedAt - a.live.startedAt);
}

export function trainingCard({ workout, live }, onCopy) {
  const name = workout.user.name;
  return h(
    "section",
    { class: "card live-card", "aria-label": `${name} is training now` },
    h(
      "div",
      { class: "live-top" },
      avatar(workout.user),
      h(
        "div",
        { class: "grow" },
        h("p", { class: "live-name", text: `${name} is training now` }),
        h("p", {
          class: "small live-sub",
          text: [workout.tags.map(cap).join(", "), `${live.minutes} min in`, plural(groupByExercise(workout.sets).length, "exercise")]
            .filter(Boolean)
            .join(" · "),
        }),
        h("p", { class: "small live-sub", text: exercisePreview(workout) }),
      ),
      h("span", { class: "live-dot", text: "Live" }),
    ),
    h("button", { type: "button", class: "btn", text: `Copy ${name}'s workout`, onclick: () => onCopy(workout) }),
  );
}

/** A full-width row that opens something: icon or avatar, title, line below, chevron. */
export function navRow({ lead, title, sub, extra = null, onclick }) {
  return h(
    "button",
    { type: "button", class: "nav-row", onclick },
    lead,
    h("span", { class: "nav-text" }, h("span", { class: "nav-title" }, title, extra), h("span", { class: "nav-sub", text: sub })),
    icon("next"),
  );
}

/**
 * The inside of a workout card in History: muscle map, exercises, notes and the
 * Repeat today / Edit / Delete buttons.
 */
export function workoutDetails(w, prKeys, ctx) {
  const groups = groupByExercise(w.sets);

  // Everything this day hit, on one map.
  let dayMap = null;
  const hit = combineMuscles(groups.map((g) => musclesFor(g.exercise)));
  if (hit.primary.length || hit.secondary.length) {
    dayMap = h(
      "div",
      { class: "day-muscles" },
      bodyMap({ ...hit, size: "md", captions: true }),
      h(
        "div",
        { class: "muscle-legend muscle-list" },
        h("p", { class: "field-label" }, h("span", { class: "legend-key primary" }), "Worked"),
        h("p", { class: "small", text: hit.primary.join(", ") || "–" }),
        hit.secondary.length ? h("p", { class: "field-label" }, h("span", { class: "legend-key secondary" }), "Also") : null,
        hit.secondary.length ? h("p", { class: "small muted", text: hit.secondary.join(", ") }) : null,
      ),
    );
  }

  const setsLine = (g) => {
    if (isCardio(g.exercise)) {
      return g.sets.map((s) => h("p", { class: "small sets-line" }, fmtSet(s), s.notes ? h("span", { class: "muted" }, `  ·  ${s.notes}`) : null));
    }
    const top = topSet(g.sets);
    return h("p", { class: "small sets-line" }, g.sets.map(fmtSet).join(", "), top ? h("span", { class: "muted" }, `  ·  top ${fmtSet(top)}`) : null);
  };

  const canRepeat = w.sets.length && w.date !== todayISO();
  return h(
    "div",
    { class: "hist-body" },
    dayMap,
    groups.map((g) =>
      h(
        "div",
        { class: "hist-ex" },
        h("div", { class: "row gap-sm wrap" }, exerciseLabel(g.exercise), prKeys.has(`${w.id}|${g.exercise_id}`) ? prBadge() : null),
        setsLine(g),
      ),
    ),
    (w.notes || "").trim() ? h("p", { class: "notes small", text: w.notes }) : null,
    h(
      "div",
      { class: "hist-actions" },
      canRepeat
        ? h("button", { type: "button", class: "btn primary", text: "Repeat today", onclick: () => ctx.go("review", { workout: w }) })
        : null,
      h("button", { type: "button", class: "btn", text: "Edit", onclick: () => ctx.go("workout", { date: w.date }) }),
      h("button", {
        type: "button",
        class: "btn danger",
        text: "Delete",
        onclick: async () => {
          const what = w.sets.length ? ` and all ${w.sets.length} set(s)` : "";
          const ok = await confirmDialog(`Delete the workout from ${fmtDate(w.date, { weekday: true })}${what}?`);
          if (!ok) return;
          try {
            await ctx.store.deleteWorkout(w.id);
          } catch (err) {
            showError(err);
          }
          ctx.rerender();
        },
      }),
    ),
  );
}

/** A workout as a tappable row (copy screen). */
export function workoutRow(w, { showName = true, onclick }) {
  const day = relativeDay(w.date);
  return navRow({
    lead: showName ? avatar(w.user) : null,
    title: showName ? `${w.user?.name || "Someone"} · ${day}` : day,
    extra: [tagList(w.tags), partnerBadge(w.partner)],
    sub: `${plural(groupByExercise(w.sets).length, "exercise")}: ${exercisePreview(w)}`,
    onclick,
  });
}
