// Searchable exercise picker (modal dialog) with an inline "New exercise" form.
// Resolves to the chosen/created exercise, or null when dismissed.

import { bodyMap } from "./bodymap.js";
import { openExerciseDetail } from "./detail.js";
import { isCardio } from "./cardio.js";
import { CARDIO_EQUIPMENT, EQUIPMENT, MUSCLE_GROUPS, MUSCLES, musclesFor } from "./exercises-seed.js";
import { segmented } from "./parts.js";
import { cap, equipBadge, h, icon, isBackdropClick, showError } from "./ui.js";

const KINDS = [
  { value: "strength", label: "Strength" },
  { value: "cardio", label: "Cardio" },
];

export function pickExercise(ctx) {
  const { store, state } = ctx;
  return new Promise((resolve) => {
    let chosen = null;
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
    const nameIn = h("input", { type: "text", placeholder: "Exercise name", maxlength: 60, "aria-label": "Exercise name" });
    const equipSel = h("select", { "aria-label": "Equipment" });
    const muscleSel = h(
      "select",
      { "aria-label": "Muscle group" },
      MUSCLE_GROUPS.map((m) => h("option", { value: m, text: cap(m) })),
    );
    // Muscles: chips and a tappable body map, kept in sync.
    const picked = new Set();
    const mapSlot = h("div", { class: "muscle-map" });
    const muscleChips = h("div", { class: "chips", role: "group", "aria-label": "Muscles worked" });
    const toggleMuscle = (m) => {
      if (picked.has(m)) picked.delete(m);
      else picked.add(m);
      paintMuscles();
    };
    for (const m of MUSCLES) {
      muscleChips.appendChild(
        h("button", {
          type: "button",
          class: "chip",
          dataset: { value: m },
          "aria-pressed": "false",
          text: m,
          onclick: () => toggleMuscle(m),
        }),
      );
    }
    function paintMuscles() {
      for (const b of muscleChips.children) {
        const on = picked.has(b.dataset.value);
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      }
      mapSlot.replaceChildren(
        bodyMap({ primary: [...picked], size: "md", onToggle: toggleMuscle, label: "Tap muscles to select them" }),
      );
    }
    paintMuscles();

    const createBtn = h("button", { type: "submit", class: "btn primary", text: "Create & add" });
    const newTitle = h("h3", { class: "section-title" });
    const newForm = h(
      "form",
      {
        class: "new-ex",
        hidden: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const name = nameIn.value.trim();
          if (!name) return nameIn.focus();
          createBtn.disabled = true;
          try {
            const ex = await store.createExercise({
              name,
              equipment: equipSel.value,
              muscle_group: kind === "cardio" ? "other" : muscleSel.value,
              kind,
              muscles: MUSCLES.filter((m) => picked.has(m)),
              created_by: state.me?.id || null,
            });
            await ctx.refreshExercises();
            chosen = ex;
            dlg.close();
          } catch (err) {
            showError(err);
          } finally {
            createBtn.disabled = false;
          }
        },
      },
      newTitle,
      nameIn,
      h("div", { class: "row gap" }, equipSel, muscleSel),
      h("p", { class: "hint", text: "Same movement on different equipment = a separate exercise." }),
      h("span", { class: "field-label", text: "Muscles worked (tap the map or the names)" }),
      h("div", { class: "muscle-pick" }, mapSlot, muscleChips),
      createBtn,
    );
    const toggleNew = h("button", {
      type: "button",
      class: "btn ghost",
      onclick: () => {
        newForm.hidden = !newForm.hidden;
        if (!newForm.hidden) {
          if (filters.q) nameIn.value = filters.q.replace(/\b\w/g, (c) => c.toUpperCase());
          if (filters.equipment) equipSel.value = filters.equipment;
          if (filters.muscle) muscleSel.value = filters.muscle;
          nameIn.focus();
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
      equipSel.replaceChildren(...equipmentFor().map((e) => h("option", { value: e, text: cap(e) })));
      muscleSel.hidden = kind === "cardio";
      toggleNew.textContent = kind === "cardio" ? "+ New cardio activity" : "+ New exercise";
      newTitle.textContent = kind === "cardio" ? "New cardio activity" : "New exercise";
      renderList();
    }

    const matches = (wanted) => {
      const terms = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return state.exercises.filter((ex) => {
        if (isCardio(ex) !== (wanted === "cardio")) return false;
        if (filters.equipment && ex.equipment !== filters.equipment) return false;
        if (filters.muscle && ex.muscle_group !== filters.muscle) return false;
        const hay = `${ex.name} ${ex.equipment} ${ex.muscle_group} ${musclesFor(ex).primary.join(" ")}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    };

    function renderList() {
      const items = matches(kind);
      if (!items.length) {
        const other = KINDS.find((k) => k.value !== kind);
        const elsewhere = filters.q.trim() && !filters.equipment && !filters.muscle ? matches(other.value).length : 0;
        list.replaceChildren(
          h("p", { class: "muted pad", text: `No matches. Create it with “${toggleNew.textContent}”.` }),
          elsewhere
            ? h("button", { type: "button", class: "btn small", text: `Look in ${other.label} (${elsewhere})`, onclick: () => setKind(other.value) })
            : "",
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
                onclick: () => {
                  chosen = ex;
                  dlg.close();
                },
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
                onclick: () => openExerciseDetail(ex),
              },
              icon("info"),
            ),
          ),
        ),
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
    });

    setKind("strength");
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}
