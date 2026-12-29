// Active workout: one day's log for the current user, opened from Today, History or a copy.
//
// Rows come from two places. Logged sets are in the store (check shown as done). Planned
// sets are only in this device's plan (js/plan.js); tapping the check logs one with whatever
// its inputs say. The workout row itself is created lazily by the first set, a note, or a
// day tag, and removed again once it has no sets, no note and no tags.

import { bodyMap } from "../bodymap.js";
import {
  fmtCardio,
  fmtDistance,
  fmtDuration,
  fmtPace,
  isCardio,
  parseDistance,
  parseDuration,
} from "../cardio.js";
import { openExerciseDetail } from "../detail.js";
import { musclesFor } from "../exercises-seed.js";
import { forgetMachineNotes, loadMachineNotes, machineNote } from "../machine-notes.js";
import { dayName, screenHeader } from "../parts.js";
import { pickExercise } from "../picker.js";
import {
  addPlanned,
  loadPlan,
  patchPlannedSet,
  plannedCount,
  plannedSet,
  removePlannedExercise,
  removePlannedSet,
  updatePlan,
} from "../plan.js";
import { saveAsRoutine } from "../routines.js";
import { cleanTags, WORKOUT_TAGS, workoutHasContent } from "../store.js";
import { nameList, partnerSignature } from "../together.js";
import { hideInvite, inviteCard, namesOf, NO_LINK, openTogetherSheet, publishMine, readLink, setPartners, setsByExercise, syncTogether } from "../together-ui.js";
import { groupByExercise, isPR, overLastTime, suggestNext, trainingNow } from "../stats.js";
import {
  confirmDialog,
  exerciseLabel,
  equipBadge,
  fmtDate,
  fmtSet,
  fmtWeight,
  groupResult,
  h,
  icon,
  plural,
  prBadge,
  showError,
  tagToggle,
  todayISO,
  toast,
  workoutSummary,
} from "../ui.js";

// Per-exercise earlier sessions, cached between in-view refreshes.
const priorCache = new Map();
// Per day (user|date), for as long as the app is open:
const orders = new Map(); // exercise ids in the order shown, so cards don't jump around
const expanded = new Map(); // `${day}|${exerciseId}` -> true/false when opened or closed by hand
const autoCreated = new Map(); // workouts created by logging a set: what to undo if it's un-checked
let tagsOpen = false;
let drawSeq = 0;
let seenVersion; // state.exercisesVersion the cached sessions belong to
let ticker = null;
// Training together: when the partners' side was last looked at, and what it looked like.
const PARTNER_POLL_MS = 20 * 1000;
let partnerPoll = { at: 0, busy: false };

// All writes go through one queue so edits, checks and deletes apply in order.
let chain = Promise.resolve();
function enqueue(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

export async function render(root, ctx) {
  priorCache.clear(); // opened or refocused: fetch fresh
  forgetMachineNotes();
  tagsOpen = false;
  await draw(root, ctx);
}

function loadPrior(store, userId, exerciseId, date) {
  const key = `${userId}|${exerciseId}|${date}`;
  if (!priorCache.has(key)) {
    const p = store.getExerciseHistory(userId, exerciseId).then((all) => all.filter((s) => s.date < date));
    priorCache.set(key, p);
    p.catch(() => priorCache.delete(key));
  }
  return priorCache.get(key);
}

// ---- fields: how each number is typed, checked and shown ----------------------------------

const number = (max, places) => (raw) => {
  const text = raw.trim().replace(",", ".");
  if (!text) return null;
  const v = /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
  const ok = v <= max && (places || Number.isInteger(v));
  return ok ? Math.round(v * 100) / 100 : NaN;
};

const FIELDS = {
  weight_lb: { label: "weight in pounds", mode: "decimal", parse: number(5000, 2), show: fmtWeight, bad: "Weight must be 0 to 5000 lb." },
  reps: { label: "reps", mode: "numeric", parse: number(1000, 0), show: String, bad: "Reps must be a whole number up to 1000." },
  duration_sec: {
    label: "time, in minutes or minutes:seconds",
    mode: "decimal",
    parse: parseDuration,
    show: fmtDuration,
    bad: "Enter minutes (30) or minutes and seconds (28:30).",
  },
  distance_mi: { label: "distance in miles", mode: "decimal", parse: parseDistance, show: fmtDistance, bad: "Distance must be 0 to 999 miles." },
};
const STRENGTH_FIELDS = ["weight_lb", "reps"];
const CARDIO_FIELDS = ["duration_sec", "distance_mi"];

/** What is missing before a row can be logged, as { field, message }, or null. */
function missing(values, ex) {
  if (isCardio(ex)) return values.duration_sec > 0 ? null : { field: "duration_sec", message: "Enter a time first." };
  if (!(values.reps > 0)) return { field: "reps", message: "Enter the reps you did first." };
  if (values.weight_lb == null && ex.equipment !== "bodyweight") {
    return { field: "weight_lb", message: "Enter the weight first (0 for none)." };
  }
  return null;
}

/** Values of a set as the store wants them. */
function storeValues(set, ex) {
  return isCardio(ex)
    ? { reps: 0, weight_lb: 0, duration_sec: set.duration_sec, distance_mi: set.distance_mi || null, notes: set.notes || null }
    : { reps: set.reps, weight_lb: set.weight_lb || 0, notes: set.notes || null };
}

// ---- drawing ------------------------------------------------------------------------------

async function draw(root, ctx) {
  const { store, state } = ctx;
  const me = state.me;
  if (!state.logDate) state.logDate = todayISO();
  const date = state.logDate;
  const day = `${me.id}|${date}`;
  const seq = ++drawSeq;
  if (seenVersion !== state.exercisesVersion) {
    seenVersion = state.exercisesVersion; // an exercise was edited or merged
    priorCache.clear();
  }

  await chain; // let pending writes land before reading
  // Training together: what partners added goes into the plan before the plan is read.
  // Whatever goes wrong here must never keep the workout from opening.
  const together = await enqueue(() => syncTogether(ctx, date)).catch((err) => {
    console.warn(err);
    return { link: NO_LINK, workouts: [] };
  });
  const { link } = together;
  const workout = await store.getWorkoutByDate(me.id, date);
  const plan = await usablePlan(ctx, date);
  const groups = groupByExercise(workout?.sets || []);

  // One entry per exercise: logged sets first, then what is still planned.
  const exerciseById = new Map(state.exercises.map((e) => [e.id, e]));
  const entries = new Map(groups.map((g) => [g.exercise_id, { id: g.exercise_id, exercise: g.exercise, sets: g.sets, planned: [] }]));
  for (const p of plan?.exercises || []) {
    if (!entries.has(p.exercise_id)) {
      entries.set(p.exercise_id, { id: p.exercise_id, exercise: exerciseById.get(p.exercise_id), sets: [], planned: [] });
    }
    entries.get(p.exercise_id).planned = p.sets;
  }
  const order = [...new Set([...(orders.get(day) || []), ...entries.keys()])].filter((id) => entries.has(id));
  const items = order.map((id) => entries.get(id));
  const [notesByExercise, ...priors] = await Promise.all([loadMachineNotes(ctx), ...items.map((it) => loadPrior(store, me.id, it.id, date))]);
  if (!ctx.alive() || seq !== drawSeq) return;
  orders.set(day, order);
  publishMine(ctx, date, link, order);

  const isDone = (it) => !it.planned.length;
  const currentIndex = items.findIndex((it) => !isDone(it));
  const isOpen = (it, i) => expanded.get(`${day}|${it.id}`) ?? i === currentIndex;

  /** Redraw from the store, but never under someone's typing (phones would drop the keyboard). */
  let waiting = false;
  const refresh = () => {
    if (!ctx.alive()) return;
    if (root.contains(document.activeElement) && document.activeElement.matches("input, textarea")) {
      if (waiting) return;
      waiting = true;
      const later = () =>
        setTimeout(() => {
          waiting = false;
          refresh();
        }, 250); // after the tap that took the focus away has landed on its button
      root.addEventListener("focusout", later, { once: true });
      return;
    }
    return draw(root, ctx).catch(showError);
  };
  /** Run a change made with a button: commit any field being edited, write, redraw. */
  const act = async (fn) => {
    document.activeElement?.blur?.();
    try {
      await enqueue(fn);
    } catch (err) {
      showError(err);
    }
    return refresh();
  };
  const view = { ctx, store, me, date, day, workout, notesByExercise, refresh, act, partnerSets: setsByExercise(ctx, together.workouts) };

  const tags = workout ? workout.tags : plan?.tags || [];
  const totalPlanned = plannedCount(plan);
  const isToday = date === todayISO();

  // ---- header ----
  const finish = async () => {
    document.activeElement?.blur?.();
    await chain;
    const left = plannedCount(loadPlan(me.id, date));
    if (left) {
      const drop = await confirmDialog(`${plural(left, "planned set")} not checked off. Keep them for later, or discard them?`, {
        okLabel: "Discard",
        cancelLabel: "Keep",
      });
      if (drop) {
        try {
          updatePlan(me.id, date, (p) => (p.exercises = []));
        } catch (err) {
          showError(err);
        }
      }
    }
    ctx.go("today");
  };
  const elapsed = h("span", { class: "elapsed" });
  const header = screenHeader({
    title: tags.length ? dayName(tags) : "Workout",
    sub: [fmtDate(date, { weekday: true }), elapsed],
    backLabel: `Back to ${state.tab[0].toUpperCase()}${state.tab.slice(1)}`,
    onBack: () => ctx.go(state.tab),
    action: h("button", { type: "button", class: "btn primary", text: "Finish", onclick: finish }),
  });

  // ---- date, partner, progress ----
  const setDate = (value) => {
    document.activeElement?.blur?.();
    ctx.go("workout", { date: value });
  };
  const dateBar = h(
    "div",
    { class: "date-bar" },
    h("input", { type: "date", id: "log-date", value: date, "aria-label": "Workout date", onchange: (e) => e.target.value && setDate(e.target.value) }),
    !isToday && h("button", { type: "button", class: "btn ghost", text: "Today", onclick: () => setDate(todayISO()) }),
    items.length
      ? h("span", {
          class: "small progress-text",
          text: currentIndex < 0 ? `${plural(items.length, "exercise")} done` : `Exercise ${currentIndex + 1} of ${items.length}`,
        })
      : null,
  );
  const doneCount = items.filter(isDone).length;
  const progress = items.length
    ? h(
        "div",
        { class: "progress-bar", role: "img", "aria-label": `${doneCount} of ${plural(items.length, "exercise")} done` },
        items.map((it, i) => h("span", { class: isDone(it) ? "is-done" : i === currentIndex ? "is-current" : "" })),
      )
    : null;

  // ---- training together ----
  const linked = link.partners.length > 0;
  const changeTogether = async () => {
    document.activeElement?.blur?.();
    const ids = await openTogetherSheet(ctx, date, link);
    if (!ids) return;
    toast(ids.length ? `Training with ${nameList(namesOf(ctx, ids))}` : "Stopped training together", "info");
    refresh();
  };
  const invites = isToday
    ? link.invites.map((id) =>
        inviteCard(ctx, id, {
          onJoin: async () => {
            await setPartners(ctx, date, [...link.partners, id]);
            refresh();
          },
          onHide: async () => {
            hideInvite(ctx, date, id);
            refresh();
          },
        }),
      )
    : [];
  const togetherBtn =
    isToday && !linked
      ? h("button", { type: "button", class: "chip together-btn", onclick: changeTogether }, icon("people"), "Train together")
      : null;

  const partner = workout ? workout.partner : plan?.partner;
  const partnerRow = linked
    ? h(
        "p",
        { class: "partner-row small" },
        h("span", { class: "badge partner is-live", text: `Training with ${nameList(namesOf(ctx, link.partners))}` }),
        h("button", { type: "button", class: "link-btn muted small", "aria-label": "Change who you train with, or stop", text: "Change", onclick: changeTogether }),
      )
    : partner
      ? h(
          "p",
          { class: "partner-row small" },
          h("span", { class: "badge partner", text: `with ${partner.name}` }),
          h("button", {
            type: "button",
            class: "link-btn muted small",
            "aria-label": `Remove ${partner.name} as training partner`,
            text: "Remove",
            onclick: () =>
              act(async () => {
                if (workout) await store.updateWorkout(workout.id, { partner_id: null });
                else updatePlan(me.id, date, (p) => (p.partner = null));
              }),
          }),
        )
      : null;

  const allSets = workout?.sets || [];
  const summary = allSets.length
    ? h("p", { class: "muted small summary", text: workoutSummary(workout) })
    : items.length
      ? h("p", { class: "muted small summary", text: "Nothing logged yet. Tap a check when a set is done." })
      : workout
        ? h("p", { class: "muted empty-hint", text: "No exercises logged for this day. Its tags and note are saved." })
        : h("p", { class: "muted empty-hint", text: "Nothing here yet. Add an exercise, or tag the day." });

  view.paintSummary = () => allSets.length && (summary.textContent = workoutSummary(workout));

  // ---- notes ----
  const notes = h("textarea", { id: "workout-notes", rows: 2, placeholder: "Notes (optional): how it felt, gym, etc.", value: workout?.notes || "" });
  notes.addEventListener("change", async () => {
    const text = notes.value.trim();
    try {
      const structural = await enqueue(async () => {
        const w = await store.getWorkoutByDate(me.id, date);
        if (w) {
          await store.updateWorkout(w.id, { notes: text || null });
          return text ? false : pruneIfEmpty(view);
        }
        if (!text) return false;
        const created = await ensureWorkout(view);
        await store.updateWorkout(created.id, { notes: text });
        return true;
      });
      if (structural) refresh(); // workout created or removed
    } catch (err) {
      showError(err);
    }
  });

  const saveRoutine = async () => {
    document.activeElement?.blur?.();
    await chain; // include a set that is still being saved
    const now = await store.getWorkoutByDate(me.id, date).catch(() => workout);
    saveAsRoutine(ctx, { workout: now, plan: loadPlan(me.id, date) });
  };

  const rest = h("div", { class: "rest", role: "timer", hidden: true });
  root.replaceChildren(
    header,
    dateBar,
    progress || "",
    ...invites,
    tagRow(view, tags, togetherBtn),
    partnerRow || "",
    summary,
    ...items.map((it, i) => (isOpen(it, i) ? openCard(view, it, priors[i], i === currentIndex) : closedCard(view, it, priors[i]))),
    totalPlanned
      ? h("button", {
          type: "button",
          class: "btn block log-all",
          text: `Log all planned sets (${totalPlanned})`,
          onclick: async () => {
            document.activeElement?.blur?.();
            const ok = await confirmDialog(`Log all ${plural(totalPlanned, "planned set")} as done?`, { okLabel: "Log all", danger: false });
            if (ok) logPlanned(view, items);
          },
        })
      : "",
    h("label", { class: "section-title", for: "workout-notes", text: "Workout notes" }),
    notes,
    items.length
      ? h("button", { type: "button", class: "btn save-routine", onclick: saveRoutine }, icon("list"), "Save as routine")
      : "",
    h(
      "div",
      { class: "bottom-bar" },
      rest,
      h("button", { type: "button", class: "btn add-exercise", onclick: () => addExercise(view, entries) }, icon("plus"), "Exercise"),
    ),
  );
  startTicker({ rest, elapsed, workout, userId: me.id, date });

  // While linked, look at the partners' side now and then, and redraw when it changed.
  partnerPoll.at = Date.now();
  partnerPoll.check = !linked
    ? null
    : async () => {
        const next = await readLink(ctx, date);
        const theirs = (await Promise.all(next.partners.map((id) => store.getWorkoutByDate(id, date)))).filter(Boolean);
        if (ctx.alive() && seq === drawSeq && partnerSignature(next, theirs) !== partnerSignature(link, together.workouts)) refresh();
      };
}

/** The day's plan, without exercises that no longer exist. */
async function usablePlan(ctx, date) {
  const userId = ctx.state.me.id;
  const plan = loadPlan(userId, date);
  if (!plan) return null;
  const unknown = () => plan.exercises.filter((p) => !ctx.state.exercises.some((e) => e.id === p.exercise_id));
  if (unknown().length) {
    await ctx.refreshExercises();
    for (const gone of unknown()) {
      removePlannedExercise(plan, gone.exercise_id);
      updatePlan(userId, date, (p) => removePlannedExercise(p, gone.exercise_id));
    }
  }
  return plan.exercises.length ? plan : null;
}

// ---- day tags -----------------------------------------------------------------------------

function tagRow(view, tags, extra = null) {
  const { store, me, date, act, refresh } = view;
  const shown = tagsOpen ? WORKOUT_TAGS : tags;
  return h(
    "div",
    { class: "tag-row day-tags", role: "group", "aria-label": "Tag this day" },
    shown.map((t) =>
      tagToggle(t, tags.includes(t), (e) => {
        e.currentTarget.classList.toggle("on"); // instant feedback; the redraw settles it
        act(async () => {
          autoCreated.delete(view.day); // the tags are now the user's own choice
          const w = await store.getWorkoutByDate(me.id, date);
          const now = w ? w.tags : loadPlan(me.id, date)?.tags || [];
          const next = cleanTags(now.includes(t) ? now.filter((x) => x !== t) : [...now, t]);
          if (w) {
            await store.updateWorkout(w.id, { tags: next });
            if (!next.length) await pruneIfEmpty(view);
          } else if (loadPlan(me.id, date)) {
            updatePlan(me.id, date, (p) => (p.tags = next));
          } else if (next.length) {
            await ensureWorkout(view, next);
          }
        });
      }),
    ),
    h("button", {
      type: "button",
      class: "chip tag-more",
      "aria-expanded": String(tagsOpen),
      text: tagsOpen ? "Done" : tags.length ? "+ Tag" : "+ Tag this day",
      onclick: () => {
        tagsOpen = !tagsOpen;
        refresh();
      },
    }),
    tagsOpen ? null : extra,
  );
}

// ---- exercise cards -----------------------------------------------------------------------

function toggleCard(view, it, open) {
  document.activeElement?.blur?.();
  expanded.set(`${view.day}|${it.id}`, open);
  view.refresh();
}

function prSlot(it, prior) {
  return isPR(it.sets, prior) ? prBadge() : null;
}

/** One line: a finished exercise with its result, or an upcoming one with last time's. */
function closedCard(view, it, prior) {
  const ex = it.exercise;
  const done = !it.planned.length;
  const last = prior.at(-1);
  let info;
  if (done) info = isCardio(ex) ? groupResult(it) : `${plural(it.sets.length, "set")} · top ${groupResult(it)}`;
  else {
    const progress = it.sets.length ? `${it.sets.length} of ${it.sets.length + it.planned.length} done` : `${plural(it.planned.length, "set")} planned`;
    info = progress + (last && !it.sets.length ? ` · last ${groupResult({ exercise: ex, sets: last.sets })}` : "");
  }
  return h(
    "button",
    { type: "button", class: `card closed-card${done ? " is-done" : ""}`, "aria-expanded": "false", onclick: () => toggleCard(view, it, true) },
    h("span", { class: "closed-mark" }, done ? icon("check") : null),
    h(
      "span",
      { class: "nav-text" },
      h("span", { class: "nav-title" }, h("span", { class: "ex-name", text: ex?.name || "Unknown exercise" }), equipBadge(ex?.equipment), prSlot(it, prior)),
      h("span", { class: "nav-sub", text: info }),
    ),
    icon("down"),
  );
}

function openCard(view, it, prior, isCurrent) {
  const { store, me, date, act } = view;
  const ex = it.exercise;
  const cardio = isCardio(ex);
  const last = prior.at(-1) || null;

  const extra = h("div", { class: "card-notes" });
  const prBox = h("span", { class: "pr-slot" });
  const paintResult = () => {
    prBox.replaceChildren(prSlot(it, prior) || "");
    const over = last ? overLastTime(it.sets, last.sets) : "";
    extra.replaceChildren(over ? h("span", { class: "badge over", text: over }) : "");
  };
  paintResult();

  // What to try today, going by last time. Tapping fills it in on the rows not done yet.
  const hint = !cardio && last && it.planned.length ? suggestNext(last.sets) : null;
  const hintPatch = (i) => {
    const patch = {};
    if (hint.weight_lb > 0) patch.weight_lb = hint.weight_lb;
    if (hint.reps) patch.reps = hint.reps[Math.min(it.sets.length + i, hint.reps.length - 1)];
    return patch;
  };
  let hintRow = null;
  if (hint) {
    const applied = it.planned.every((s, i) => Object.entries(hintPatch(i)).every(([k, v]) => s[k] === v));
    const content = [icon("trend"), h("span", { class: "grow", text: hint.text })];
    hintRow = applied
      ? h("p", { class: "try-hint" }, content)
      : h(
          "button",
          {
            type: "button",
            class: "try-hint",
            onclick: () =>
              act(() =>
                updatePlan(me.id, date, (p) => it.planned.forEach((s, i) => patchPlannedSet(p, s.id, hintPatch(i)))),
              ),
          },
          content,
          h("strong", { text: "Use" }),
        );
  }

  const rows = [
    ...it.sets.map((set, i) => setRow(view, it, { set, index: i, logged: true, previous: last?.sets[i], onEdit: paintResult })),
    ...it.planned.map((set, i) => setRow(view, it, { set, index: it.sets.length + i, logged: false, previous: last?.sets[it.sets.length + i] })),
  ];

  const addRow = () =>
    act(() => {
      // Copy the row above, as it stands now (the latest edits are in the plan or in it.sets).
      const planned = loadPlan(me.id, date)?.exercises.find((e) => e.exercise_id === it.id)?.sets.at(-1);
      const above = planned || it.sets.at(-1) || {};
      const { weight_lb, reps, duration_sec, distance_mi } = above;
      updatePlan(me.id, date, (p) => addPlanned(p, it.id, [plannedSet({ weight_lb, reps, duration_sec, distance_mi })]));
      expanded.set(`${view.day}|${it.id}`, true);
    });

  const remove = async () => {
    if (it.sets.length) {
      const ok = await confirmDialog(`Remove ${ex?.name || "this exercise"} and its ${it.sets.length} logged set(s) from this workout?`, { okLabel: "Remove" });
      if (!ok) return;
    }
    act(async () => {
      updatePlan(me.id, date, (p) => removePlannedExercise(p, it.id));
      for (const s of it.sets) await store.deleteSet(s.id);
      if (it.sets.length) await undoAutoCreated(view);
    });
  };

  return h(
    "section",
    {
      class: `card ex-block equip-${ex?.equipment || "other"}${isCurrent ? " is-current" : ""}${it.planned.length ? " has-planned" : ""}${cardio ? " is-cardio" : ""}`,
      "aria-label": ex?.name || "Exercise",
      dataset: { exerciseId: it.id },
    },
    h(
      "div",
      { class: "ex-head" },
      ex
        ? h(
            "button",
            { type: "button", class: "ex-thumb", "aria-label": `Muscles and how-to for ${ex.name}`, title: "Muscles and how-to", onclick: () => openExerciseDetail(ex) },
            bodyMap({ ...musclesFor(ex), view: "auto", size: "sm" }),
          )
        : null,
      h("div", { class: "ex-title" }, exerciseLabel(ex), prBox),
      h("button", { type: "button", class: "icon-btn collapse", "aria-label": `Collapse ${ex?.name || "exercise"}`, "aria-expanded": "true", onclick: () => toggleCard(view, it, false) }, icon("up")),
      h("p", { class: "last-time", text: last ? `Last time: ${last.sets.map(fmtSet).join(", ")} (${fmtDate(last.date)})` : "First time logging this one." }),
    ),
    ex && view.notesByExercise ? machineNote(view.ctx, view.notesByExercise, ex) : null,
    partnerLines(view, it),
    hintRow,
    h(
      "div",
      { class: "set-table" },
      h(
        "div",
        { class: "set-row head", "aria-hidden": "true" },
        (cardio ? ["Set", "Time", "Miles", "Done"] : ["Set", "Previous", "lb", "Reps", "Done"]).map((t) => h("span", { text: t })),
      ),
      rows,
    ),
    cardio && it.planned.length ? h("p", { class: "hint", text: "Time in minutes, or 28:30 (typing 2830 works too). Distance is optional." }) : null,
    extra,
    h(
      "div",
      { class: "ex-foot" },
      h("button", { type: "button", class: "btn", text: cardio ? "+ Add entry" : "+ Add set", onclick: addRow }),
      it.planned.length ? h("button", { type: "button", class: "btn", text: "Log all", "aria-label": `Log all planned sets of ${ex?.name}`, onclick: () => logPlanned(view, [it]) }) : null,
      h("button", { type: "button", class: "link-btn muted small push", text: "Remove", "aria-label": `Remove ${ex?.name || "exercise"} from this workout`, onclick: remove }),
    ),
  );
}

/** What the people I train with have logged for this exercise today: "Mk: 95×10, 95×10". */
function partnerLines(view, it) {
  const theirs = view.partnerSets.get(it.id);
  if (!theirs?.length) return null;
  const text = (sets) => (isCardio(it.exercise) ? sets.map(fmtCardio) : sets.map(fmtSet)).join(", ");
  return h(
    "div",
    { class: "partner-sets" },
    theirs.map((p) => h("p", { class: "small" }, h("strong", { text: `${p.name}: ` }), text(p.sets))),
  );
}

// ---- set rows -----------------------------------------------------------------------------

function setRow(view, it, { set, index, logged, previous, onEdit }) {
  const { store, me, date, act } = view;
  const ex = it.exercise;
  const cardio = isCardio(ex);
  const n = index + 1;
  const pace = h("span", { class: "pace", text: fmtPace(set) });

  const show = (field) => {
    const v = set[field];
    // A stored 0 shows as empty, like the placeholder; a planned 0 is shown so it isn't mistaken for "blank".
    if (v == null || (v === 0 && (logged || field !== "weight_lb" || ex?.equipment === "bodyweight"))) return "";
    return FIELDS[field].show(v);
  };

  const inputs = {};
  const makeInput = (field) => {
    const f = FIELDS[field];
    const input = h("input", {
      type: "text",
      inputmode: f.mode,
      enterkeyhint: "done",
      class: "num",
      value: show(field),
      placeholder: { weight_lb: ex?.equipment === "bodyweight" ? "BW" : "lb", reps: "0", duration_sec: "min", distance_mi: "mi" }[field],
      "aria-label": `Set ${n} ${f.label}`,
      onfocus: (e) => e.target.select(),
      onkeydown: (e) => e.key === "Enter" && e.target.blur(),
    });
    input.addEventListener("change", () => (logged ? saveLogged(field, input) : savePlanned(field, input, true)));
    // Planned values are saved as they are typed, so leaving the app mid-edit loses nothing.
    if (!logged) input.addEventListener("input", () => savePlanned(field, input, false));
    inputs[field] = input;
    return input;
  };

  const patchPlan = (patch) => {
    Object.assign(set, patch);
    try {
      updatePlan(me.id, date, (p) => patchPlannedSet(p, set.id, patch));
    } catch (err) {
      showError(err);
    }
  };
  function savePlanned(field, input, final) {
    const v = FIELDS[field].parse(input.value);
    if (Number.isNaN(v)) {
      if (final) {
        toast(FIELDS[field].bad);
        patchPlan({ [field]: null }); // blank, so the check can't log an older number unseen
        input.value = "";
      }
      return;
    }
    patchPlan({ [field]: v });
    if (final) input.value = show(field);
    pace.textContent = fmtPace(set);
  }

  async function writeLogged(patch, control) {
    const before = {};
    for (const k of Object.keys(patch)) before[k] = set[k];
    Object.assign(set, patch); // optimistic, so "+ Add set" copies what you see
    try {
      await enqueue(() => store.updateSet(set.id, patch));
      control.classList.add("saved");
      setTimeout(() => control.classList.remove("saved"), 700);
    } catch (err) {
      Object.assign(set, before);
      showError(err);
      return false;
    }
    return true;
  }
  async function saveLogged(field, input) {
    let v = FIELDS[field].parse(input.value);
    if (v == null && STRENGTH_FIELDS.includes(field)) v = 0;
    if (Number.isNaN(v) || (field === "duration_sec" && !v)) {
      toast(FIELDS[field].bad);
    } else if (v !== set[field]) {
      await writeLogged({ [field]: v }, input);
      pace.textContent = fmtPace(set);
      onEdit();
      view.paintSummary();
    }
    input.value = show(field);
  }

  const check = h(
    "button",
    {
      type: "button",
      class: `check-btn${logged ? " on" : ""}`,
      "aria-pressed": String(logged),
      "aria-label": logged ? `Set ${n} done. Tap to undo` : `Mark set ${n} done`,
      onclick: () => (logged ? unlog() : log()),
    },
    icon("check"),
  );

  function log() {
    for (const [field, input] of Object.entries(inputs)) {
      if (Number.isNaN(FIELDS[field].parse(input.value))) {
        toast(FIELDS[field].bad);
        input.focus();
        return;
      }
    }
    const gap = missing(set, ex);
    if (gap) {
      toast(gap.message);
      inputs[gap.field].focus();
      return;
    }
    check.classList.add("on");
    check.disabled = true;
    logPlanned(view, [{ ...it, planned: [set] }]);
  }

  /** Un-check: delete the logged set, and keep its numbers as a planned row. */
  function unlog() {
    check.classList.remove("on");
    check.disabled = true;
    act(async () => {
      await store.deleteSet(set.id);
      updatePlan(me.id, date, (p) => addPlanned(p, it.id, [plannedSet(isCardio(ex) ? { ...set, weight_lb: null, reps: null } : set)], { front: true }));
      expanded.set(`${view.day}|${it.id}`, true);
      await undoAutoCreated(view);
    });
  }

  const removeBtn = logged
    ? null
    : h(
        "button",
        {
          type: "button",
          class: "icon-btn del",
          "aria-label": `Remove planned set ${n}`,
          title: "Remove planned set",
          onclick: () => act(() => updatePlan(me.id, date, (p) => removePlannedSet(p, it.id, set.id))),
        },
        icon("close"),
      );
  const num = h("span", { class: "set-num", text: String(n) });
  const rowClass = `set-row${logged ? " is-logged" : ""}`;

  if (!cardio) {
    return h("div", { class: rowClass }, num, h("span", { class: "previous", text: previous ? fmtSet(previous) : "–" }), STRENGTH_FIELDS.map(makeInput), check, removeBtn);
  }

  const note = h("input", {
    type: "text",
    class: "entry-note",
    maxlength: 200,
    placeholder: "Note: incline, speed, intervals",
    "aria-label": `Set ${n} note`,
    enterkeyhint: "done",
    value: set.notes || "",
    onkeydown: (e) => e.key === "Enter" && e.target.blur(),
    oninput: () => !logged && patchPlan({ notes: note.value.trim() || null }),
    onchange: () => {
      const text = note.value.trim() || null;
      if (logged && text !== (set.notes || null)) writeLogged({ notes: text }, note);
    },
  });
  return h(
    "div",
    { class: "entry" },
    h("div", { class: rowClass }, num, CARDIO_FIELDS.map(makeInput), check, removeBtn),
    h("p", { class: "entry-line small" }, h("span", { class: "previous", text: previous ? `Previous: ${fmtCardio(previous)}` : "" }), pace),
    note,
  );
}

// ---- actions --------------------------------------------------------------------------------

/** Log planned sets of one or more exercises. Rows that still miss a number stay planned. */
function logPlanned(view, items) {
  const { store, me, date, day, act } = view;
  return act(async () => {
    let skipped = 0;
    let logged = 0;
    try {
      for (const it of items) {
        for (const set of it.planned) {
          // The plan has the last word: a row that was already logged or removed is not there.
          const still = loadPlan(me.id, date)?.exercises.some((e) => e.sets.some((s) => s.id === set.id));
          if (!still) continue;
          if (missing(set, it.exercise)) {
            skipped += 1;
            continue;
          }
          let w = await ensureWorkout(view, null);
          if (isCardio(it.exercise)) w = await tagCardio(view, w);
          await store.addSet({
            workout_id: w.id,
            exercise_id: it.id,
            set_order: w.sets.reduce((m, s) => Math.max(m, s.set_order), 0) + 1,
            ...storeValues(set, it.exercise),
          });
          updatePlan(me.id, date, (p) => removePlannedSet(p, it.id, set.id));
          logged += 1;
        }
        // Finished exercises fold up again, even if they had been opened by hand. The one
        // exception: a single exercise finished with nothing else planned stays open, so the
        // next set is one tap on "+ Add set" away.
        const left = loadPlan(me.id, date);
        if (!left?.exercises.some((e) => e.exercise_id === it.id)) {
          if (items.length === 1 && logged && !left) expanded.set(`${day}|${it.id}`, true);
          else expanded.delete(`${day}|${it.id}`);
        }
      }
    } finally {
      if (logged && date === todayISO()) saveRest(me.id, date);
      if (!logged) await undoAutoCreated(view);
    }
    if (skipped) toast(`${plural(skipped, "set")} still ${skipped === 1 ? "needs" : "need"} numbers, so ${skipped === 1 ? "it stays" : "they stay"} planned.`);
  });
}

/** The first cardio entry of a day tags it "cardio". */
async function tagCardio(view, w) {
  if (w.tags.includes("cardio") || w.sets.some((s) => isCardio(s.exercise))) return w;
  const tags = cleanTags([...w.tags, "cardio"]);
  await view.store.updateWorkout(w.id, { tags });
  const auto = autoCreated.get(view.day);
  if (auto) auto.tags = tags;
  return { ...w, tags };
}

async function addExercise(view, entries) {
  document.activeElement?.blur?.();
  const { ctx, store, me, date, act } = view;
  const ex = await pickExercise(ctx);
  if (!ex) return;
  await act(async () => {
    const existing = entries.get(ex.id);
    const prior = await loadPrior(store, me.id, ex.id, date);
    // Already here: one more row like the last. New: the same sets as last time, or one empty row.
    const above = existing && (existing.planned.at(-1) || existing.sets.at(-1));
    const template = above ? [above] : prior.at(-1)?.sets || [{}];
    const rows = template.map(({ weight_lb, reps, duration_sec, distance_mi }) =>
      plannedSet(isCardio(ex) ? { duration_sec, distance_mi } : { weight_lb, reps }),
    );
    updatePlan(me.id, date, (p) => addPlanned(p, ex.id, rows));
    // Moving on: fold the finished exercises that were left open.
    for (const other of entries.values()) {
      if (other.id !== ex.id && !other.planned.length) expanded.delete(`${view.day}|${other.id}`);
    }
    expanded.set(`${view.day}|${ex.id}`, true);
  });
  document.querySelector(`[data-exercise-id="${ex.id}"]`)?.scrollIntoView({ block: "center" });
}

/** Delete this day's workout if it has no sets, no note and no tags. Returns true if deleted. */
async function pruneIfEmpty({ store, me, date }) {
  const w = await store.getWorkoutByDate(me.id, date);
  if (w && !workoutHasContent(w)) {
    await store.deleteWorkout(w.id);
    return true;
  }
  return false;
}

/**
 * This day's workout, created if needed. `tags` is what the user just picked; null means a
 * set is being logged, and then the plan's waiting tags and partner are applied.
 */
async function ensureWorkout(view, tags = null) {
  const { store, me, date, day } = view;
  const existing = await store.getWorkoutByDate(me.id, date);
  if (existing) return existing;
  const plan = loadPlan(me.id, date);
  const fields = { tags: tags || plan?.tags || [], partner_id: plan?.partner?.id || null };
  try {
    const w = await store.createWorkout({ user_id: me.id, date, notes: null, ...fields });
    if (tags === null) autoCreated.set(day, { tags: w.tags, planTags: fields.tags, partner: plan?.partner || null });
    return w;
  } catch (err) {
    // Another device may have created it a moment ago (unique user+date).
    const again = await store.getWorkoutByDate(me.id, date);
    if (again) return again;
    throw err;
  }
}

/**
 * After un-checking the only set of a workout that logging had created: take the workout
 * back out and return its tags and partner to the plan, as if nothing had been logged.
 */
async function undoAutoCreated(view) {
  const { store, me, date, day } = view;
  const auto = autoCreated.get(day);
  const w = auto && (await store.getWorkoutByDate(me.id, date));
  if (w && !w.sets.length && !(w.notes || "").trim() && w.tags.join() === auto.tags.join()) {
    await store.deleteWorkout(w.id);
    autoCreated.delete(day);
    updatePlan(me.id, date, (p) => {
      p.tags = auto.planTags;
      p.partner = w.partner ? auto.partner : null;
    });
    return;
  }
  await pruneIfEmpty(view);
}

// ---- training together: watching the partners' side ------------------------------------------

/** Called every second by the ticker; does something every PARTNER_POLL_MS while the screen is in use. */
function pollPartners() {
  const { check, busy, at } = partnerPoll;
  if (!check || busy || Date.now() - at < PARTNER_POLL_MS) return;
  if (document.visibilityState !== "visible" || document.querySelector("dialog[open]")) return;
  partnerPoll.busy = true;
  partnerPoll.at = Date.now();
  check()
    .catch(() => {})
    .finally(() => (partnerPoll.busy = false));
}

// ---- rest timer -----------------------------------------------------------------------------

// When this device last logged a set. sessionStorage, so it survives a reload of the tab.
const REST_KEY = "workout-tracker:rest";
const REST_MAX_SEC = 3600; // after an hour it isn't rest anymore

function saveRest(userId, date) {
  try {
    sessionStorage.setItem(REST_KEY, JSON.stringify({ userId, date, at: Date.now() }));
  } catch {
    /* storage unavailable: no timer */
  }
}

function restSeconds(userId, date) {
  try {
    const r = JSON.parse(sessionStorage.getItem(REST_KEY));
    if (!r || r.userId !== userId || r.date !== date) return null;
    const sec = Math.max(0, Math.floor((Date.now() - r.at) / 1000));
    return sec <= REST_MAX_SEC ? sec : null;
  } catch {
    return null;
  }
}

function startTicker({ rest, elapsed, workout, userId, date }) {
  clearInterval(ticker);
  const time = h("strong");
  rest.replaceChildren(h("span", { text: "Rest" }), time);
  const tick = () => {
    if (!rest.isConnected) return clearInterval(ticker);
    const sec = restSeconds(userId, date);
    rest.hidden = sec == null;
    if (sec != null) time.textContent = fmtDuration(sec);
    const live = trainingNow(workout, todayISO());
    elapsed.textContent = live ? ` · ${fmtDuration(Math.max(0, (Date.now() - live.startedAt) / 1000))} elapsed` : "";
    pollPartners();
  };
  tick();
  ticker = setInterval(tick, 1000);
}
