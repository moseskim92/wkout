// Searchable exercise picker (modal dialog) with an inline "New exercise" form.
// When the search finds little, matching entries of the bundled exercise library are offered too.
// Resolves to the chosen/created exercise, or null when dismissed.

import { openExerciseDetail } from "./detail.js";
import { isCardio } from "./cardio.js";
import { exerciseForm } from "./exercise-form.js";
import { CARDIO_EQUIPMENT, EQUIPMENT, MUSCLE_GROUPS, musclesFor } from "./exercises-seed.js";
import { findDuplicates, matchesSearch, searchLibrary } from "./muscle-suggest.js";
import { segmented } from "./parts.js";
import { equipBadge, h, icon, isBackdropClick, showError } from "./ui.js";

const KINDS = [
  { value: "strength", label: "Strength" },
  { value: "cardio", label: "Cardio" },
];

const FEW = 5; // with fewer matches than this, the library is shown as well
const MAX_LIBRARY = 15;

export function pickExercise(ctx) {
  const { store, state } = ctx;
  return new Promise((resolve) => {
    let chosen = null;
    let edited = false; // an exercise was edited or merged from its how-to sheet
    const choose = (ex) => {
      chosen = ex;
      dlg.close();
    };
    const filters = { q: "", equipment: null, muscle: null };
    let kind = "strength";
    const equipmentFor = () => (kind === "cardio" ? CARDIO_EQUIPMENT : EQUIPMENT);

    const search = h("input", {
      type: "search",
      class: "picker-search",
      placeholder: "Search exercises",
      "aria-label": "Search exercises",
      autocomplete: "off",
      enterkeyhint: "search",
    });
    const list = h("div", { class: "picker-list" });

    const chipRow = (values, key, label) => {
      const row = h("div", { class: "chips scroll-row", role: "group", "aria-label": label });
      const paint = () => {
        for (const b of row.children) {
          const on = filters[key] === b.dataset.value;
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", String(on));
        }
      };
      for (const v of values) {
        row.appendChild(
          h("button", {
            type: "button",
            class: "chip",
            dataset: { value: v },
            text: v,
            "aria-pressed": "false",
            onclick: () => {
              filters[key] = filters[key] === v ? null : v;
              paint();
              renderList();
            },
          }),
        );
      }
      return row;
    };

    // ---- new exercise form ----
    const form = exerciseForm({ exercises: () => state.exercises, onChange: () => paintNudge() });
    // "You may already have this one", while typing.
    const nudge = h("div", { class: "dup-nudge", role: "status", hidden: true });
    let nudged = "";
    function paintNudge() {
      const found = findDuplicates(form.read().name, form.chosenEquipment(), state.exercises, kind).slice(0, 3);
      const key = found.map((ex) => ex.id).join();
      if (key === nudged) return; // unchanged: don't have it read out again
      nudged = key;
      nudge.hidden = !found.length;
      nudge.replaceChildren(
        h("p", { class: "small", text: "Already in the list. Is it one of these?" }),
        ...found.map((ex) =>
          h(
            "div",
            { class: "row gap" },
            h("span", { class: "ex-label grow" }, h("span", { class: "ex-name", text: ex.name }), equipBadge(ex.equipment)),
            h("button", { type: "button", class: "btn small", text: "Use this", "aria-label": `Use ${ex.name} (${ex.equipment})`, onclick: () => choose(ex) }),
          ),
        ),
      );
    }

    const createBtn = h("button", { type: "submit", class: "btn primary", text: "Create & add" });
    const newTitle = h("h3", { class: "section-title" });
    const newForm = h(
      "form",
      {
        class: "new-ex",
        hidden: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const values = form.read();
          if (!values.name) return form.nameIn.focus();
          createBtn.disabled = true;
          try {
            await create(values);
          } catch (err) {
            if (err.code === "duplicate-exercise") {
              await ctx.refreshExercises().catch(() => {}); // a friend may have just added it
              paintNudge();
              renderList();
            }
            showError(err);
          } finally {
            createBtn.disabled = false;
          }
        },
      },
      newTitle,
      form.fields[0],
      nudge,
      ...form.fields.slice(1),
      createBtn,
    );
    async function create(values) {
      const ex = await store.createExercise({ ...values, kind, created_by: state.me?.id || null });
      await ctx.refreshExercises();
      choose(ex);
    }
    const toggleNew = h("button", {
      type: "button",
      class: "btn ghost",
      onclick: () => {
        newForm.hidden = !newForm.hidden;
        if (!newForm.hidden) {
          form.reset({
            name: filters.q.trim().replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()),
            equipment: filters.equipment,
            muscle_group: filters.muscle,
          });
          form.nameIn.focus();
          newForm.scrollIntoView({ block: "nearest" });
        }
      },
    });

    // Strength | Cardio decides the list, the filters and what "new exercise" creates.
    const kindSlot = h("div");
    const filterSlot = h("div", { class: "picker-filters" });
    function setKind(next) {
      kind = next;
      filters.equipment = filters.muscle = null;
      kindSlot.replaceChildren(segmented("Kind of exercise", KINDS, kind, setKind));
      filterSlot.replaceChildren(
        chipRow(equipmentFor(), "equipment", "Filter by equipment"),
        ...(kind === "cardio" ? [] : [chipRow(MUSCLE_GROUPS, "muscle", "Filter by muscle group")]),
      );
      form.setKind(kind);
      toggleNew.textContent = kind === "cardio" ? "+ New cardio activity" : "+ New exercise";
      newTitle.textContent = kind === "cardio" ? "New cardio activity" : "New exercise";
      renderList();
    }

    const matches = (wanted) => {
      return state.exercises.filter((ex) => {
        if (isCardio(ex) !== (wanted === "cardio")) return false;
        if (filters.equipment && ex.equipment !== filters.equipment) return false;
        if (filters.muscle && ex.muscle_group !== filters.muscle) return false;
        return matchesSearch(`${ex.name} ${ex.equipment} ${ex.muscle_group} ${musclesFor(ex).primary.join(" ")}`, filters.q);
      });
    };

    /** Ready-made exercises that aren't in the list yet. One tap adds them, muscles included. */
    function librarySection(shown) {
      if (kind === "cardio" || shown >= FEW) return [];
      const found = searchLibrary(filters.q, state.exercises, { equipment: filters.equipment, muscle_group: filters.muscle });
      if (!found.length) return [];
      return [
        h("h3", { class: "section-title library-title", text: "From the library" }),
        ...found.slice(0, MAX_LIBRARY).map((entry) =>
          h(
            "div",
            { class: "picker-row" },
            h(
              "button",
              { type: "button", class: "picker-item", "aria-label": `Add ${entry.name} (${entry.equipment}) from the library`, onclick: (e) => addFromLibrary(entry, e.currentTarget) },
              h("span", { class: "ex-name", text: entry.name }),
              equipBadge(entry.equipment),
              h("span", { class: "muted small push", text: entry.muscles.join(", ") }),
            ),
          ),
        ),
        found.length > MAX_LIBRARY ? h("p", { class: "muted small pad", text: `${found.length - MAX_LIBRARY} more. Keep typing to narrow it down.` }) : "",
      ];
    }
    async function addFromLibrary({ name, equipment, muscle_group, muscles }, button) {
      button.disabled = true;
      try {
        await create({ name, equipment, muscle_group, muscles });
      } catch (err) {
        button.disabled = false;
        if (err.code !== "duplicate-exercise") return showError(err);
        // A friend added it since this list was loaded: use theirs.
        await ctx.refreshExercises().catch(() => {});
        const there = state.exercises.find((ex) => ex.name.toLowerCase() === name.toLowerCase() && ex.equipment === equipment);
        if (there) choose(there);
        else showError(err);
      }
    }

    function renderList() {
      const items = matches(kind);
      const extra = librarySection(items.length);
      if (!items.length) {
        const other = KINDS.find((k) => k.value !== kind);
        const elsewhere = filters.q.trim() && !filters.equipment && !filters.muscle ? matches(other.value).length : 0;
        list.replaceChildren(
          h("p", {
            class: "muted pad",
            text: extra.length ? "Not in your list yet. Add one from the library, or create your own." : `No matches. Create it with “${toggleNew.textContent}”.`,
          }),
          elsewhere
            ? h("button", { type: "button", class: "btn small", text: `Look in ${other.label} (${elsewhere})`, onclick: () => setKind(other.value) })
            : "",
          ...extra,
        );
        return;
      }
      list.replaceChildren(
        ...items.map((ex) =>
          h(
            "div",
            { class: "picker-row" },
            h(
              "button",
              {
                type: "button",
                class: "picker-item",
                onclick: () => choose(ex),
              },
              h("span", { class: "ex-name", text: ex.name }),
              equipBadge(ex.equipment),
              kind === "cardio" ? null : h("span", { class: "muted small push", text: ex.muscle_group }),
            ),
            h(
              "button",
              {
                type: "button",
                class: "icon-btn picker-info",
                "aria-label": `How to do ${ex.name} (${ex.equipment})`,
                title: "How to do it",
                onclick: () =>
                  openExerciseDetail(ex, {
                    onChange: () => {
                      edited = true;
                      renderList();
                    },
                  }),
              },
              icon("info"),
            ),
          ),
        ),
        ...extra,
      );
    }

    search.addEventListener("input", () => {
      filters.q = search.value;
      renderList();
    });

    const dlg = h(
      "dialog",
      { class: "sheet picker", "aria-label": "Add exercise" },
      h(
        "div",
        { class: "picker-head" },
        h("h2", { text: "Add exercise" }),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => dlg.close() }, icon("close")),
      ),
      kindSlot,
      search,
      filterSlot,
      list,
      h("div", { class: "picker-foot" }, toggleNew),
      newForm,
    );
    dlg.addEventListener("click", (e) => {
      if (isBackdropClick(e, dlg)) dlg.close();
    });
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(chosen);
      // The view behind may show the old name; with a choice made it is about to be redrawn anyway.
      if (edited && !chosen) ctx.rerender();
    });

    setKind("strength");
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}
