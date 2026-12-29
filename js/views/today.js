// Today view: the last 7 days, today's workout if there is one, a friend who is training
// right now, ways to start a workout, and the last lifting session in numbers.

import { isCardio } from "../cardio.js";
import { dayName, exercisePreview, friendsTraining, navRow, trainingCard } from "../parts.js";
import { loadPlan, plannedCount } from "../plan.js";
import { manageRoutine, routineAsWorkout, startRoutine } from "../routines.js";
import { groupByExercise, lifts, volume } from "../stats.js";
import { WORKOUT_TAGS, workoutHasContent } from "../store.js";
import { nameList } from "../together.js";
import { hideInvite, inviteCard, namesOf, NO_LINK, openTogetherSheet, readLink, setPartners } from "../together-ui.js";
import { fmtDate, fmtInt, h, icon, parseISODate, partnerBadge, plural, showError, tagClass, tagList, todayISO, toISODate, workoutSummary } from "../ui.js";

const RECENT_LIMIT = 30; // enough to hold everyone's workouts from today

export async function render(root, ctx) {
  const { store, state } = ctx;
  const today = todayISO();
  const [mine, recent, routines, link] = await Promise.all([
    store.getWorkouts({ userId: state.me.id }),
    store.getRecentActivity(RECENT_LIMIT),
    store.getRoutines({ userId: state.me.id }),
    readLink(ctx, today).catch(() => NO_LINK),
  ]);
  if (!ctx.alive()) return;

  const workouts = mine.filter(workoutHasContent);
  const byDate = new Map(workouts.map((w) => [w.date, w]));
  const current = byDate.get(today) || null;
  const plan = loadPlan(state.me.id, today);

  root.replaceChildren(
    h(
      "div",
      { class: "today-head" },
      h("p", { class: "eyebrow", text: new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) }),
      h("h2", { class: "page-title", text: "Today" }),
    ),
    weekStrip(byDate, ctx),
    ...link.invites.map((id) =>
      inviteCard(ctx, id, {
        onJoin: async () => {
          await setPartners(ctx, today, [...link.partners, id]);
          ctx.go("workout", { date: today });
        },
        onHide: async () => {
          hideInvite(ctx, today, id);
          ctx.rerender();
        },
      }),
    ),
    ...friendsTraining(recent, state.me.id).map((x) => trainingCard(x, (w) => ctx.go("review", { workout: w }))),
    ...(current || plan ? [continueCard(current, plan, ctx)] : []),
    startSection(workouts, Boolean(current || plan), routines, ctx, link),
    lastLift(workouts.find((w) => w.date !== today && lifts(w.sets).length)) || "",
  );
}

function weekStrip(byDate, ctx) {
  const today = todayISO();
  const days = [];
  for (let back = 6; back >= 0; back--) {
    const d = parseISODate(today);
    d.setDate(d.getDate() - back);
    days.push(toISODate(d));
  }
  const done = days.map((d) => byDate.get(d)).filter(Boolean);
  const partners = [...new Set(done.map((w) => w.partner?.name).filter(Boolean))];
  const shared = partners.map((name) => ` · ${done.filter((w) => w.partner?.name === name).length} with ${name}`).join("");

  return h(
    "section",
    { class: "card week-card", "aria-label": "Last 7 days" },
    h(
      "div",
      { class: "week" },
      days.map((date) => {
        const w = byDate.get(date);
        const isToday = date === today;
        const d = parseISODate(date);
        return h(
          "button",
          {
            type: "button",
            class: `week-day${isToday ? " is-today" : ""}${w ? "" : " is-rest"}`,
            "aria-label": `${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}: ${dayDescription(w)}. Open in the log`,
            onclick: () => ctx.go("workout", { date }),
          },
          h("span", { class: "week-dow", text: d.toLocaleDateString("en-US", { weekday: "short" }) }),
          h("span", { class: "week-num", text: String(d.getDate()) }),
          dayMarks(w, isToday),
        );
      }),
    ),
    h(
      "div",
      { class: "week-foot" },
      h("span", { class: "small" }, h("strong", { text: plural(done.length, "session") }), `${shared ? " in 7 days" : " in the last 7 days"}${shared}`),
      h("button", { type: "button", class: "link-btn small", text: "Full history", onclick: () => ctx.go("history") }),
    ),
  );
}

/** Up to two tags, then "+1". Untagged workouts say what they were. */
function dayMarks(w, isToday) {
  if (!w) return h("span", { class: "week-tag", text: isToday ? "Today" : "Rest" });
  if (!w.tags.length) return h("span", { class: "week-tag", text: untaggedLabel(w) });
  const shown = w.tags.slice(0, w.tags.length > 2 ? 1 : 2);
  const rest = w.tags.length - shown.length;
  return [
    ...shown.map((t) => h("span", { class: `week-tag has-tag ${tagClass(t)}`, text: t === "full body" ? "full" : t })),
    rest ? h("span", { class: "week-tag", text: `+${rest}` }) : null,
  ];
}

function untaggedLabel(w) {
  if (!w.sets.length) return "Note";
  return w.sets.every((s) => isCardio(s.exercise)) ? "Cardio" : "Lift";
}

function dayDescription(w) {
  if (!w) return "no workout";
  return [w.tags.join(", ") || untaggedLabel(w).toLowerCase(), w.partner && `with ${w.partner.name}`].filter(Boolean).join(", ");
}

function continueCard(w, plan, ctx) {
  const planned = plannedCount(plan);
  const text = [w ? workoutSummary(w) || (w.tags.length ? "" : "Note saved") : "", planned ? `${plural(planned, "set")} planned` : ""].filter(Boolean).join(" · ");
  const partner = w ? w.partner : plan.partner;
  return h(
    "button",
    { type: "button", class: "card continue-card", onclick: () => ctx.go("workout", { date: todayISO() }) },
    h(
      "span",
      { class: "nav-text" },
      h("span", { class: "nav-title" }, w?.sets.length ? "Continue today's workout" : "Open today's workout"),
      text ? h("span", { class: "nav-sub", text }) : null,
      h("span", { class: "tags-inline" }, tagList(w ? w.tags : plan.tags), partnerBadge(partner)),
    ),
    icon("next"),
  );
}

/** My routines: tap to start one, "…" to rename, update or delete it. */
function routineGroup(routines, workouts, ctx) {
  if (!routines.length) {
    return workouts.length ? h("p", { class: "muted small summary", text: "Tip: open a workout and tap “Save as routine” to start it from here with one tap." }) : null;
  }
  return [
    h("h3", { class: "section-title", text: "Routines" }),
    h(
      "div",
      { class: "card nav-list" },
      routines.map((r) => {
        const asWorkout = routineAsWorkout(r, ctx.state.exercises);
        const count = groupByExercise(asWorkout.sets).length;
        const start = async (e) => {
          const row = e.currentTarget;
          row.disabled = true; // one tap, one start
          try {
            await startRoutine(ctx, r);
          } catch (err) {
            showError(err);
          } finally {
            row.disabled = false;
          }
        };
        return h(
          "div",
          { class: "nav-split" },
          navRow({
            lead: h("span", { class: `nav-icon${r.tags[0] ? ` ${tagClass(r.tags[0])}` : ""}` }, icon("list")),
            title: r.name,
            sub: count ? `${plural(count, "exercise")}: ${exercisePreview(asWorkout)}` : "Its exercises no longer exist",
            onclick: start,
          }),
          h("button", { type: "button", class: "icon-btn", "aria-label": `Change routine ${r.name}`, title: "Rename, update or delete", onclick: () => manageRoutine(ctx, r) }, icon("more")),
        );
      }),
    ),
  ];
}

function startSection(workouts, started, routines, ctx, link) {
  const together = async () => {
    const ids = await openTogetherSheet(ctx, todayISO(), link);
    if (!ids) return;
    if (ids.length) ctx.go("workout", { date: todayISO() });
    else ctx.rerender();
  };
  const lastTagged = workouts.find((w) => w.date !== todayISO() && w.sets.length && w.tags.length);
  const lead = (name, tag) => h("span", { class: `nav-icon${tag ? ` ${tagClass(tag)}` : ""}` }, icon(name));
  return h(
    "section",
    {},
    h("h3", { class: "section-title", text: started ? "Add to today" : "Start a workout" }),
    h(
      "div",
      { class: "card nav-list" },
      lastTagged
        ? navRow({
            lead: lead("repeat", WORKOUT_TAGS.find((t) => lastTagged.tags.includes(t))),
            title: `Repeat last ${dayName(lastTagged.tags)}`,
            sub: `${fmtDate(lastTagged.date, { weekday: true })} · ${exercisePreview(lastTagged)}`,
            onclick: () => ctx.go("review", { workout: lastTagged }),
          })
        : null,
      navRow({ lead: lead("copy"), title: "Copy a workout", sub: "From a friend or your own history", onclick: () => ctx.go("copy") }),
      navRow({
        lead: lead("people"),
        title: link.partners.length ? `Training with ${nameList(namesOf(ctx, link.partners))}` : "Train together",
        sub: link.partners.length ? "Tap to change who, or to stop" : "Exercises you each add show up for both",
        onclick: together,
      }),
      started
        ? null
        : navRow({ lead: lead("plus"), title: "Start empty", sub: "Add exercises as you go", onclick: () => ctx.go("workout", { date: todayISO() }) }),
    ),
    routineGroup(routines, workouts, ctx),
  );
}

function lastLift(w) {
  if (!w) return null;
  const sets = lifts(w.sets);
  const stat = (value, label) => h("div", {}, h("span", { class: "stat-value", text: value }), h("span", { class: "stat-sub muted", text: label }));
  return h(
    "section",
    { class: "card", "aria-label": "Last lifting session" },
    h("div", { class: "row between gap-sm" }, h("span", { class: "eyebrow", text: `Last lift · ${fmtDate(w.date, { weekday: true })}` }), tagList(w.tags)),
    h(
      "div",
      { class: "last-lift" },
      stat(String(groupByExercise(sets).length), "exercises"),
      stat(String(sets.length), "sets"),
      stat(fmtInt(volume(sets)), "lb volume"),
    ),
  );
}
