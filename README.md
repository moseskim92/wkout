# Workout Log

A free workout tracker for a small group of friends (built for up to ~6 people). Everyone
logs their own lifts from their phone, and everyone can see everyone else's progress.

- **Today**: the last 7 days with their tags, today's workout, a banner when a friend is training
  right now, and ways to start: repeat your last tagged day, copy a workout, or start empty.
- **The workout screen** (opened from Today, or with Edit in History): add exercises, fill in
  weight (lb) × reps, and tap the check when a set is done. Each row shows what you did last time.
  A **PR** badge appears when your top set beats your previous best, and a timer counts the rest
  since your last set. Works for any date. Tag the day (push, pull, legs, upper, lower, full body,
  cardio, trainer, other); a day with only tags or a note is saved too.
- **Try this today**: under each lift, one short suggestion based on your last session, with the
  reason ("Last time: 95 × 10 on all 3 sets. Try 100 today."). Tap it to fill in the numbers.
- **Machine settings**: a note per person per exercise ("Seat 4, pin 7"), at the top of its card.
- **Routines**: tap "Save as routine" in a workout to keep it under a name ("Push A"), then start
  it from Today with one tap. It fills in your own last numbers. The "…" next to a routine renames
  it, updates it from today's workout, or deletes it. Friends' routines are under Copy a workout →
  Routines.
- **Copy a workout**: take a friend's workout or one of your own, leave out exercises, start from
  your last weights, theirs, or blank, nudge by 5 lb, and send it to any date. Tick "Trained with"
  to note who you trained with.
- **Train together**: link today's workout with one or more friends (Today → Train together, or
  the chip on the workout screen). The friend gets a "Join" prompt. From then on an exercise
  either of you adds shows up in the other's workout as planned sets with their own numbers:
  their last weights if they have done it before, otherwise your reps with the weight left
  blank. Under each exercise you see what the other has logged. Everyone still checks off
  their own sets, removing an exercise only removes it for you, and "Change" → "Stop training
  together" ends it. Phones look for changes about every 20 seconds while the workout is open,
  so with weak signal an addition arrives when both phones have had a connection.
- **Cardio**: runs, rides, rowing and so on are logged as time and, if you like, distance and a
  note; the app works out the pace. You can add your own activities.
- **History**: a month calendar with a colored mark per tag, or a plain list. Filter by tag, see
  a map of every muscle a day hit, and Repeat today, Edit or Delete.
- **Progress**: a chart per exercise of top-set weight and estimated 1RM (Epley) over time,
  plus best set, best e1RM, session count and last date. Cardio charts miles and minutes per
  session instead. Switch the person to view a friend.
- **Friends**: everyone's recent workouts with top sets, tags and PRs. Tap a name to see their
  progress.
- **How-to sheet**: tap any exercise name (or the little body figure on a workout card, or the ⓘ in
  the exercise list) for start/finish photos, numbered instructions, a front/back muscle map
  (main muscles bright, helper muscles faint) and buttons that search **YouTube Shorts** and
  **TikTok** for form videos. Cardio activities and exercises you add yourself get the map and
  the video links.

![The Today screen on a phone](docs/screenshots/today.png)

More screenshots: [a workout](docs/screenshots/log.png), [copying one](docs/screenshots/copy.png),
[History](docs/screenshots/history.png), [Progress](docs/screenshots/progress.png),
[how-to sheet](docs/screenshots/exercise-detail.png) ([dark](docs/screenshots/exercise-detail-dark.png)).

Weights are in **pounds**. Every exercise has an **equipment type** (barbell, dumbbell,
machine, smith, cable, bodyweight, kettlebell, band, other; for cardio also treadmill, outdoor,
stationary, pool) shown as a badge. The same movement on
different equipment is a separate exercise ("Bench Press · barbell" and "Bench Press · smith"
are tracked separately). You can add your own exercises and cardio activities from
"+ Exercise" in a workout. You don't need to know the muscles:

- When a search finds little, "From the library" lists matches from about 740 bundled exercises.
  One tap adds one with its muscles filled in.
- In "New exercise", the muscle group, muscles and equipment are suggested from the name while you
  type, until you change them. "Same muscles as…" copies them from another exercise. If it looks
  like one you already have, the form says so.
- Open the how-to sheet of any exercise to **Edit** it or **Merge into…** another one when the same
  thing is in the list twice. Both change it for everyone, and a merge can't be undone.

It is plain HTML, CSS and JavaScript with no build step, hosted for free on **GitHub Pages**,
with data stored in a free **Supabase** (Postgres) project.

---

## How identity works (read this)

There are **no passwords**. The first screen asks "Who are you?" and you tap your name (or add
yourself). Your choice is remembered on that device.

That means **anyone who has the site URL can see and edit all data**, including logging as
someone else or deleting workouts. The Supabase "anon" key in `config.js` is public by design and
the database policies allow it to read and write everything. This is a deliberate trade-off for a
trusted group of friends. Don't share the URL publicly and don't store anything sensitive in it.

---

## Try it locally first (optional, no setup)

With `config.js` left empty the app runs in **local mode**: data is saved in your browser's
localStorage on that one device, and a "Local mode" badge shows at the bottom of the page.

ES modules don't load from `file://`, so serve the folder over HTTP:

```
cd workout
python -m http.server 8000
```

Then open <http://localhost:8000>. (Any static server works.)

With `config.js` filled in, open <http://localhost:8000/?local=1> to force local mode, so you can
try things without touching the shared data. It sticks to that browser tab (also while you move
around in the app or reload); `?local=0` or a new tab goes back to Supabase. This works on the
published site too.

Local mode data is not copied to Supabase when you switch over; it is only for trying things out.

---

## Supabase setup (one time, about 5 minutes)

1. Go to <https://supabase.com>, sign up (free), and click **New project**. Pick any name, any
   region close to you, and any database password (you won't need it for this app). Wait for the
   project to finish setting up.
2. In the left sidebar open **SQL Editor** → **New query**. Open `schema.sql` from this folder,
   copy **all** of it, paste it in, and click **Run**. You should see "Success. No rows returned".
   This creates the tables, the access policies and about 55 starter exercises and cardio
   activities.
   (It is safe to run again later; it won't duplicate anything.)
3. Get your two connection values:
   - **Project URL**: Project Settings → **Data API** (or the **Connect** button at the top of the
     dashboard). It looks like `https://abcdefghijklmno.supabase.co`.
   - **Public key**: Project Settings → **API Keys**. Use the **anon public** key (under "Legacy
     API keys", a long string starting with `eyJ...`) or the **publishable** key
     (`sb_publishable_...`). Either works.
     **Never** use the `service_role` / secret key.
4. Open `config.js` and paste them in:

   ```js
   export const SUPABASE_URL = "https://abcdefghijklmno.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJhbGciOi...";
   ```

5. Reload the app. The "Local mode" badge disappears, and data is now shared by everyone.

To check it worked: in Supabase open **Table Editor** → `exercises`; you should see the seeded rows.

**After updating the app, run `schema.sql` again.** Paste the whole current file into the SQL
Editor and click Run. It is written to be re-run: it adds whatever columns are missing (this
version: `exercises.kind`, `workouts.partner_id`, `sets.duration_sec`, `sets.distance_mi`) and
tables (this version: `routines` and `exercise_settings`), recreates the check constraints, and
adds new starter exercises such as the cardio ones. Nothing is deleted. Until it has run, the app
shows "Database update needed" instead of opening.
(A starter exercise that was renamed or merged into another comes back as an unused entry when the
file is run again. Merge it again if it bothers you.)
Publish the new files and run the SQL at about the same time: versions of the app from before
`workouts.partner_id` can't load workouts once that column exists, so anyone with an old page
open has to reload.

After someone adds their name in the app, it shows up in `users`.

**Free tier note:** Supabase pauses free projects after about a week with no activity. Your data
is kept; open the Supabase dashboard and click **Restore project**, then the app works again.
If the app shows "Can't reach Supabase", this is the most likely reason.

---

## Publish on GitHub Pages (on your other GitHub account)

1. Sign in to the GitHub account you want to use and create a **new public repository**,
   e.g. `workout`. (GitHub Pages on a free account requires a public repo.)
2. Upload the files. Either:
   - **Web upload:** on the empty repo page click **uploading an existing file** (or
     **Add file → Upload files**), drag in everything in this folder (`index.html`,
     `styles.css`, `config.js`, `sw.js`, `manifest.webmanifest`, `schema.sql`, `README.md`,
     `.gitignore`, and the `js`, `icons`, `tools` and `docs` folders), and click
     **Commit changes**. Make sure the folders keep their structure (`js/views/`, `icons/`).
     `sw.js` and `manifest.webmanifest` must sit next to `index.html`.
   - **Or with git** from this folder (already a git repo with one commit):
     ```
     git remote add origin https://github.com/<account>/workout.git
     git branch -M main
     git push -u origin main
     ```
3. In the repo go to **Settings → Pages**. Under **Build and deployment**, set **Source** to
   **Deploy from a branch**, choose branch **`main`** and folder **`/ (root)`**, and click **Save**.
4. After a minute or two the site is live at `https://<account>.github.io/workout/`
   (the Pages settings page shows the exact link). Share that link with your group.

Whenever you change a file (for example `config.js`), upload or push it again; Pages redeploys
automatically in a minute or so. Phones that already have the app pick the change up by
themselves the next time they open it with a connection and show "A new version is ready".
If you add or remove files, run `node tools/list-assets.mjs` first so `sw.js` lists them.

On a phone, open the site and use **Add to Home Screen** (Share → Add to Home Screen on iPhone,
⋮ → Add to Home screen / Install app on Android). It then opens like an app, and on iPhone it
also stops Safari from clearing the saved data after a week without use.

---

## Using it with bad signal

The app keeps a copy of everyone's data on the phone and works from that copy, so the gym's
signal doesn't matter once the app has been opened once with a connection.

- **Opening the app** needs no signal. The files are kept on the phone by `sw.js`.
- **Logging** is instant and needs no signal. Each change is saved on the phone first and
  uploaded in order when there is a connection. A small dot in the header shows what is going
  on: grey = offline, amber with a number = changes waiting to upload, red = a change the
  database refused. Tap it for details and **Sync now** (also under your name → Saving and syncing).
- **Friends' updates** arrive when there is a connection: the last three weeks on most
  screens, everything twice a day or on **Sync now**.
- **Needs a connection:** adding a person, and editing or merging exercises (they change
  things everyone shares). Creating a new exercise works offline.
- **Two phones, same day:** if the same person starts today's workout on two devices while
  one is offline, the sets are combined into one day when it reconnects.
- **Pictures and how-to steps** for an exercise are kept after you have opened them once.
- Plans (unchecked sets) still live only on the device they were made on. When you train
  together, only the list of exercises is shared, not the planned numbers.

To try the offline behaviour without touching real data, open the app with `?local=1&sync=1`
(a practice copy in front of the local-mode data). `?direct=1` skips the offline layer and
talks to Supabase directly, for hunting a sync problem. On `localhost` the service worker is
off unless you add `?sw=1`, so edits show up while developing.

---

## Files

| File | What it is |
|---|---|
| `index.html` | The single page: "Who are you?" screen, four tabs, footer badge, toast. |
| `styles.css` | Mobile-first styles; colors are CSS variables with a dark-mode override. |
| `config.js` | Supabase URL + public key. Empty = local mode. |
| `js/app.js` | Boot, database check, user picker, tab and screen routing, re-fetch on focus. |
| `js/views/today.js` | Today tab. |
| `js/views/workout.js` | The workout screen: logged and planned sets, tags, notes, rest timer. |
| `js/views/copy-pick.js`, `js/views/copy-review.js` | Copy a workout: choose one, then review it. |
| `js/views/history.js` | History tab (calendar and list). |
| `js/views/progress.js` | Progress tab (stats, charts, data table). |
| `js/views/friends.js` | Friends tab. |
| `js/parts.js` | Pieces shared by the views (screen header, "training now" card, workout details). |
| `js/plan.js` | Planned sets: copying, merging, and saving them on this device. |
| `js/cardio.js` | Pure math and formatting for time, distance and pace. |
| `js/picker.js` | Exercise picker dialog, library matches and "New exercise". |
| `js/exercise-form.js` | The fields of an exercise with suggestions, used for new and edited ones. |
| `js/exercise-edit.js` | "Edit exercise" and "Merge into…". |
| `js/muscle-suggest.js` | Pure: muscles and equipment from a name, duplicates, library search. |
| `js/exercise-library.js` | Generated: name, equipment and muscles of about 740 exercises. |
| `js/routines.js` | Save, start and manage named routines. |
| `js/together.js`, `js/together-ui.js` | Training together: the rules (pure), and the sheet, join prompt and syncing. |
| `js/machine-notes.js` | The machine settings note. |
| `js/user-menu.js`, `js/export.js` | The menu under your name; backup and spreadsheet files. |
| `js/chart.js` | Small SVG line chart with tooltip (no library). |
| `js/stats.js` | Pure math: Epley 1RM, top set, volume, PR detection, "training now", "try this today". |
| `js/store.js` | Picks the storage adapter; documents the shared interface. |
| `js/store-offline.js` | Copy of the data on the phone, queue of changes waiting to upload, and syncing. |
| `js/sync.js` | Registers the service worker; the sync dot, its details sheet, the "new version" notice. |
| `sw.js` | Service worker: keeps the app's files on the phone and swaps in new versions safely. |
| `manifest.webmanifest`, `icons/` | Name and icons for "Add to Home Screen". |
| `tools/list-assets.mjs` | Rewrites the file list inside `sw.js` (`node tools/list-assets.mjs`). |
| `js/store-supabase.js` | Supabase adapter (supabase-js v2 from esm.sh). |
| `js/store-local.js` | localStorage adapter used in local mode. |
| `js/exercises-seed.js` | Starter exercise list with main/helper muscles (mirrored in `schema.sql`). |
| `js/bodymap.js` | Front/back SVG body map with highlightable muscle regions. |
| `js/detail.js` | Exercise how-to sheet (photos, steps, muscle map, video search links). |
| `js/exercise-info.js` | Generated: photos + instructions for the starter exercises. |
| `tools/build-exercise-info.mjs` | Regenerates `js/exercise-info.js` and `js/exercise-library.js` (`node tools/build-exercise-info.mjs`, or with `--library` only the library). |
| `docs/screenshots/` | Screenshots used in this README. |
| `schema.sql` | Tables, constraints, RLS policies and seed exercises for Supabase. |

## Details

- **Top set** = heaviest set (ties go to more reps). **PR** = a session whose top set beats the
  top set of every earlier session for that person and exercise (the very first session isn't
  a PR). **Estimated 1RM** uses Epley, `weight × (1 + reps / 30)`; a single rep counts as the
  weight itself.
- **Try this today** looks at the sets done at the heaviest weight of your most recent earlier
  session. At least two of them, all with the same reps: go up 5 lb (2.5 lb when the weight is under
  20 lb). Otherwise: stay at that weight and aim for up to 2 more reps per set, but not more than
  your best set had. Without any weight (bodyweight): one more rep on each set. Tapping it changes
  every set of that exercise you haven't checked off yet. Cardio and first-time exercises get none.
- **Planned sets** are rows you haven't checked off yet: copied ones, and new ones from
  "+ Exercise" or "+ Add set". They are stored only on the device you're using, per person and
  date; the database only ever holds sets that were done. Checking a row logs it with the numbers
  shown, un-checking takes it back out, and "Log all" does a whole exercise or workout at once.
  A copied workout's tags and partner also wait on the device until its first set is logged.
- A friend shows as **training now** when their workout is dated today and their newest set was
  logged in the last 90 minutes.
- **Cardio** never counts toward volume, PRs or 1RM. Type time as minutes (`30`), `28:30`, or just
  `2830`. The first cardio entry of a day adds the `cardio` tag.
- One workout per person per day. It is created automatically when you log the first set, type
  a note, or tag the day. It is removed again only when it has no sets, no note and no tags.
- Bodyweight exercises: leave weight empty (0) for bodyweight only, or enter added weight in lb.
  If an exercise has only 0 lb sets, Progress charts reps instead of weight.
- Deleting a workout deletes its sets. Deleting a user (from the Supabase Table Editor) deletes
  their workouts. Exercises that have logged sets can't be deleted, so history is never lost.
- **Merging** moves everyone's sets, routines and machine settings to the exercise you keep. If
  someone has a machine note on both, the one on the kept exercise stays. Planned sets on *other*
  phones that still point at the deleted exercise are dropped there.
- To rename someone, use Supabase **Table Editor**.
- **Backups**: tap your name at the top right. "Download backup" saves every table in one JSON file;
  "Download as spreadsheet (CSV)" has one row per logged set. There is no restore button: the backup
  is there so the data can be put back by hand if it is ever needed.

## Credits

Exercise photos and instructions come from
[free-exercise-db](https://github.com/yuhonas/free-exercise-db) by yuhonas, released into the
public domain (Unlicense). The app ships those for its starter exercises (`js/exercise-info.js`);
the photos load from that project's GitHub on demand. The exercise library
(`js/exercise-library.js`) has only names, equipment and muscles from the same source. Two starter
exercises use the closest movement the database has: Romanian Deadlift (dumbbell) shows
"Stiff-Legged Dumbbell Deadlift", and Kettlebell Swing shows "One-Arm Kettlebell Swings" (that
entry has no written steps, so the swing's four steps are our own). Typeface: Archivo, from
Google Fonts.
