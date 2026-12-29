// The page side of offline support: the service worker (so the app opens without signal),
// the little sync indicator, and the "new version" notice. The data side is store-offline.js.

import { h, isBackdropClick } from "./ui.js";

const SW_FLAG = "workout-tracker:sw";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---- service worker -----------------------------------------------------------------------

/**
 * Register sw.js. On this computer (localhost) it stays off unless the page is opened with
 * ?sw=1, because a cache would hide edits while developing; ?sw=0 turns it off again.
 */
export function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (isDevHost() && !devOptIn()) {
    navigator.serviceWorker.getRegistrations?.().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
    return;
  }
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "updated") showUpdateNote();
  });
  navigator.serviceWorker
    .register("sw.js")
    .then(async () => {
      const reg = await navigator.serviceWorker.ready;
      const send = (msg) => (reg.active || navigator.serviceWorker.controller)?.postMessage(msg);
      // Files that loaded before the worker took over are not in its cache yet.
      const warm = () =>
        send({ type: "warm", urls: [location.href, ...performance.getEntriesByType("resource").map((e) => e.name)] });
      warm();
      setTimeout(warm, 6000);
      send({ type: "check" });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && navigator.onLine) send({ type: "check" });
      });
    })
    .catch(() => {
      /* no worker: the app still works, just not without a connection */
    });
}

function isDevHost() {
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
}

function devOptIn() {
  try {
    const param = new URLSearchParams(location.search).get("sw");
    if (param === "1") sessionStorage.setItem(SW_FLAG, "1");
    else if (param === "0") sessionStorage.removeItem(SW_FLAG);
    return sessionStorage.getItem(SW_FLAG) === "1";
  } catch {
    return false;
  }
}

function showUpdateNote() {
  if (document.querySelector(".update-note")) return;
  const note = h(
    "div",
    { class: "update-note", role: "status" },
    h("span", { text: "A new version is ready." }),
    h("button", { type: "button", class: "btn small primary", text: "Reload", onclick: () => location.reload() }),
    h("button", { type: "button", class: "btn small ghost", text: "Later", onclick: () => note.remove() }),
  );
  document.body.appendChild(note);
}

// ---- sync indicator ---------------------------------------------------------------------

let syncStore = null;
const chips = new Set();

/** What the indicator says for a store status. `null` means nothing to show. */
export function describeSync(status) {
  if (!status) return null;
  const { online, pending, syncing, rejected } = status;
  if (rejected && rejected.length) return { state: "error", label: `${rejected.length} not saved`, count: rejected.length };
  if (!online) return { state: "offline", label: pending ? `Offline · ${pending}` : "Offline", count: pending };
  if (pending) return { state: syncing ? "syncing" : "pending", label: syncing ? "Saving…" : `${pending} to sync`, count: pending };
  return null;
}

function paint(chip, status) {
  const d = describeSync(status);
  chip.hidden = !d;
  if (!d) return;
  chip.dataset.state = d.state;
  chip.querySelector(".sync-label").textContent = d.label;
  chip.querySelector(".sync-count").textContent = d.count ? String(d.count) : "";
  chip.setAttribute("aria-label", `Sync status: ${d.label}. Tap for details.`);
}

/**
 * A small button that appears only when something is waiting: offline, changes not yet
 * uploaded, or a change the database refused. Put one in every header. `compact` shows
 * the dot and a number only.
 */
export function syncChip({ compact = false } = {}) {
  const chip = h(
    "button",
    { type: "button", class: `sync-chip${compact ? " compact" : ""}`, hidden: true, onclick: showSyncSheet },
    h("span", { class: "sync-dot", "aria-hidden": "true" }),
    h("span", { class: "sync-label" }),
    h("span", { class: "sync-count", "aria-hidden": "true" }),
  );
  chips.add(chip);
  if (syncStore) paint(chip, syncStore.status);
  return chip;
}

/** Wire the indicators to an OfflineStore. Other stores have nothing to show. */
export function watchSync(store, { onData } = {}) {
  if (!store || typeof store.subscribe !== "function") return;
  syncStore = store;
  const update = (status) => {
    for (const chip of [...chips]) {
      if (!chip.isConnected && chip.dataset.seen) chips.delete(chip);
      else {
        if (chip.isConnected) chip.dataset.seen = "1";
        paint(chip, status);
      }
    }
  };
  store.subscribe(update);
  update(store.status);
  if (onData && typeof store.onData === "function") store.onData(onData);
}

function syncLines(status) {
  const lines = [];
  const { online, pending, rejected, lastSync } = status;
  if (!online) {
    lines.push("You're offline. Keep logging: everything is saved on this phone and uploads by itself when you have signal.");
  }
  if (pending) {
    lines.push(
      `${plural(pending, "change")} saved on this phone, ${online ? "uploading now" : "waiting for signal"}. Friends see ${pending === 1 ? "it" : "them"} once uploaded.`,
    );
  }
  if (rejected && rejected.length) {
    lines.push(`${plural(rejected.length, "change")} couldn't be saved to the group:`);
    for (const r of rejected.slice(-5)) lines.push(`• ${r.why}`);
  }
  if (!lines.length) lines.push("Everything is saved.");
  if (lastSync) {
    const mins = Math.max(0, Math.round((Date.now() - lastSync) / 60000));
    lines.push(`Last checked for friends' updates ${mins < 1 ? "just now" : mins < 60 ? `${plural(mins, "minute")} ago` : `${plural(Math.round(mins / 60), "hour")} ago`}.`);
  }
  return lines;
}

/** Details behind the indicator, with "Sync now". Also opened from the user menu. */
export function showSyncSheet() {
  if (!syncStore) return;
  const body = h("div", { class: "sync-lines" });
  const fill = () => body.replaceChildren(...syncLines(syncStore.status).map((text) => h("p", { text })));
  fill();
  const syncBtn = h("button", { type: "button", class: "btn primary", text: "Sync now" });
  const dlg = h(
    "dialog",
    { class: "sheet confirm sync-sheet" },
    h("h3", { text: "Saving and syncing" }),
    body,
    h("div", { class: "row end gap" }, h("button", { type: "button", class: "btn ghost", text: "Close", onclick: () => dlg.close() }), syncBtn),
  );
  syncBtn.addEventListener("click", async () => {
    syncBtn.disabled = true;
    syncBtn.textContent = "Syncing…";
    if (syncStore.status.rejected.length) syncStore.clearRejected();
    await syncStore.syncNow();
    syncBtn.disabled = false;
    syncBtn.textContent = "Sync now";
    fill();
  });
  const stop = syncStore.subscribe(fill);
  dlg.addEventListener("click", (e) => {
    if (isBackdropClick(e, dlg)) dlg.close();
  });
  dlg.addEventListener("close", () => {
    stop();
    dlg.remove();
  });
  document.body.appendChild(dlg);
  dlg.showModal();
}
