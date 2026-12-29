// Copy a workout, step 2: choose exercises and starting weights, then put them in the plan
// for a day. Nothing is logged here: the active workout shows the plan as rows to check off.

import { fmtCardio, isCardio } from "../cardio.js";
import { dayName, screenHeader, segmented } from "../parts.js";
import { copySets, emptyPlan, loadPlan, mergePlan, savePlan } from "../plan.js";
import { groupByExercise } from "../stats.js";
import { equipBadge, fmtDate, fmtSet, fmtWeight, h, plural, showError, todayISO } from "../ui.js";

const STEP_LB = 5;

export async function render(root, ctx) {
  const { store, state } = ctx;
  const review = state.review;
  if (!review) return ctx.go("copy");
  const { workout: source } = review;
  const me = state.me;
  const routine = source.routine || null; // the name, when this is a routine (it has no date)
  const own = !routine && source.user_id === me.id;
  const name = source.user?.name || "Someone";

  // Choices live in state.review, so a refetch or coming back to the app keeps them.
  review.mode ??= own ? "source" : "mine";
  review.off ??= new Set(); // excluded exercise ids
  review.delta ??= {}; // exercise id -> lb
  review.date ??= todayISO();
  review.partner ??= !own && !routine && source.date === todayISO();

  const groups = groupByExercise(source.sets).filter((g) => g.exercise);
  const [target, ...histories] = await Promise.all([
    store.getWorkoutByDate(me.id, review.date),
    ...groups.map((g) => store.getExerciseHistory(me.id, g.exercise_id)),
  ]);
  if (!ctx.alive()) return;

  const plan = loadPlan(me.id, review.date);
  const taken = new Set([...(target?.sets || []).map((s) => s.exercise_id), ...(plan?.exercises || []).map((e) => e.exercise_id)]);
  // My latest session before the target day (or, when filling in an old day, my latest other one).
  const latest = histories.map((sessions) => {
    const other = sessions.filter((s) => s.date !== review.date);
    return other.filter((s) => s.date < review.date).at(-1) || other.at(-1) || null;
  });

  const dayText = review.date === todayISO() ? "today" : fmtDate(review.date, { weekday: true });
  const header = screenHeader({
    title: routine || (own ? `Repeat ${dayName(source.tags)}` : `Copy ${name}'s ${dayName(source.tags)}`),
    backLabel: "Back",
    onBack: () => ctx.go(review.back),
  });
  const sub = h("p", { class: "screen-sub" });
  header.querySelector(".screen-title").append(sub);

  const options = own
    ? [
        { value: "source", label: "Same as then" },
        { value: "blank", label: "Blank" },
      ]
    : [
        { value: "mine", label: "My last" },
        { value: "source", label: routine ? "As saved" : `${name}'s` },
        { value: "blank", label: "Blank" },
      ];
  const hints = {
    mine: "Filled from the last time you did each exercise.",
    source: `${routine ? "The numbers saved in the routine" : own ? `The weights you used on ${fmtDate(source.date)}` : `${name}'s exact weights`}. Change any here or later.`,
    blank: "Sets and reps only. You fill in the weights.",
  };

  const modeSlot = h("div");
  const list = h("div", { class: "review-list" });
  const copyBtn = h("button", { type: "button", class: "btn primary block", onclick: copy });

  const chosen = () => groups.filter((g) => !taken.has(g.exercise_id) && !review.off.has(g.exercise_id));
  /** The source's tags, without "cardio" when it had cardio and none of it is being copied. */
  const copiedTags = () => {
    const hadCardio = groups.some((g) => isCardio(g.exercise));
    const keepsCardio = chosen().some((g) => isCardio(g.exercise));
    return hadCardio && !keepsCardio ? source.tags.filter((t) => t !== "cardio") : source.tags;
  };
  const setsFor = (g, i) => copySets(g.exercise, g.sets, review.mode, latest[i]?.sets, review.delta[g.exercise_id] || 0);

  function paint() {
    modeSlot.replaceChildren(
      segmented("Starting weights", options, review.mode, (next) => {
        review.mode = next;
        review.delta = {};
        paint();
      }),
      h("p", { class: "small review-hint", text: hints[review.mode] }),
    );
    list.replaceChildren(...groups.map(row));
    const n = chosen().length;
    copyBtn.disabled = !n;
    copyBtn.textContent = n ? `Copy ${plural(n, "exercise")} to ${dayText}` : "Pick at least one exercise";
    const tags = target?.tags.length ? target.tags : plan?.tags.length ? plan.tags : copiedTags();
    sub.textContent = `Into ${dayText === "today" ? `today, ${fmtDate(review.date)}` : dayText}${tags.length ? ` · tagged ${tags.join(", ")}` : ""}`;
  }

  function row(g, i) {
    const ex = g.exercise;
    const isTaken = taken.has(g.exercise_id);
    const on = !isTaken && !review.off.has(g.exercise_id);
    const cardio = isCardio(ex);
    const sets = setsFor(g, i);
    const canStep = on && !cardio && review.mode !== "blank";
    const bump = (by) => () => {
      review.delta[g.exercise_id] = (review.delta[g.exercise_id] || 0) + by;
      paint();
      // The buttons were redrawn: keep keyboard focus on the one just used.
      list.children[i].querySelectorAll(".step")[by > 0 ? 1 : 0]?.focus();
    };
    const stepBtn = (by) =>
      h("button", {
        type: "button",
        class: "btn step",
        disabled: !canStep || (by < 0 && sets.every((s) => !s.weight_lb)),
        "aria-label": `${by < 0 ? "Lower" : "Raise"} ${ex.name} weights by ${STEP_LB} pounds`,
        text: `${by < 0 ? "−" : "+"}${STEP_LB}`,
        onclick: bump(by),
      });
    return h(
      "div",
      { class: `card review-row${on ? "" : " is-off"}` },
      h(
        "label",
        { class: "review-check" },
        h("input", {
          type: "checkbox",
          checked: on,
          disabled: isTaken,
          "aria-label": `Include ${ex.name} (${ex.equipment})`,
          onchange: (e) => {
            if (e.target.checked) review.off.delete(g.exercise_id);
            else review.off.add(g.exercise_id);
            paint();
            list.children[i].querySelector("input")?.focus();
          },
        }),
        h("span", { class: "ex-name", text: ex.name }),
        equipBadge(ex.equipment),
      ),
      h("div", { class: `set-chips from-${review.mode === "mine" && !latest[i] ? "source" : review.mode}` }, sets.map((s) => h("span", { text: chipText(s, cardio) }))),
      h(
        "div",
        { class: "review-ref" },
        h("p", { class: "small", text: isTaken ? `Already in your workout for ${dayText}, so it's skipped.` : reference(g, latest[i]) }),
        cardio ? null : h("div", { class: "row gap-sm" }, stepBtn(-STEP_LB), stepBtn(STEP_LB)),
      ),
    );
  }

  function reference(g, last) {
    const whose = routine ? "the saved" : `${name}'s`;
    const theirs = `${routine ? "Saved" : name}: ${g.sets.map((s) => chipText(s, isCardio(g.exercise))).join(", ")}`;
    const mine = last ? `You last: ${fmtSet(last.sets[0])} · ${fmtDate(last.date)}` : "New for you";
    if (own) return last && last.workout_id !== source.id ? mine : `From ${fmtDate(source.date, { weekday: true })}`;
    if (review.mode === "source") return mine;
    if (last) return theirs;
    return review.mode === "mine" ? `New for you, so these are ${whose} numbers.` : `New for you. ${theirs}`;
  }

  async function copy() {
    copyBtn.disabled = true;
    try {
      // A friend may have added an exercise since this app was opened.
      await ctx.refreshExercises();
      const day = await store.getWorkoutByDate(me.id, review.date);
      const items = groups
        .map((g, i) => ({ exercise_id: g.exercise_id, sets: setsFor(g, i) }))
        .filter((_, i) => !taken.has(groups[i].exercise_id) && !review.off.has(groups[i].exercise_id));
      const { plan: merged } = mergePlan(loadPlan(me.id, review.date) || emptyPlan(), items, (day?.sets || []).map((s) => s.exercise_id));
      const partner = review.partner ? { id: source.user_id, name } : null;
      if (day) {
        const patch = {};
        const tags = copiedTags();
        if (!day.tags.length && tags.length) patch.tags = tags;
        if (partner) patch.partner_id = partner.id;
        if (Object.keys(patch).length) await store.updateWorkout(day.id, patch);
      } else {
        // No workout yet: tags and partner wait in the plan until the first set is logged.
        if (!merged.tags.length) merged.tags = copiedTags();
        if (partner) merged.partner = partner;
      }
      savePlan(me.id, review.date, merged);
      const { date } = review;
      state.review = null;
      ctx.go("workout", { date });
    } catch (err) {
      showError(err);
      copyBtn.disabled = false;
    }
  }

  const dateInput = h("input", {
    type: "date",
    id: "copy-date",
    value: review.date,
    onchange: (e) => {
      if (!e.target.value) return;
      review.date = e.target.value;
      ctx.rerender();
    },
  });

  root.replaceChildren(
    header,
    h("h3", { class: "section-title", text: "Starting weights" }),
    modeSlot,
    list,
    h(
      "div",
      { class: "card review-target" },
      h("label", { class: "field" }, h("span", { class: "field-label", text: "Copy to" }), dateInput),
      own || routine
        ? null
        : h(
            "label",
            { class: "check-row" },
            h("input", { type: "checkbox", checked: review.partner, onchange: (e) => (review.partner = e.target.checked) }),
            h("span", { text: `Trained with ${name}` }),
          ),
    ),
    h("div", { class: "bottom-bar" }, copyBtn),
  );
  paint();
}

function chipText(s, cardio) {
  if (cardio) return fmtCardio(s);
  const reps = s.reps ?? "—"; // routines can have blanks
  return s.weight_lb == null ? `—×${reps}` : s.weight_lb === 0 ? `${reps} reps` : `${fmtWeight(s.weight_lb)}×${reps}`;
}
