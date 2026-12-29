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
- **Copy a workout**: take a friend's workout or one of your own, leave out exercises, start from
  your last weights, theirs, or blank, nudge by 5 lb, and send it to any date. Tick "Trained with"
  to note who you trained with.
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
"+ Exercise" in a workout.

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
version: `exercises.kind`, `workouts.partner_id`, `sets.duration_sec`, `sets.distance_mi`),
recreates the check constraints, and adds new starter exercises such as the cardio ones. Nothing
is deleted. Until it has run, the app shows "Database update needed" instead of opening.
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
     `styles.css`, `config.js`, `schema.sql`, `README.md`, `.gitignore` and the whole `js` folder
     with its `views` subfolder), and click **Commit changes**. Make sure `js/views/` keeps its
     folder structure.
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
automatically in a minute or so. If you see old content, do a hard refresh.

Tip: on a phone, open the site and use "Add to Home Screen" so it opens like an app.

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
| `js/picker.js` | Exercise picker dialog and "New exercise" form. |
| `js/chart.js` | Small SVG line chart with tooltip (no library). |
| `js/stats.js` | Pure math: Epley 1RM, top set, volume, PR detection, "training now". |
| `js/store.js` | Picks the storage adapter; documents the shared interface. |
| `js/store-supabase.js` | Supabase adapter (supabase-js v2 from esm.sh). |
| `js/store-local.js` | localStorage adapter used in local mode. |
| `js/exercises-seed.js` | Starter exercise list with main/helper muscles (mirrored in `schema.sql`). |
| `js/bodymap.js` | Front/back SVG body map with highlightable muscle regions. |
| `js/detail.js` | Exercise how-to sheet (photos, steps, muscle map, video search links). |
| `js/exercise-info.js` | Generated: photos + instructions for the starter exercises. |
| `tools/build-exercise-info.mjs` | Regenerates `js/exercise-info.js` (`node tools/build-exercise-info.mjs`). |
| `docs/screenshots/` | Screenshots used in this README. |
| `schema.sql` | Tables, constraints, RLS policies and seed exercises for Supabase. |

## Details

- **Top set** = heaviest set (ties go to more reps). **PR** = a session whose top set beats the
  top set of every earlier session for that person and exercise (the very first session isn't
  a PR). **Estimated 1RM** uses Epley, `weight × (1 + reps / 30)`; a single rep counts as the
  weight itself.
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
- To rename someone or remove a mistaken exercise, use Supabase **Table Editor**.
- Backups: in Table Editor you can export each table as CSV.

## Credits

Exercise photos and instructions come from
[free-exercise-db](https://github.com/yuhonas/free-exercise-db) by yuhonas, released into the
public domain (Unlicense). The app only ships the entries for its starter exercises
(`js/exercise-info.js`); the photos load from that project's GitHub on demand. Two starter
exercises use the closest movement the database has: Romanian Deadlift (dumbbell) shows
"Stiff-Legged Dumbbell Deadlift", and Kettlebell Swing shows "One-Arm Kettlebell Swings" (that
entry has no written steps, so the swing's four steps are our own). Typeface: Archivo, from
Google Fonts.
