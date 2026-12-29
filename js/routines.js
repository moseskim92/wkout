// Named routines ("Push A"): saving a day as one, starting one, and managing yours.
// A routine is only a template. Starting it fills the day's plan (js/plan.js), like a copy does.

import { isCardio } from "./cardio.js";
import { dayName } from "./parts.js";
import { copySets, emptyPlan, loadPlan, mergePlan, savePlan } from "./plan.js";
import { groupByExercise } from "./stats.js";
import { cap, confirmDialog, equipBadge, h, icon, isBackdropClick, plural, showError, tagList, toast, todayISO } from "./ui.js";

/** What a day holds, as routine items: logged sets first, then what is still planned. */
export function itemsFromDay(workout, plan) {
  const items = groupByExercise(workout?.sets || []).map((g) => ({
    exercise_id: g.exercise_id,
    sets: g.sets.map((s) =>
      isCardio(g.exercise) ? { duration_sec: s.duration_sec, distance_mi: s.distance_mi } : { weight_lb: s.weight_lb, reps: s.reps },
    ),
  }));
  for (const p of plan?.exercises || []) {
    const sets = p.sets.map(({ weight_lb, reps, duration_sec, distance_mi }) => ({ weight_lb, reps, duration_sec, distance_mi }));
    const there = items.find((it) => it.exercise_id === p.exercise_id);
    if (there) there.sets.push(...sets);
    else items.push({ exercise_id: p.exercise_id, sets });
  }
  return items;
}

/** The routine in the shape of a workout, for the copy screens. Exercises that are gone are left out. */
export function routineAsWorkout(routine, exercises) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  return {
    id: routine.id,
    routine: routine.name,
    user_id: routine.user_id,
    user: routine.user,
    date: null,
    tags: routine.tags,
    partner: null,
    sets: routine.items
      .filter((it) => byId.has(it.exercise_id))
      .flatMap((it) => it.sets.map((s) => ({ ...s, exercise_id: it.exercise_id, exercise: byId.get(it.exercise_id) }))),
  };
}

/** Put a routine into a day's plan, with my own last numbers where I have them, and open that day. */
export async function startRoutine(ctx, routine, date = todayISO()) {
  const { store, state } = ctx;
  const me = state.me;
  const known = () => routine.items.filter((it) => state.exercises.some((e) => e.id === it.exercise_id));
  if (known().length < routine.items.length) await ctx.refreshExercises(); // maybe added on another phone
  const items = known();
  if (!items.length) return toast("The exercises in this routine no longer exist.");

  const [day, ...lasts] = await Promise.all([
    store.getWorkoutByDate(me.id, date),
    ...items.map((it) => store.getLastSetsForExercise(me.id, it.exercise_id, date)),
  ]);
  const filled = items.map((it, i) => ({
    exercise_id: it.exercise_id,
    sets: copySets(
      state.exercises.find((e) => e.id === it.exercise_id),
      it.sets,
      "mine",
      lasts[i]?.sets,
    ),
  }));
  const { plan, added } = mergePlan(loadPlan(me.id, date) || emptyPlan(), filled, (day?.sets || []).map((s) => s.exercise_id));
  if (!added) toast(`Everything in ${routine.name} is already in this workout.`, "info");
  if (day) {
    if (!day.tags.length && routine.tags.length) await store.updateWorkout(day.id, { tags: routine.tags });
  } else if (!plan.tags.length) plan.tags = routine.tags; // waits in the plan until the first set
  savePlan(me.id, date, plan);
  ctx.go("workout", { date });
}

function sheet(title, ...children) {
  const dlg = h(
    "dialog",
    { class: "sheet menu", "aria-label": title },
    h(
      "div",
      { class: "sheet-head" },
      h("h2", { text: title }),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => dlg.close() }, icon("close")),
    ),
    ...children,
  );
  dlg.addEventListener("click", (e) => {
    if (isBackdropClick(e, dlg)) dlg.close();
  });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
  return dlg;
}

/** A name field with a button; `onsubmit(name)` returns true when the sheet can close. */
function nameForm({ value, button, onsubmit }) {
  const input = h("input", { type: "text", class: "grow", maxlength: 60, value, placeholder: "Push A, Leg day…", "aria-label": "Routine name", autocomplete: "off", enterkeyhint: "done" });
  const btn = h("button", { type: "submit", class: "btn primary", text: button });
  return h(
    "form",
    {
      class: "row gap",
      onsubmit: async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return input.focus();
        btn.disabled = true;
        try {
          if (await onsubmit(name)) e.target.closest("dialog")?.close();
        } catch (err) {
          showError(err);
        } finally {
          btn.disabled = false;
        }
      },
    },
    input,
    btn,
  );
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Save as routine" on the workout screen. */
export async function saveAsRoutine(ctx, { workout, plan }) {
  const items = itemsFromDay(workout, plan);
  if (!items.length) return toast("Add an exercise first.");
  const tags = workout ? workout.tags : plan?.tags || [];
  const me = ctx.state.me;
  let mine;
  try {
    mine = await ctx.store.getRoutines({ userId: me.id });
  } catch (err) {
    return showError(err);
  }
  sheet(
    "Save as routine",
    h("p", { class: "small", text: `${plural(items.length, "exercise")} with today's sets. Start it from the Today screen whenever you like.` }),
    nameForm({
      value: tags.length ? cap(dayName(tags)) : "",
      button: "Save",
      onsubmit: async (name) => {
        const taken = mine.find((r) => sameName(r.name, name));
        if (taken && !(await confirmDialog(`You already have a routine called “${taken.name}”. Replace what's in it?`, { okLabel: "Replace", danger: false }))) return false;
        await ctx.store.saveRoutine({ id: taken?.id, user_id: me.id, name, tags, items });
        toast(taken ? `${name} updated` : `${name} saved`, "info");
        return true;
      },
    }),
  );
}

/** Start, rename, update or delete one of my routines. */
export function manageRoutine(ctx, routine) {
  const { store, state } = ctx;
  const names = groupByExercise(routineAsWorkout(routine, state.exercises).sets);
  const save = (patch) => store.saveRoutine({ id: routine.id, user_id: routine.user_id, name: routine.name, tags: routine.tags, items: routine.items, ...patch });
  const run = (fn) => async () => {
    try {
      if (await fn()) {
        dlg.close();
        ctx.rerender();
      }
    } catch (err) {
      showError(err);
    }
  };

  const dlg = sheet(
    routine.name,
    tagList(routine.tags),
    h(
      "ul",
      { class: "feed-list" },
      names.map((g) => h("li", {}, h("span", { class: "ex-name", text: g.exercise.name }), equipBadge(g.exercise.equipment), h("span", { class: "feed-top small", text: plural(g.sets.length, "set") }))),
    ),
    names.length ? null : h("p", { class: "muted small", text: "Its exercises no longer exist." }),
    h("h3", { class: "section-title", text: "Rename" }),
    nameForm({
      value: routine.name,
      button: "Rename",
      onsubmit: async (name) => {
        await save({ name });
        ctx.rerender();
        return true;
      },
    }),
    h(
      "div",
      { class: "menu-actions" },
      h("button", {
        type: "button",
        class: "btn",
        text: "Update from today's workout",
        onclick: run(async () => {
          const workout = await store.getWorkoutByDate(state.me.id, todayISO());
          const plan = loadPlan(state.me.id, todayISO());
          const items = itemsFromDay(workout, plan);
          if (!items.length) {
            toast("Today's workout has no exercises yet.");
            return false;
          }
          const ok = await confirmDialog(`Replace what's in ${routine.name} with today's ${plural(items.length, "exercise")}?`, { okLabel: "Replace", danger: false });
          if (!ok) return false;
          const tags = workout ? workout.tags : plan?.tags || [];
          await save({ items, tags: tags.length ? tags : routine.tags });
          toast(`${routine.name} updated`, "info");
          return true;
        }),
      }),
      h("button", {
        type: "button",
        class: "btn danger",
        text: "Delete routine",
        onclick: run(async () => {
          if (!(await confirmDialog(`Delete the routine ${routine.name}? Workouts you logged with it stay.`))) return false;
          await store.deleteRoutine(routine.id);
          return true;
        }),
      }),
    ),
  );
}
