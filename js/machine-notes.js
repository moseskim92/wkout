// Machine settings: one short note per person per exercise ("Seat 4, pin 7, long handle").
// Shown and edited in place on the exercise's card in a workout and in the how-to sheet.

import { h, icon, showError } from "./ui.js";

let cache = null; // { userId, promise } while the app is open

/** Fetch again next time (called when the workout screen opens, and after a merge). */
export function forgetMachineNotes() {
  cache = null;
}

/**
 * My notes as a Map of exercise id -> note, or null when they can't be read (then the note
 * is left out of the page, rather than offering an empty one to write over it).
 */
export function loadMachineNotes(ctx) {
  const userId = ctx.state.me.id;
  if (cache?.userId !== userId) {
    const promise = ctx.store
      .getExerciseSettings(userId)
      .then((rows) => new Map(rows.map((r) => [r.exercise_id, r.note])))
      .catch((err) => {
        console.warn("Could not load machine settings", err);
        cache = null;
        return null;
      });
    cache = { userId, promise };
  }
  return cache.promise;
}

/** The note as a button that turns into a text field. `notes` is the Map from loadMachineNotes(). */
export function machineNote(ctx, notes, ex, { onSaved } = {}) {
  const slot = h("div", { class: "machine-note" });

  function show() {
    const note = notes.get(ex.id);
    slot.replaceChildren(
      note
        ? h(
            "button",
            { type: "button", class: "machine-note-btn", "aria-label": `Machine settings: ${note}. Tap to change`, onclick: edit },
            icon("sliders"),
            h("span", { text: note }),
          )
        : h("button", { type: "button", class: "link-btn muted small", "aria-label": `Add machine settings for ${ex.name}`, text: "+ Machine settings", onclick: edit }),
    );
  }

  function edit() {
    const input = h("input", {
      type: "text",
      maxlength: 120,
      value: notes.get(ex.id) || "",
      placeholder: "Seat 4, pin 7, long handle",
      "aria-label": `Machine settings for ${ex.name}`,
      autocomplete: "off",
      enterkeyhint: "done",
      onkeydown: (e) => e.key === "Enter" && e.target.blur(),
    });
    input.addEventListener("blur", () => save(input.value.trim()), { once: true });
    slot.replaceChildren(input);
    input.focus();
  }

  async function save(note) {
    const before = notes.get(ex.id) || "";
    const put = (text) => (text ? notes.set(ex.id, text) : notes.delete(ex.id));
    put(note);
    show();
    if (note === before) return;
    try {
      await ctx.store.setExerciseSetting(ctx.state.me.id, ex.id, note);
      onSaved?.();
    } catch (err) {
      put(before);
      show();
      showError(err);
    }
  }

  show();
  return slot;
}
