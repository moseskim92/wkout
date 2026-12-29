// Copy a workout, step 1: pick one, from friends or from my own history.
// Tapping a workout opens the review screen (copy-review.js).

import { friendsTraining, screenHeader, segmented, trainingCard, workoutRow } from "../parts.js";
import { h, parseISODate, todayISO } from "../ui.js";

const RECENT_DAYS = 14;
const MIN_ROWS = 10; // show at least this many, however old
const MAX_RESULTS = 50;

// Kept while the app is open, so going back from the review returns to the same list.
let source = "friends"; // or "mine"
let query = "";

export async function render(root, ctx) {
  const { store, state } = ctx;
  const all = (await store.getWorkouts({})).filter((w) => w.sets.length);
  if (!ctx.alive()) return;
  const mine = all.filter((w) => w.user_id === state.me.id);
  const friends = all.filter((w) => w.user_id !== state.me.id);
  const open = (w) => ctx.go("review", { workout: w, back: "copy" });

  const results = h("div", { class: "copy-results" });
  const paint = () => {
    const pool = source === "friends" ? friends : mine;
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const live = source === "friends" && !terms.length ? friendsTraining(friends, state.me.id) : [];
    const liveIds = new Set(live.map((x) => x.workout.id));
    const matching = pool.filter((w) => !liveIds.has(w.id) && terms.every((t) => haystack(w).includes(t)));
    const shown = terms.length ? matching.slice(0, MAX_RESULTS) : matching.filter((w, i) => i < MIN_ROWS || daysAgo(w.date) <= RECENT_DAYS);

    let note = "";
    if (!pool.length) note = source === "friends" ? "None of your friends have logged anything yet." : "You haven't logged anything yet.";
    else if (!matching.length && !live.length) note = "No workouts match that search.";
    else if (shown.length < matching.length) note = terms.length ? `Showing the newest ${MAX_RESULTS}.` : "Showing recent workouts. Search to go further back.";

    results.replaceChildren(
      ...(live.length ? [h("h3", { class: "section-title", text: "Training now" }), ...live.map((x) => trainingCard(x, open))] : []),
      ...(shown.length
        ? [
            h("h3", { class: "section-title", text: terms.length ? "Results" : "Recent" }),
            h("div", { class: "card nav-list" }, shown.map((w) => workoutRow(w, { showName: source === "friends", onclick: () => open(w) }))),
          ]
        : []),
      note ? h("p", { class: "muted small center", text: note }) : "",
    );
  };

  const search = h("input", {
    type: "search",
    class: "picker-search",
    placeholder: "Search a person or exercise",
    "aria-label": "Search a person or exercise",
    autocomplete: "off",
    enterkeyhint: "search",
    value: query,
    oninput: (e) => {
      query = e.target.value;
      paint();
    },
  });
  const sourceSlot = h("div");
  const paintSource = () =>
    sourceSlot.replaceChildren(
      segmented(
        "Whose workouts",
        [
          { value: "friends", label: "Friends" },
          { value: "mine", label: "My history" },
        ],
        source,
        (next) => {
          source = next;
          paintSource();
          paint();
        },
      ),
    );

  paintSource();
  paint();
  root.replaceChildren(
    screenHeader({ title: "Copy a workout", backLabel: "Back", onBack: () => ctx.go(state.tab) }),
    h("div", { class: "copy-controls" }, search, sourceSlot),
    results,
  );
}

function haystack(w) {
  const names = w.sets.map((s) => `${s.exercise?.name || ""} ${s.exercise?.equipment || ""}`);
  return [w.user?.name, ...w.tags, ...names].join(" ").toLowerCase();
}

function daysAgo(iso) {
  return Math.round((parseISODate(todayISO()) - parseISODate(iso)) / 86400000);
}
