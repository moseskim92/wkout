// Training together, the parts that touch the screen and the store (the rules are in together.js).

import { avatar } from "./parts.js";
import { addPlanned, loadPlan, plannedSet, updatePlan } from "./plan.js";
import { cleanIds } from "./store.js";
import { freshFromPartners, linkState, loadLocal, nameList, partnerExercises, rowsFor, saveLocal } from "./together.js";
import { h, icon, isBackdropClick, plural, showError, toast } from "./ui.js";

/** Everyone's shared rows for a day, and where I stand: { rows, meId, mine, partners, invites }. */
export async function readLink(ctx, date) {
  const me = ctx.state.me;
  const known = new Set(ctx.state.users.map((u) => u.id));
  // Rows of people who were removed mean nothing anymore.
  const rows = (await ctx.store.getSharedDays(date)).filter((r) => known.has(r.user_id));
  const link = linkState(rows, me.id, loadLocal(me.id, date).hidden);
  return { rows, ...link, partners: link.partners.filter((id) => known.has(id)) };
}

export function namesOf(ctx, ids) {
  return ids.map((id) => ctx.state.users.find((u) => u.id === id)?.name).filter(Boolean);
}

/** The exercises in my workout for a day, done or planned. */
async function myExerciseIds(ctx, date) {
  const me = ctx.state.me;
  const workout = await ctx.store.getWorkoutByDate(me.id, date);
  return cleanIds([...(workout?.sets || []).map((s) => s.exercise_id), ...(loadPlan(me.id, date)?.exercises || []).map((e) => e.exercise_id)]);
}

/** Say who I train with on a day. An empty list stops training together. */
export async function setPartners(ctx, date, partnerIds) {
  const me = ctx.state.me;
  const ids = cleanIds(partnerIds).filter((id) => id !== me.id);
  const before = (await ctx.store.getSharedDays(date)).find((r) => r.user_id === me.id)?.with_ids || [];
  await ctx.store.setSharedDay(me.id, date, { with_ids: ids, exercise_ids: await myExerciseIds(ctx, date) });
  // Someone I stopped training with must not pop up as an invitation a second later, and
  // someone I now train with is no longer an invitation I turned down.
  const local = loadLocal(me.id, date);
  const hidden = cleanIds([...local.hidden, ...before]).filter((id) => !ids.includes(id));
  if (hidden.join() !== local.hidden.join()) saveLocal(me.id, date, { ...local, hidden });
}

/** "Not now" on an invitation: don't show it again today on this phone. */
export function hideInvite(ctx, date, userId) {
  const me = ctx.state.me;
  const local = loadLocal(me.id, date);
  saveLocal(me.id, date, { ...local, hidden: cleanIds([...local.hidden, userId]) });
}

/** Keep the list my partners read in step with what is on my screen. */
export function publishMine(ctx, date, link, exerciseIds) {
  if (!link.mine || !link.partners.length) return;
  const now = cleanIds(exerciseIds);
  if (now.join() === link.mine.exercise_ids.join()) return;
  link.mine.exercise_ids = now; // don't send it again while this one is on its way
  ctx.store.setSharedDay(ctx.state.me.id, date, { with_ids: link.mine.with_ids, exercise_ids: now }).catch(showError);
}

/** Nobody is linked: what the workout screen uses when the shared rows can't be read. */
export const NO_LINK = { rows: [], meId: null, mine: null, partners: [], invites: [] };

/**
 * One round of training together for a day: read where I stand and add what my partners
 * have, and I don't, to my plan. Run it from the workout screen's write queue, so two rounds
 * never overlap. Returns { link, workouts } with the partners' workouts of that day.
 */
export async function syncTogether(ctx, date) {
  const link = await readLink(ctx, date);
  if (!link.partners.length) return { link, workouts: [] };
  const workout = await ctx.store.getWorkoutByDate(ctx.state.me.id, date);
  const { workouts } = await pullFromPartners(ctx, date, link, workout);
  return { link, workouts };
}

/** The partners' logged sets of that day, by exercise: Map(exercise_id -> [{ name, sets }]). */
export function setsByExercise(ctx, workouts) {
  const out = new Map();
  for (const w of workouts) {
    const name = ctx.state.users.find((u) => u.id === w.user_id)?.name;
    if (!name) continue;
    for (const s of w.sets) {
      if (!out.has(s.exercise_id)) out.set(s.exercise_id, []);
      const list = out.get(s.exercise_id);
      let entry = list.find((x) => x.name === name);
      if (!entry) list.push((entry = { name, sets: [] }));
      entry.sets.push(s);
    }
  }
  return out;
}

/**
 * Add what my partners have, and I don't, to my plan for the day.
 * @param {object|null} workout  my workout of that day
 * @returns {Promise<{ added: number, workouts: object[] }>}  workouts = the partners' workouts of that day
 */
async function pullFromPartners(ctx, date, link, workout) {
  const { store, state } = ctx;
  const me = state.me;
  if (!link.partners.length) return { added: 0, workouts: [] };
  const workouts = (await Promise.all(link.partners.map((id) => store.getWorkoutByDate(id, date)))).filter(Boolean);
  const items = partnerExercises(link.partners, link.rows, workouts);
  if (items.some((it) => !state.exercises.some((e) => e.id === it.exercise_id))) await ctx.refreshExercises();

  const local = loadLocal(me.id, date);
  const present = [...(workout?.sets || []).map((s) => s.exercise_id), ...(loadPlan(me.id, date)?.exercises || []).map((e) => e.exercise_id)];
  const { add, seen } = freshFromPartners(items, { seen: local.seen, present, known: state.exercises.map((e) => e.id) });

  for (const it of add) {
    const exercise = state.exercises.find((e) => e.id === it.exercise_id);
    const last = await store.getLastSetsForExercise(me.id, it.exercise_id, date);
    updatePlan(me.id, date, (p) => addPlanned(p, it.exercise_id, rowsFor(exercise, last?.sets, it.sets).map(plannedSet)));
  }

  // The day's "with ..." label, for History. (It can only be removed once the link is stopped.)
  const partner = state.users.find((u) => u.id === link.partners[0]);
  if (partner && workout && !workout.partner_id) await store.updateWorkout(workout.id, { partner_id: partner.id });
  else if (partner && !workout && loadPlan(me.id, date)) updatePlan(me.id, date, (p) => (p.partner ??= { id: partner.id, name: partner.name }));
  if (seen.length !== local.seen.length) saveLocal(me.id, date, { ...loadLocal(me.id, date), seen });

  if (add.length) {
    const who = nameList(namesOf(ctx, cleanIds(add.map((it) => it.user_id))));
    const name = state.exercises.find((e) => e.id === add[0].exercise_id)?.name;
    toast(add.length === 1 ? `${who} added ${name}` : `Added ${plural(add.length, "exercise")} from ${who}`, "info");
  }
  return { added: add.length, workouts };
}

/** "Mk is training with you today" with Join and Not now. */
export function inviteCard(ctx, userId, { onJoin, onHide }) {
  const user = ctx.state.users.find((u) => u.id === userId);
  if (!user) return null;
  const busy = (fn) => async (e) => {
    const buttons = e.currentTarget.parentElement.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      await fn();
    } catch (err) {
      showError(err);
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  return h(
    "section",
    { class: "card live-card invite-card", "aria-label": `${user.name} wants to train together` },
    h(
      "div",
      { class: "live-top" },
      avatar(user),
      h(
        "div",
        { class: "grow" },
        h("p", { class: "live-name", text: `${user.name} is training with you today` }),
        h("p", { class: "small live-sub", text: "Join, and exercises either of you adds show up for both." }),
      ),
    ),
    h(
      "div",
      { class: "invite-actions" },
      h("button", { type: "button", class: "btn primary", text: "Join", onclick: busy(onJoin) }),
      h("button", { type: "button", class: "btn", text: "Not now", onclick: busy(onHide) }),
    ),
  );
}

/**
 * The sheet to pick who to train with on a day, or to stop.
 * Resolves with the new partner ids, or null when it was closed without a change.
 */
export function openTogetherSheet(ctx, date, link) {
  return new Promise((resolve) => {
    const me = ctx.state.me;
    const others = ctx.state.users.filter((u) => u.id !== me.id);
    const picked = new Set(link.partners.length ? link.partners : link.invites);
    const linked = link.partners.length > 0;
    let result = null;

    const save = h("button", { type: "button", class: "btn primary block" });
    const paint = () => {
      save.disabled = !picked.size || (linked && [...picked].sort().join() === [...link.partners].sort().join());
      save.textContent = picked.size ? `${linked ? "Save" : "Start"}: train with ${nameList(namesOf(ctx, [...picked]))}` : "Pick who you're training with";
    };
    const finish = async (ids, btn) => {
      btn.disabled = true;
      try {
        await setPartners(ctx, date, ids);
        result = ids;
        dlg.close();
      } catch (err) {
        showError(err);
        btn.disabled = false;
      }
    };
    save.addEventListener("click", () => finish([...picked], save));

    const dlg = h(
      "dialog",
      { class: "sheet together-sheet", "aria-label": "Train together" },
      h(
        "div",
        { class: "sheet-head" },
        h("h2", { text: "Train together" }),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => dlg.close() }, icon("close")),
      ),
      h("p", { class: "small together-how", text: "Exercises either of you adds show up for the other, ready to check off with your own weights. You each log your own sets." }),
      others.length
        ? h(
            "div",
            { class: "who-list together-list", role: "group", "aria-label": "Who are you training with?" },
            others.map((u) =>
              h("button", {
                type: "button",
                class: `who-btn${picked.has(u.id) ? " current" : ""}`,
                "aria-pressed": String(picked.has(u.id)),
                text: u.name,
                onclick: (e) => {
                  if (picked.has(u.id)) picked.delete(u.id);
                  else picked.add(u.id);
                  e.currentTarget.classList.toggle("current", picked.has(u.id));
                  e.currentTarget.setAttribute("aria-pressed", String(picked.has(u.id)));
                  paint();
                },
              }),
            ),
          )
        : h("p", { class: "muted", text: "No one else uses the app yet. Share the link with a friend first." }),
      others.length ? save : null,
      linked
        ? h("button", { type: "button", class: "btn block together-stop", text: "Stop training together", onclick: (e) => finish([], e.currentTarget) })
        : null,
      linked ? h("p", { class: "small muted together-how", text: "Stopping keeps everything already in your workout. New exercises just stop arriving." }) : null,
    );
    paint();
    dlg.addEventListener("click", (e) => {
      if (isBackdropClick(e, dlg)) dlg.close();
    });
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(result);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}
