// Service worker: lets the app open with no signal.
//
// - App files (this folder) are served from a cache on the phone, so the app starts at
//   once. In the background the worker checks whether the site has changed; if every file
//   downloads fine it swaps them in together and the page offers a reload. A half-finished
//   download never replaces anything, so the app can't end up half old and half new.
// - Fonts, the Supabase library and exercise pictures are kept the first time they load.
// - Requests to the database are never touched here (see js/store-offline.js for that).
//
// ASSETS is the list to fetch up front. A file missing from the list still gets cached the
// first time it is used. Regenerate the list with: node tools/list-assets.mjs

const SHELL = "workout-shell-v1";
const EXTRA = "workout-extra-v1";

/* ASSETS:START */
const ASSETS = [
  "config.js",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "index.html",
  "js/app.js",
  "js/bodymap.js",
  "js/cardio.js",
  "js/chart.js",
  "js/detail.js",
  "js/exercise-edit.js",
  "js/exercise-form.js",
  "js/exercise-info.js",
  "js/exercise-library.js",
  "js/exercises-seed.js",
  "js/export.js",
  "js/machine-notes.js",
  "js/muscle-suggest.js",
  "js/parts.js",
  "js/picker.js",
  "js/plan.js",
  "js/routines.js",
  "js/stats.js",
  "js/store-local.js",
  "js/store-offline.js",
  "js/store-supabase.js",
  "js/store.js",
  "js/sync.js",
  "js/together-ui.js",
  "js/together.js",
  "js/ui.js",
  "js/user-menu.js",
  "js/views/copy-pick.js",
  "js/views/copy-review.js",
  "js/views/friends.js",
  "js/views/history.js",
  "js/views/progress.js",
  "js/views/today.js",
  "js/views/workout.js",
  "manifest.webmanifest",
  "styles.css"
];
/* ASSETS:END */

const EXTRA_HOSTS = new Set(["esm.sh", "fonts.googleapis.com", "fonts.gstatic.com", "raw.githubusercontent.com"]);

const SCOPE = new URL("./", self.location.href);
const INDEX = new URL("index.html", SCOPE).href;
const abs = (path) => new URL(path, SCOPE).href;
/** The cache key for an app file: no query string, and the folder itself means index.html. */
const keyFor = (url) => (url.pathname === SCOPE.pathname ? INDEX : url.origin + url.pathname);

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(refresh({ announce: false }).catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("workout-") && name !== SHELL && name !== EXTRA) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (!url.pathname.startsWith(SCOPE.pathname)) return;
    event.respondWith(fromShell(req.mode === "navigate" ? INDEX : keyFor(url), req));
  } else if (EXTRA_HOSTS.has(url.hostname)) {
    event.respondWith(fromExtra(req));
  }
});

async function fromShell(key, req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(req.mode === "navigate" ? key : req);
  if (res.ok && res.type === "basic") cache.put(key, res.clone()).catch(() => {});
  return res;
}

async function fromExtra(req) {
  const cache = await caches.open(EXTRA);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    // Ask with CORS so the copy we keep is a normal response, not an opaque one.
    const res = await fetch(req.url, { mode: "cors", credentials: "omit" });
    if (res.ok) {
      cache.put(req.url, res.clone()).catch(() => {});
      keepFontFiles(req.url, res.clone(), cache);
    }
    return res;
  } catch {
    return fetch(req);
  }
}

/**
 * A Google Fonts stylesheet only names the font files; the browser may already hold them
 * and never ask again. Fetch the Latin one ourselves so the font works with no signal.
 */
async function keepFontFiles(url, res, cache) {
  try {
    if (new URL(url).hostname !== "fonts.googleapis.com") return;
    const css = await res.text();
    const files = [...css.matchAll(/\/\* latin \*\/[^}]*?url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
    for (const file of files) {
      if (await cache.match(file)) continue;
      const font = await fetch(file, { mode: "cors", credentials: "omit" });
      if (font.ok) await cache.put(file, font);
    }
  } catch {
    /* the app falls back to the phone's own font */
  }
}

// ---- keeping the app files current ----------------------------------------------------------

let lastRefresh = 0;
let refreshing = null;

/**
 * Fetch every app file again. Only if all of them arrive are the changed ones swapped in.
 * Tells open pages when something they are running was replaced.
 */
function refresh({ announce = true, force = false } = {}) {
  if (refreshing) return refreshing;
  if (!force && Date.now() - lastRefresh < 60000) return Promise.resolve(false);
  refreshing = (async () => {
    const cache = await caches.open(SHELL);
    const urls = new Set(ASSETS.map(abs));
    for (const req of await cache.keys()) urls.add(req.url);
    const fetched = await Promise.all(
      [...urls].map(async (url) => {
        const res = await fetch(url, { cache: "no-cache" });
        if (res.status === 404) return { url, gone: true };
        if (!res.ok) throw new Error(`${res.status} for ${url}`);
        const old = await cache.match(url);
        return { url, res, old: Boolean(old), changed: !old || !(await sameBytes(old, res.clone())) };
      }),
    );
    let replaced = false;
    for (const f of fetched) {
      if (f.gone) await cache.delete(f.url);
      else if (f.changed) {
        await cache.put(f.url, f.res);
        if (f.old) replaced = true;
      }
    }
    lastRefresh = Date.now();
    if (replaced && announce) {
      for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "updated" });
    }
    return replaced;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function sameBytes(a, b) {
  const [x, y] = await Promise.all([a.clone().arrayBuffer(), b.arrayBuffer()]);
  if (x.byteLength !== y.byteLength) return false;
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false;
  return true;
}

/** Keep copies of things the page loaded before this worker was in charge. */
async function warm(urls) {
  const shell = await caches.open(SHELL);
  const extra = await caches.open(EXTRA);
  await Promise.all(
    urls.map(async (raw) => {
      try {
        const url = new URL(raw);
        if (url.origin === self.location.origin) {
          if (!url.pathname.startsWith(SCOPE.pathname)) return;
          const key = keyFor(url);
          if (await shell.match(key)) return;
          const res = await fetch(key);
          if (res.ok) await shell.put(key, res);
        } else if (EXTRA_HOSTS.has(url.hostname)) {
          if (await extra.match(url.href)) return;
          const res = await fetch(url.href, { mode: "cors", credentials: "omit" });
          if (res.ok) {
            await extra.put(url.href, res.clone());
            await keepFontFiles(url.href, res, extra);
          }
        }
      } catch {
        /* one file not cached now is cached the next time it loads */
      }
    }),
  );
}

self.addEventListener("message", (event) => {
  const msg = event.data || {};
  if (msg.type === "check") event.waitUntil(refresh({ force: Boolean(msg.force) }).catch(() => {}));
  else if (msg.type === "warm" && Array.isArray(msg.urls)) event.waitUntil(warm(msg.urls));
});
