// History view: the current user's workouts as a month calendar with a card for the
// selected day, or as a plain newest-first list. Both can be filtered by day tag.
// "Repeat today" copies a workout, "Edit" opens the day in the log, "Delete" removes the
// workout (sets cascade). Days with only tags or notes show up too.

import { segmented, workoutDetails } from "../parts.js";
import { computePRKeys, groupByExercise } from "../stats.js";
import { WORKOUT_TAGS, workoutHasContent } from "../store.js";
import { fmtDate, h, icon, parseISODate, partnerBadge, prBadge, relativeDay, tagClass, tagList, tagToggle, todayISO, toISODate, workoutSummary } from "../ui.js";

// All of this is kept while the app is open, so a background refetch changes nothing.
const openIds = new Set(); // expanded list cards
const activeTags = new Set(); // tag filter (any of these)
let mode = "calendar"; // or "list"
let month = null; // "YYYY-MM"
let selected = null; // "YYYY-MM-DD", or null
let shownFor = null; // user the state above belongs to

export async function render(root, ctx) {
  const { store, state } = ctx;
  const workouts = await store.getWorkouts({ userId: state.me.id });
  if (!ctx.alive()) return;
  if (shownFor !== state.me.id) {
    shownFor = state.me.id;
    month = selected = null;
    activeTags.clear();
  }
  const prKeys = computePRKeys(workouts);
  const all = workouts.filter(workoutHasContent);

  if (!all.length) {
    root.replaceChildren(h("h2", { class: "page-title", text: "History" }), h("p", { class: "empty", text: "No workouts yet. Start one from the Today tab." }));
    return;
  }

  // Filter chips for the tags this person actually uses.
  const used = WORKOUT_TAGS.filter((t) => all.some((w) => w.tags.includes(t)));
  for (const t of [...activeTags]) if (!used.includes(t)) activeTags.delete(t);
  const visible = activeTags.size ? all.filter((w) => w.tags.some((t) => activeTags.has(t))) : all;
  const refilter = (change) => {
    change();
    selected = null; // pick the newest matching day again
    ctx.rerender();
  };
  const filterBar = used.length
    ? h(
        "div",
        { class: "tag-row filter-bar", role: "group", "aria-label": "Filter by tag" },
        h("button", {
          type: "button",
          class: `chip${activeTags.size ? "" : " on"}`,
          "aria-pressed": String(!activeTags.size),
          text: "All",
          onclick: () => refilter(() => activeTags.clear()),
        }),
        used.map((t) => tagToggle(t, activeTags.has(t), () => refilter(() => (activeTags.has(t) ? activeTags.delete(t) : activeTags.add(t))))),
      )
    : null;

  root.replaceChildren(
    h(
      "div",
      { class: "history-head" },
      h("h2", { class: "page-title", text: "History" }),
      segmented(
        "Show as",
        [
          { value: "calendar", label: "Calendar" },
          { value: "list", label: "List" },
        ],
        mode,
        (next) => {
          mode = next;
          ctx.rerender();
        },
      ),
    ),
    filterBar || "",
    ...(mode === "list" ? listCards(visible, prKeys, ctx) : calendar(visible, all, prKeys, ctx)),
  );
}

// ---- calendar ---------------------------------------------------------------------------

function shiftMonth(ym, by) {
  const d = parseISODate(`${ym}-01`);
  d.setMonth(d.getMonth() + by);
  return toISODate(d).slice(0, 7);
}

function calendar(visible, all, prKeys, ctx) {
  const today = todayISO();
  if (!month) month = today.slice(0, 7);
  const byDate = new Map(visible.map((w) => [w.date, w]));
  // Default selection: the newest matching workout of this month.
  if (!selected || selected.slice(0, 7) !== month) selected = visible.find((w) => w.date.slice(0, 7) === month)?.date || null;

  const first = parseISODate(`${month}-01`);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7)); // back to Monday
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((((first.getDay() + 6) % 7) + daysInMonth) / 7) * 7;
  const monthName = first.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const step = (by) => {
    month = shiftMonth(month, by);
    selected = null;
    ctx.rerender();
  };

  const days = Array.from({ length: cells }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const iso = toISODate(d);
    if (iso.slice(0, 7) !== month) return h("span", { class: "cal-day is-outside", "aria-hidden": "true" }, h("span", { text: String(d.getDate()) }));
    const w = byDate.get(iso);
    const about = w ? [w.tags.join(" and ") || "workout", w.partner && `with ${w.partner.name}`].filter(Boolean).join(", ") : "no workout";
    return h(
      "button",
      {
        type: "button",
        class: `cal-day${iso === today ? " is-today" : ""}${iso === selected ? " is-selected" : ""}`,
        "aria-label": `${d.toLocaleDateString("en-US", { month: "long", day: "numeric" })}, ${about}${iso === today ? ", today" : ""}`,
        "aria-pressed": String(iso === selected),
        onclick: () => {
          selected = iso;
          ctx.rerender();
        },
      },
      h("span", { text: String(d.getDate()) }),
      h(
        "span",
        { class: "cal-marks", "aria-hidden": "true" },
        w ? (w.tags.length ? w.tags.slice(0, 3) : ["other"]).map((t) => h("span", { class: `cal-mark ${tagClass(t)}` })) : null,
      ),
    );
  });

  const count = visible.filter((w) => w.date.slice(0, 7) === month).length;
  return [
    h(
      "section",
      { class: "card cal-card", "aria-label": monthName },
      h(
        "div",
        { class: "cal-head" },
        h("button", { type: "button", class: "icon-btn", "aria-label": "Previous month", onclick: () => step(-1) }, icon("back")),
        h("p", { class: "cal-month", "aria-live": "polite" }, monthName, h("span", { class: "muted small", text: ` · ${count} workout${count === 1 ? "" : "s"}` })),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Next month", onclick: () => step(1) }, icon("next")),
      ),
      h("div", { class: "cal-grid cal-dow", "aria-hidden": "true" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((t) => h("span", { text: t }))),
      h("div", { class: "cal-grid" }, days),
    ),
    dayCard(byDate, all, prKeys, ctx),
  ];
}

function dayCard(byDate, all, prKeys, ctx) {
  if (!selected) {
    const what = activeTags.size ? `No days tagged ${[...activeTags].join(" or ")} this month.` : "No workouts this month.";
    return h("p", { class: "empty", text: what });
  }
  const w = byDate.get(selected);
  if (!w) {
    const hidden = all.some((x) => x.date === selected);
    return h(
      "section",
      { class: "card day-card" },
      h("h3", { class: "day-title", text: fmtDate(selected, { weekday: true }) }),
      h("p", { class: "muted small", text: hidden ? "This day has a workout, but the tag filter hides it." : "Nothing logged on this day." }),
      h("button", { type: "button", class: "btn", text: hidden ? "Open this day" : "Log this day", onclick: () => ctx.go("workout", { date: selected }) }),
    );
  }
  return h(
    "section",
    { class: "card day-card", "aria-label": fmtDate(w.date, { weekday: true }) },
    h("div", { class: "row wrap gap-sm" }, h("h3", { class: "day-title", text: fmtDate(w.date, { weekday: true }) }), tagList(w.tags), partnerBadge(w.partner)),
    h("p", { class: "small stats-line", text: workoutSummary(w) || "No exercises logged" }),
    workoutDetails(w, prKeys, ctx),
  );
}

// ---- list -------------------------------------------------------------------------------

function listCards(visible, prKeys, ctx) {
  if (!visible.length) return [h("p", { class: "empty", text: `No days tagged ${[...activeTags].join(" or ")}.` })];
  return visible.map((w) => {
    const prCount = groupByExercise(w.sets).filter((g) => prKeys.has(`${w.id}|${g.exercise_id}`)).length;
    const summary = h(
      "summary",
      { class: "hist-summary" },
      h(
        "div",
        { class: "hist-main" },
        h("strong", { text: relativeDay(w.date) }),
        h("span", { class: "muted small stats-line", text: workoutSummary(w) || "No exercises logged" }),
        w.tags.length || w.partner ? h("div", { class: "tags-inline" }, tagList(w.tags), partnerBadge(w.partner)) : null,
      ),
      prCount ? h("span", { class: "row gap-sm" }, prBadge(), prCount > 1 ? h("span", { class: "small muted", text: `×${prCount}` }) : null) : null,
    );
    const card = h("details", { class: "card hist-card", open: openIds.has(w.id) }, summary, workoutDetails(w, prKeys, ctx));
    card.addEventListener("toggle", () => (card.open ? openIds.add(w.id) : openIds.delete(w.id)));
    return card;
  });
}
