// Changing an exercise for everyone: the "Edit exercise" sheet and "Merge into…".
// Both are opened from the how-to sheet (js/detail.js).

import { isCardio } from "./cardio.js";
import { exerciseForm } from "./exercise-form.js";
import { forgetMachineNotes } from "./machine-notes.js";
import { findDuplicates, matchesSearch } from "./muscle-suggest.js";
import { repointPlans } from "./plan.js";
import { confirmDialog, equipBadge, h, icon, isBackdropClick, plural, showError, toast } from "./ui.js";

const label = (ex) => `“${ex.name}” (${ex.equipment})`;

function sheet(title, className, ...children) {
  const dlg = h(
    "dialog",
    { class: `sheet ${className}`, "aria-label": title },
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
  return dlg;
}

/** Everything loaded before an edit or merge may show the old exercise. */
async function reload(ctx) {
  ctx.state.exercisesVersion = (ctx.state.exercisesVersion || 0) + 1;
  forgetMachineNotes();
  try {
    await ctx.refreshExercises();
  } catch (err) {
    showError(err); // the change itself was saved
  }
}

/** Edit an exercise. Resolves to { exercise } (edited), { merged: exercise } or null (nothing changed). */
export function editExercise(ctx, ex) {
  return new Promise((resolve) => {
    let result = null;
    const form = exerciseForm({ exercises: () => ctx.state.exercises, editing: ex });
    const saveBtn = h("button", { type: "submit", class: "btn primary block", text: "Save changes" });
    const dlg = sheet(
      "Edit exercise",
      "edit-ex",
      h("p", { class: "hint", text: "This changes the exercise for everyone. Logged sets stay as they are." }),
      h(
        "form",
        {
          class: "new-ex plain",
          onsubmit: async (e) => {
            e.preventDefault();
            const values = form.read();
            if (!values.name) return form.nameIn.focus();
            saveBtn.disabled = true;
            try {
              const exercise = await ctx.store.updateExercise(ex.id, values);
              await reload(ctx);
              result = { exercise };
              dlg.close();
            } catch (err) {
              if (err.code === "duplicate-exercise") await offerMerge(values);
              else showError(err);
            } finally {
              saveBtn.disabled = false;
            }
          },
        },
        ...form.fields,
        saveBtn,
      ),
    );
    /** The new name is taken: that usually means these two are the same exercise. */
    async function offerMerge(values) {
      await ctx.refreshExercises().catch(() => {});
      const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const other = ctx.state.exercises.find((e) => e.id !== ex.id && same(e.name, values.name) && e.equipment === values.equipment);
      if (!other || isCardio(other) !== isCardio(ex)) {
        return toast(`“${values.name}” (${values.equipment}) already exists. Pick another name.`);
      }
      const merged = await confirmMerge(ctx, ex, other, `There is already an exercise called ${label(other)}. If they are the same thing, merge them. `);
      if (!merged) return;
      result = { merged };
      dlg.close();
    }
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(result);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** Choose the exercise to keep, confirm, merge. Resolves to the kept exercise, or null. */
export function mergeExercise(ctx, ex) {
  return new Promise((resolve) => {
    let kept = null;
    const others = ctx.state.exercises.filter((e) => e.id !== ex.id && isCardio(e) === isCardio(ex));
    const likely = new Set(findDuplicates(ex.name, null, others, ex.kind));
    const sorted = [...likely, ...others.filter((e) => !likely.has(e))];
    const list = h("div", { class: "picker-list" });
    const search = h("input", {
      type: "search",
      class: "picker-search",
      placeholder: "Search the exercise to keep",
      "aria-label": "Search the exercise to keep",
      autocomplete: "off",
      enterkeyhint: "search",
      oninput: () => paint(),
    });
    function paint() {
      const found = sorted.filter((e) => matchesSearch(`${e.name} ${e.equipment} ${e.muscle_group}`, search.value));
      list.replaceChildren(
        ...(found.length
          ? found.map((e) =>
              h(
                "div",
                { class: "picker-row" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "picker-item",
                    onclick: async () => {
                      kept = await confirmMerge(ctx, ex, e);
                      if (kept) dlg.close();
                    },
                  },
                  h("span", { class: "ex-name", text: e.name }),
                  equipBadge(e.equipment),
                  likely.has(e) ? h("span", { class: "muted small push", text: "similar name" }) : null,
                ),
              ),
            )
          : [h("p", { class: "muted pad", text: "No matches." })]),
      );
    }
    const dlg = sheet(
      "Merge into…",
      "picker",
      h("p", { class: "small", text: `Is ${label(ex)} in the list twice? Pick the one to keep. All sets move there.` }),
      search,
      list,
    );
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(kept);
    });
    paint();
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** Ask, then merge. Resolves to the kept exercise, or null when cancelled or failed. */
async function confirmMerge(ctx, from, into, intro = "") {
  try {
    const n = await ctx.store.countExerciseSets(from.id);
    const moves = n ? `${plural(n, "logged set")} ${n === 1 ? "moves" : "move"} to ${label(into)}` : "It has no logged sets";
    const ok = await confirmDialog(
      `${intro}Merge ${label(from)} into ${label(into)}? ${moves}, and ${label(from)} is deleted. This affects everyone and can't be undone.`,
      { okLabel: "Merge" },
    );
    if (!ok) return null;
    const { moved } = await ctx.store.mergeExercises(from.id, into.id);
    repointPlans(from.id, into.id);
    if (ctx.state.progressExerciseId === from.id) ctx.state.progressExerciseId = into.id;
    await reload(ctx);
    toast(`Merged. ${plural(moved, "set")} moved to ${into.name}.`, "info");
    return ctx.state.exercises.find((e) => e.id === into.id) || into;
  } catch (err) {
    showError(err);
    return null;
  }
}
