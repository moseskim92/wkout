// The fields that describe an exercise (name, equipment, muscle group, muscles), shared by
// "New exercise" in the picker and by "Edit exercise".
//
// A new exercise gets its muscles, group and equipment suggested from the name while it is
// typed, until someone changes them by hand. When editing, the suggestion is only offered.

import { bodyMap } from "./bodymap.js";
import { CARDIO_EQUIPMENT, EQUIPMENT, MUSCLE_GROUPS, MUSCLES, musclesFor } from "./exercises-seed.js";
import { equipmentFromName, groupForMuscles, suggestFor } from "./muscle-suggest.js";
import { cap, h } from "./ui.js";

/**
 * @param {{ exercises: () => object[], editing?: object|null, onChange?: () => void }} options
 *   exercises: the current list; editing: the exercise being edited, or null for a new one
 */
export function exerciseForm({ exercises, editing = null, onChange = () => {} }) {
  let kind = editing?.kind || "strength";
  const picked = new Set();
  let defaults = {}; // from the picker's filters: { equipment, muscle_group }
  let touched = {}; // changed by hand: { muscles, group, equipment }
  let suggestedGroup = null;

  const nameIn = h("input", { type: "text", placeholder: "Exercise name", maxlength: 60, "aria-label": "Exercise name", autocomplete: "off" });
  const equipSel = h("select", { "aria-label": "Equipment" });
  const groupSel = h(
    "select",
    { "aria-label": "Muscle group" },
    MUSCLE_GROUPS.map((m) => h("option", { value: m, text: cap(m) })),
  );
  const note = h("p", { class: "hint suggest-note", role: "status" });
  const sameSel = h("select", { "aria-label": "Copy the muscles of another exercise" });

  // Muscles: chips and a tappable body map, kept in sync.
  const mapSlot = h("div", { class: "muscle-map" });
  const muscleChips = h(
    "div",
    { class: "chips", role: "group", "aria-label": "Muscles worked" },
    MUSCLES.map((m) => h("button", { type: "button", class: "chip", dataset: { value: m }, "aria-pressed": "false", text: m, onclick: () => toggleMuscle(m) })),
  );

  function toggleMuscle(m) {
    if (picked.has(m)) picked.delete(m);
    else picked.add(m);
    touched.muscles = true;
    // No group known yet: follow the muscles, so it doesn't have to be looked up either.
    if (!editing && !touched.group && !suggestedGroup && !defaults.muscle_group) groupSel.value = groupForMuscles([...picked]);
    sameSel.value = "";
    paint();
    suggest();
  }

  function setMuscles(list) {
    picked.clear();
    for (const m of list) picked.add(m);
    paint();
  }

  function paint() {
    for (const b of muscleChips.children) {
      const on = picked.has(b.dataset.value);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    mapSlot.replaceChildren(bodyMap({ primary: [...picked], size: "md", onToggle: toggleMuscle, label: "Tap muscles to select them" }));
  }

  const say = (...parts) => {
    // Only touch the page when the text changes, so screen readers don't repeat it per letter.
    const next = h("span", {}, parts);
    if (next.textContent !== note.textContent) note.replaceChildren(...next.childNodes);
  };

  function suggest() {
    const found = suggestFor(nameIn.value, { kind, exercises: exercises() });
    if (editing) {
      const differs = found && [...found.muscles].sort().join() !== [...picked].sort().join();
      if (!differs) return say();
      return say(
        `The name suggests ${found.muscles.join(", ")}. `,
        h("button", {
          type: "button",
          class: "link-btn",
          text: "Use that",
          onclick: () => {
            setMuscles(found.muscles);
            groupSel.value = found.muscle_group;
            suggest();
          },
        }),
      );
    }
    if (!touched.equipment) equipSel.value = equipmentFromName(nameIn.value, kind) || defaults.equipment || equipSel.options[0].value;
    if (touched.muscles) return say(sameSel.value ? "Copied. Change it if it's not quite the same." : "");
    suggestedGroup = found?.muscle_group || null;
    setMuscles(found?.muscles || []);
    groupSel.value = found?.muscle_group || defaults.muscle_group || "other";
    say(found ? "Suggested from the name. Change it if it's wrong." : "");
  }

  function fillSelects() {
    const options = kind === "cardio" ? CARDIO_EQUIPMENT : EQUIPMENT;
    equipSel.replaceChildren(...options.map((e) => h("option", { value: e, text: cap(e) })));
    groupSel.hidden = kind === "cardio";
    fillSame();
  }
  function fillSame() {
    const others = exercises().filter((ex) => (ex.kind === "cardio") === (kind === "cardio") && ex.id !== editing?.id && musclesFor(ex).primary.length);
    sameSel.replaceChildren(
      h("option", { value: "", text: "Not sure? Same muscles as…" }),
      ...others.map((ex) => h("option", { value: ex.id, text: `${ex.name} (${ex.equipment})` })),
    );
  }

  nameIn.addEventListener("input", () => {
    suggest();
    onChange();
  });
  equipSel.addEventListener("change", () => {
    touched.equipment = true;
    onChange();
  });
  groupSel.addEventListener("change", () => {
    touched.group = touched.muscles = true;
    suggest();
  });
  sameSel.addEventListener("change", () => {
    const ex = exercises().find((e) => e.id === sameSel.value);
    if (!ex) return;
    touched.group = touched.muscles = true;
    setMuscles(musclesFor(ex).primary);
    groupSel.value = ex.muscle_group;
    suggest();
  });

  fillSelects();
  if (editing) {
    nameIn.value = editing.name;
    equipSel.value = editing.equipment;
    groupSel.value = editing.muscle_group;
    setMuscles(musclesFor(editing).primary);
    suggest();
  } else paint();

  return {
    nameIn,
    fields: [
      nameIn,
      h("div", { class: "row gap" }, equipSel, groupSel),
      h("p", { class: "hint", text: "Same movement on different equipment = a separate exercise." }),
      note,
      sameSel,
      h("span", { class: "field-label", text: "Muscles worked (tap the map or the names)" }),
      h("div", { class: "muscle-pick" }, mapSlot, muscleChips),
    ],
    /** Start over with a name and the picker's filters as defaults. */
    reset({ name = "", equipment = null, muscle_group = null } = {}) {
      defaults = { equipment, muscle_group };
      touched = {};
      nameIn.value = name;
      fillSame();
      suggest();
      onChange();
    },
    setKind(next) {
      kind = next;
      defaults = {};
      touched = {};
      fillSelects();
      suggest();
      onChange();
    },
    /** The equipment if it was chosen (by hand, by filter), or null while it is only the default. */
    chosenEquipment: () => (touched.equipment ? equipSel.value : defaults.equipment || null),
    read: () => ({
      name: nameIn.value.trim(),
      equipment: equipSel.value,
      muscle_group: kind === "cardio" ? "other" : groupSel.value,
      muscles: MUSCLES.filter((m) => picked.has(m)),
    }),
  };
}
