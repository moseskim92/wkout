// App shell: boot, "who are you?" screen, tab routing, refetch on focus.

import { connectDetail } from "./detail.js";
import { createStore, isLocalForced } from "./store.js";
import { registerWorker, syncChip, watchSync } from "./sync.js";
import { h, showError, toast, todayISO } from "./ui.js";
import { openUserMenu } from "./user-menu.js";
import * as todayView from "./views/today.js";
import * as historyView from "./views/history.js";
import * as progressView from "./views/progress.js";
import * as friendsView from "./views/friends.js";
import * as workoutView from "./views/workout.js";
import * as copyPickView from "./views/copy-pick.js";
import * as copyReviewView from "./views/copy-review.js";

// Forced local mode (?local=1) keeps its own user and tab, so it can't disturb the real ones.
const SUFFIX = isLocalForced() ? ":local" : "";
const ME_KEY = `workout-tracker:me${SUFFIX}`;
const TAB_KEY = `workout-tracker:tab${SUFFIX}`;
const OPEN_KEY = "workout-tracker:open-workout"; // sessionStorage: reopen the workout after a reload
const TABS = { today: todayView, history: historyView, progress: progressView, friends: friendsView };
// Full screens opened from a tab. They hide the tab bar and bring their own header.
const SCREENS = { workout: workoutView, copy: copyPickView, review: copyReviewView };
const VIEWS = { ...TABS, ...SCREENS };
// Tab names saved by older versions.
const OLD_TABS = { log: "today", feed: "friends" };

const $ = (id) => document.getElementById(id);

const state = {
  me: null,
  users: [],
  exercises: [],
  exercisesVersion: 0, // goes up when an exercise is edited or merged, so cached sets are refetched
  tab: "today", // the selected tab
  view: "today", // what is on screen: a tab, or one of SCREENS
  logDate: null, // the day the active workout shows (defaults to today)
  review: null, // the copy being reviewed (see views/copy-review.js)
  progressUserId: null,
  progressExerciseId: null,
};

let store = null;
let renderSeq = 0;

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: selection just won't persist */
  }
}

const ctx = {
  get store() {
    return store;
  },
  state,
  go,
  rerender: () => renderView({ keepFrame: true }),
  async refreshExercises() {
    state.exercises = await store.getExercises();
    return state.exercises;
  },
  async refreshUsers() {
    state.users = await store.getUsers();
    return state.users;
  },
  alive: () => true, // replaced per render
};

// ---- boot -------------------------------------------------------------------------------

async function boot() {
  registerWorker();
  try {
    store = await createStore();
  } catch (err) {
    console.warn(err);
    return showStartError(err);
  }
  $("mode-badge").hidden = store.mode !== "local";
  $("topbar-end").prepend(syncChip());
  watchSync(store, { onData: showFreshData });

  if (await schemaIsOutdated()) return showSchemaBlocker();

  connectDetail(ctx);
  $("switch-user").addEventListener("click", () => openUserMenu(ctx, { onSwitch: showWhoScreen }));
  for (const btn of document.querySelectorAll("#tabbar [data-tab]")) {
    btn.addEventListener("click", () => go(btn.dataset.tab));
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !state.me || isBusy()) return;
    renderView({ keepFrame: true });
  });

  try {
    [state.users, state.exercises] = await Promise.all([store.getUsers(), store.getExercises()]);
  } catch (err) {
    showError(err);
  }

  const savedId = lsGet(ME_KEY);
  const me = state.users.find((u) => u.id === savedId);
  const savedTab = lsGet(TAB_KEY);
  const tab = OLD_TABS[savedTab] || savedTab;
  if (TABS[tab]) state.tab = tab;
  if (me) enterApp(me, readOpenWorkout());
  else showWhoScreen();
}

/** Don't yank an input out from under someone mid-edit (e.g. after checking a text). */
function isBusy() {
  const active = document.activeElement;
  if (active && $("view").contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return true;
  return Boolean(document.querySelector("dialog[open]"));
}

/** A sync brought in something new (a friend logged, an exercise was renamed): show it. */
async function showFreshData() {
  if (!state.me) return;
  try {
    [state.users, state.exercises] = await Promise.all([store.getUsers(), store.getExercises()]);
  } catch {
    return;
  }
  // Tabs only: a workout in progress is never redrawn under the person logging it.
  if (TABS[state.view] && !isBusy()) renderView({ keepFrame: true });
}

/** The app can't start at all: no connection on a phone that has never loaded the data. */
function showStartError(err) {
  $("who").hidden = false;
  $("who").replaceChildren(
    h("h2", { text: "Can't load yet" }),
    h("p", { text: err?.message || "Something went wrong while starting." }),
    h("button", { type: "button", class: "btn primary block", text: "Try again", onclick: () => location.reload() }),
  );
}

/** The date of the workout that was open before a reload (only if that was earlier today). */
function readOpenWorkout() {
  try {
    const open = JSON.parse(sessionStorage.getItem(OPEN_KEY));
    return open && open.savedOn === todayISO() ? open.date : null;
  } catch {
    return null;
  }
}
function saveOpenWorkout() {
  try {
    if (state.view === "workout") {
      sessionStorage.setItem(OPEN_KEY, JSON.stringify({ date: state.logDate || todayISO(), savedOn: todayISO() }));
    } else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* storage unavailable: a reload just lands on the tab */
  }
}

async function schemaIsOutdated() {
  try {
    return !(await store.checkSchema()).ok;
  } catch {
    return false; // can't tell (offline?): the normal error handling takes it from here
  }
}

function showSchemaBlocker() {
  $("who").hidden = false;
  $("who").replaceChildren(
    h("h2", { text: "Database update needed" }),
    h("p", { text: "This version of the app needs a few additions to the database. Nothing is lost, and it takes a minute:" }),
    h(
      "ol",
      { class: "blocker-steps" },
      h("li", {}, "Open your project in Supabase and go to ", h("strong", { text: "SQL Editor" }), " → ", h("strong", { text: "New query" }), "."),
      h("li", {}, "Paste the whole ", h("strong", { text: "schema.sql" }), " file from this app and click ", h("strong", { text: "Run" }), ". It is safe to run again."),
      h("li", {}, "Come back here and reload."),
    ),
    h("button", { type: "button", class: "btn primary block", text: "I ran it, reload", onclick: () => location.reload() }),
  );
}

// ---- who are you? -------------------------------------------------------------------------

async function showWhoScreen() {
  setScreenMode(false);
  $("app").hidden = true;
  $("tabbar").hidden = true;
  $("switch-user").hidden = true;
  const screen = $("who");
  screen.hidden = false;

  const list = h("div", { class: "who-list" });
  const renderList = () => {
    list.replaceChildren(
      ...(state.users.length
        ? state.users.map((u) =>
            h("button", {
              type: "button",
              class: `who-btn${state.me && state.me.id === u.id ? " current" : ""}`,
              text: u.name,
              onclick: () => enterApp(u),
            }),
          )
        : [h("p", { class: "muted", text: "No one here yet. Add yourself below." })]),
    );
  };

  const input = h("input", {
    type: "text",
    id: "new-name",
    placeholder: "Your name",
    autocomplete: "off",
    autocapitalize: "words",
    maxlength: 40,
    enterkeyhint: "done",
  });
  const form = h(
    "form",
    {
      class: "row gap add-me",
      onsubmit: async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return input.focus();
        const btn = form.querySelector("button");
        btn.disabled = true;
        try {
          const u = await store.createUser(name);
          state.users = await store.getUsers();
          enterApp(u);
        } catch (err) {
          showError(err);
        } finally {
          btn.disabled = false;
        }
      },
    },
    h("label", { class: "sr-only", for: "new-name", text: "Your name" }),
    input,
    h("button", { type: "submit", class: "btn primary", text: "Add me" }),
  );

  screen.replaceChildren(
    h("h2", { text: "Who are you?" }),
    h("p", { class: "muted", text: "Pick your name. No password: this is for a trusted group." }),
    list,
    h("h3", { class: "section-title", text: "New here?" }),
    form,
  );
  renderList();

  try {
    state.users = await store.getUsers();
    renderList();
  } catch (err) {
    showError(err);
  }
}

function enterApp(user, openWorkoutDate = null) {
  state.me = user;
  state.progressUserId = user.id;
  state.progressExerciseId = null;
  state.review = null;
  lsSet(ME_KEY, user.id);
  $("who").hidden = true;
  $("app").hidden = false;
  $("tabbar").hidden = false;
  const sw = $("switch-user");
  sw.hidden = false;
  sw.querySelector(".who-name").textContent = user.name;
  if (openWorkoutDate) go("workout", { date: openWorkoutDate });
  else go(state.tab);
}

// ---- tabs and screens ---------------------------------------------------------------------------------

/**
 * Show a tab ("today", "history", ...) or a full screen:
 *   go("workout", { date })                the active workout for a day
 *   go("copy")                             pick a workout to copy
 *   go("review", { workout, back })        review one before copying it (back = "copy" or a tab)
 */
function go(view, opts = {}) {
  if (!VIEWS[view]) view = "today";
  if (opts.date) state.logDate = opts.date;
  if (view === "review" && opts.workout) state.review = { workout: opts.workout, back: opts.back || state.tab };
  if (opts.userId) {
    state.progressUserId = opts.userId;
    state.progressExerciseId = opts.exerciseId || null;
  }
  const changed = view !== state.view;
  state.view = view;
  if (TABS[view]) {
    state.tab = view;
    lsSet(TAB_KEY, view);
  }
  setScreenMode(!TABS[view]);
  saveOpenWorkout();
  for (const btn of document.querySelectorAll("#tabbar [data-tab]")) {
    const on = btn.dataset.tab === state.tab;
    btn.classList.toggle("active", on);
    if (on) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  renderView({ keepFrame: !changed && $("view").dataset.view === view });
  if (changed || opts.date) window.scrollTo(0, 0);
}

/** Full screens replace the top bar and the tab bar with their own header. */
function setScreenMode(on) {
  document.body.classList.toggle("full-screen", on);
}

async function renderView({ keepFrame = false } = {}) {
  if (!state.me) return;
  const seq = ++renderSeq;
  const alive = () => seq === renderSeq;
  const root = $("view");
  if (!keepFrame || root.dataset.view !== state.view) {
    root.replaceChildren(h("p", { class: "loading", text: "Loading…" }));
  }
  root.dataset.view = state.view;
  root.classList.add("is-loading");
  try {
    await VIEWS[state.view].render(root, { ...ctx, alive, store });
  } catch (err) {
    if (!alive()) return;
    showError(err);
    root.replaceChildren(
      h(
        "div",
        { class: "empty" },
        h("p", { text: "Couldn't load this view." }),
        h("button", { type: "button", class: "btn", text: "Try again", onclick: () => renderView() }),
        SCREENS[state.view] ? h("button", { type: "button", class: "btn", text: "Back", onclick: () => go(state.tab) }) : null,
      ),
    );
  } finally {
    if (alive()) root.classList.remove("is-loading");
  }
}

window.addEventListener("unhandledrejection", (e) => {
  toast(e.reason?.message || "Something went wrong.", "error");
});

boot();
