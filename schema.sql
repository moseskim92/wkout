-- Workout Log: Supabase schema
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- Safe to re-run: tables/indexes/columns use IF NOT EXISTS, policies and check
-- constraints are dropped and recreated, and the exercise seed skips rows that already
-- exist (it only fills in their muscle list if that is still empty).
--
-- Upgrading from an earlier version of this file? Just run the whole file again. The
-- "Upgrades" section adds whatever is missing: exercises.muscles, exercises.kind,
-- workouts.tags, workouts.partner_id, sets.duration_sec and sets.distance_mi, plus the
-- cardio equipment values; the tables exercise_settings, routines and shared_days are created
-- if they don't exist yet. Nothing is deleted. Until you do, the app shows a message
-- asking for it. Publish the matching app version at about the same time: versions from
-- before workouts.partner_id can't load workouts once that column exists.
--
-- Security model (read README.md): there are no passwords. The public "anon" key in
-- config.js can read and write every table, so anyone who has the site URL can edit
-- any data. That is the intended trade-off for a small, trusted group.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.users (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 40),
  created_at  timestamptz not null default now()
);
-- Names are unique, ignoring case ("Sam" and "sam" are the same person).
create unique index if not exists users_name_unique on public.users (lower(name));

create table if not exists public.exercises (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(btrim(name)) between 1 and 60),
  -- Allowed values: see exercises_equipment_check in "Upgrades" below.
  equipment     text not null,
  muscle_group  text not null default 'other' check (muscle_group in
                  ('chest', 'back', 'shoulders', 'legs', 'arms', 'core', 'other')),
  -- Body-map regions this exercise works (see MUSCLES in js/exercises-seed.js).
  muscles       text[] not null default '{}',
  -- 'strength' = weight x reps, 'cardio' = time and distance.
  kind          text not null default 'strength',
  -- Who added it; null for the built-in seed. Deleting a user keeps their exercises.
  created_by    uuid references public.users (id) on delete set null,
  created_at    timestamptz not null default now()
);
-- The same movement on different equipment is a separate exercise,
-- but the same name + equipment can only exist once.
create unique index if not exists exercises_name_equipment_unique
  on public.exercises (lower(name), equipment);

create table if not exists public.workouts (
  id          uuid primary key default gen_random_uuid(),
  -- Deleting a user deletes their workouts (and, through workouts, their sets).
  user_id     uuid not null references public.users (id) on delete cascade,
  date        date not null default current_date,
  notes       text,
  -- Day tags such as 'push' or 'cardio' (see WORKOUT_TAGS in js/store.js).
  tags        text[] not null default '{}',
  -- Who this person trained with, if anyone. Deleting that user keeps the workout.
  partner_id  uuid references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  -- One workout per person per day; the app adds to it all day.
  constraint workouts_user_date_unique unique (user_id, date)
);
create index if not exists workouts_date_idx on public.workouts (date desc, created_at desc);

create table if not exists public.sets (
  id           uuid primary key default gen_random_uuid(),
  -- Deleting a workout deletes its sets.
  workout_id   uuid not null references public.workouts (id) on delete cascade,
  -- An exercise that has logged sets cannot be deleted (history is never lost).
  exercise_id  uuid not null references public.exercises (id) on delete restrict,
  set_order    integer not null default 1,
  reps         integer not null default 0 check (reps >= 0 and reps <= 1000),
  weight_lb    numeric(7, 2) not null default 0 check (weight_lb >= 0 and weight_lb <= 5000),
  -- Cardio entries use these two and leave reps and weight_lb at 0.
  duration_sec integer,
  distance_mi  numeric(6, 2),
  notes        text,
  created_at   timestamptz not null default now()
);
create index if not exists sets_workout_idx on public.sets (workout_id);
create index if not exists sets_exercise_idx on public.sets (exercise_id);

-- One person's machine settings for one exercise, such as 'Seat 4, pin 7'.
create table if not exists public.exercise_settings (
  user_id      uuid not null references public.users (id) on delete cascade,
  exercise_id  uuid not null references public.exercises (id) on delete cascade,
  note         text not null default '',
  updated_at   timestamptz not null default now(),
  primary key (user_id, exercise_id)
);
create index if not exists exercise_settings_exercise_idx on public.exercise_settings (exercise_id);

-- Named routines. items = [{ exercise_id, sets: [{ weight_lb, reps, duration_sec, distance_mi }] }].
-- The exercise ids inside items are not foreign keys: the app skips exercises that are gone.
create table if not exists public.routines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  tags        text[] not null default '{}',
  items       jsonb not null default '[]',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists routines_user_idx on public.routines (user_id);

-- Training together: one row per person and day. with_ids = the people they train with that
-- day, exercise_ids = the exercises in their workout so far, in order (done or still planned).
-- A partner's app reads it to add the same exercises to its own plan. The ids in the two
-- arrays are not foreign keys: the app skips people and exercises that are gone.
create table if not exists public.shared_days (
  user_id       uuid not null references public.users (id) on delete cascade,
  date          date not null,
  with_ids      uuid[] not null default '{}',
  exercise_ids  uuid[] not null default '{}',
  updated_at    timestamptz not null default now(),
  primary key (user_id, date)
);
create index if not exists shared_days_date_idx on public.shared_days (date);

-- ---------------------------------------------------------------------------
-- Upgrades (no-ops on a fresh install; bring an older install up to date)
-- ---------------------------------------------------------------------------

alter table public.exercises add column if not exists muscles text[] not null default '{}';
alter table public.exercises add column if not exists kind    text not null default 'strength';
alter table public.workouts  add column if not exists tags    text[] not null default '{}';
alter table public.workouts  add column if not exists partner_id
  uuid references public.users (id) on delete set null;
alter table public.sets      add column if not exists duration_sec integer;
alter table public.sets      add column if not exists distance_mi  numeric(6, 2);

-- The last four are only used by kind = 'cardio' (which may also use machine and other).
alter table public.exercises drop constraint if exists exercises_equipment_check;
alter table public.exercises add constraint exercises_equipment_check check (equipment in
  ('barbell', 'dumbbell', 'machine', 'smith', 'cable', 'bodyweight', 'kettlebell', 'band', 'other',
   'treadmill', 'outdoor', 'stationary', 'pool'));

alter table public.exercises drop constraint if exists exercises_kind_check;
alter table public.exercises add constraint exercises_kind_check check (kind in ('strength', 'cardio'));

alter table public.sets drop constraint if exists sets_duration_sec_check;
alter table public.sets add constraint sets_duration_sec_check
  check (duration_sec is null or duration_sec between 0 and 86400);

alter table public.sets drop constraint if exists sets_distance_mi_check;
alter table public.sets add constraint sets_distance_mi_check
  check (distance_mi is null or distance_mi between 0 and 999);

alter table public.exercises drop constraint if exists exercises_muscles_allowed;
alter table public.exercises add constraint exercises_muscles_allowed check (muscles <@ array[
  'chest', 'shoulders', 'biceps', 'triceps', 'forearms', 'abs', 'obliques', 'traps', 'lats',
  'middle back', 'lower back', 'glutes', 'quads', 'hamstrings', 'adductors', 'calves'
]::text[]);

alter table public.workouts drop constraint if exists workouts_tags_allowed;
alter table public.workouts add constraint workouts_tags_allowed check (tags <@ array[
  'push', 'pull', 'legs', 'upper', 'lower', 'full body', 'cardio', 'trainer', 'other'
]::text[]);

-- ---------------------------------------------------------------------------
-- Access: RLS on, with policies that let the anon role do everything.
-- ---------------------------------------------------------------------------

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete
  on table public.users, public.exercises, public.workouts, public.sets,
           public.exercise_settings, public.routines, public.shared_days
  to anon, authenticated;

alter table public.users     enable row level security;
alter table public.exercises enable row level security;
alter table public.workouts  enable row level security;
alter table public.sets      enable row level security;
alter table public.exercise_settings enable row level security;
alter table public.routines          enable row level security;
alter table public.shared_days       enable row level security;

-- users
drop policy if exists "anon select users" on public.users;
drop policy if exists "anon insert users" on public.users;
drop policy if exists "anon update users" on public.users;
drop policy if exists "anon delete users" on public.users;
create policy "anon select users" on public.users for select to anon, authenticated using (true);
create policy "anon insert users" on public.users for insert to anon, authenticated with check (true);
create policy "anon update users" on public.users for update to anon, authenticated using (true) with check (true);
create policy "anon delete users" on public.users for delete to anon, authenticated using (true);

-- exercises
drop policy if exists "anon select exercises" on public.exercises;
drop policy if exists "anon insert exercises" on public.exercises;
drop policy if exists "anon update exercises" on public.exercises;
drop policy if exists "anon delete exercises" on public.exercises;
create policy "anon select exercises" on public.exercises for select to anon, authenticated using (true);
create policy "anon insert exercises" on public.exercises for insert to anon, authenticated with check (true);
create policy "anon update exercises" on public.exercises for update to anon, authenticated using (true) with check (true);
create policy "anon delete exercises" on public.exercises for delete to anon, authenticated using (true);

-- workouts
drop policy if exists "anon select workouts" on public.workouts;
drop policy if exists "anon insert workouts" on public.workouts;
drop policy if exists "anon update workouts" on public.workouts;
drop policy if exists "anon delete workouts" on public.workouts;
create policy "anon select workouts" on public.workouts for select to anon, authenticated using (true);
create policy "anon insert workouts" on public.workouts for insert to anon, authenticated with check (true);
create policy "anon update workouts" on public.workouts for update to anon, authenticated using (true) with check (true);
create policy "anon delete workouts" on public.workouts for delete to anon, authenticated using (true);

-- sets
drop policy if exists "anon select sets" on public.sets;
drop policy if exists "anon insert sets" on public.sets;
drop policy if exists "anon update sets" on public.sets;
drop policy if exists "anon delete sets" on public.sets;
create policy "anon select sets" on public.sets for select to anon, authenticated using (true);
create policy "anon insert sets" on public.sets for insert to anon, authenticated with check (true);
create policy "anon update sets" on public.sets for update to anon, authenticated using (true) with check (true);
create policy "anon delete sets" on public.sets for delete to anon, authenticated using (true);

-- exercise_settings
drop policy if exists "anon select exercise_settings" on public.exercise_settings;
drop policy if exists "anon insert exercise_settings" on public.exercise_settings;
drop policy if exists "anon update exercise_settings" on public.exercise_settings;
drop policy if exists "anon delete exercise_settings" on public.exercise_settings;
create policy "anon select exercise_settings" on public.exercise_settings for select to anon, authenticated using (true);
create policy "anon insert exercise_settings" on public.exercise_settings for insert to anon, authenticated with check (true);
create policy "anon update exercise_settings" on public.exercise_settings for update to anon, authenticated using (true) with check (true);
create policy "anon delete exercise_settings" on public.exercise_settings for delete to anon, authenticated using (true);

-- routines
drop policy if exists "anon select routines" on public.routines;
drop policy if exists "anon insert routines" on public.routines;
drop policy if exists "anon update routines" on public.routines;
drop policy if exists "anon delete routines" on public.routines;
create policy "anon select routines" on public.routines for select to anon, authenticated using (true);
create policy "anon insert routines" on public.routines for insert to anon, authenticated with check (true);
create policy "anon update routines" on public.routines for update to anon, authenticated using (true) with check (true);
create policy "anon delete routines" on public.routines for delete to anon, authenticated using (true);

-- shared_days
drop policy if exists "anon select shared_days" on public.shared_days;
drop policy if exists "anon insert shared_days" on public.shared_days;
drop policy if exists "anon update shared_days" on public.shared_days;
drop policy if exists "anon delete shared_days" on public.shared_days;
create policy "anon select shared_days" on public.shared_days for select to anon, authenticated using (true);
create policy "anon insert shared_days" on public.shared_days for insert to anon, authenticated with check (true);
create policy "anon update shared_days" on public.shared_days for update to anon, authenticated using (true) with check (true);
create policy "anon delete shared_days" on public.shared_days for delete to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Seed exercises (mirrors js/exercises-seed.js; muscles = each entry's `primary`).
-- Existing rows keep everything, except an empty muscle list gets filled in.
-- ---------------------------------------------------------------------------

insert into public.exercises (name, equipment, muscle_group, muscles) values
  ('Bench Press', 'barbell', 'chest', array['chest']::text[]),
  ('Incline Bench Press', 'barbell', 'chest', array['chest', 'shoulders']::text[]),
  ('Back Squat', 'barbell', 'legs', array['quads', 'glutes']::text[]),
  ('Front Squat', 'barbell', 'legs', array['quads']::text[]),
  ('Deadlift', 'barbell', 'back', array['hamstrings', 'glutes', 'lower back']::text[]),
  ('Romanian Deadlift', 'barbell', 'legs', array['hamstrings', 'glutes']::text[]),
  ('Overhead Press', 'barbell', 'shoulders', array['shoulders']::text[]),
  ('Bent-Over Row', 'barbell', 'back', array['lats', 'middle back']::text[]),
  ('Biceps Curl', 'barbell', 'arms', array['biceps']::text[]),
  ('Hip Thrust', 'barbell', 'legs', array['glutes']::text[]),
  ('Bench Press', 'dumbbell', 'chest', array['chest']::text[]),
  ('Incline Bench Press', 'dumbbell', 'chest', array['chest', 'shoulders']::text[]),
  ('Chest Fly', 'dumbbell', 'chest', array['chest']::text[]),
  ('Shoulder Press', 'dumbbell', 'shoulders', array['shoulders']::text[]),
  ('Lateral Raise', 'dumbbell', 'shoulders', array['shoulders']::text[]),
  ('One-Arm Row', 'dumbbell', 'back', array['lats', 'middle back']::text[]),
  ('Biceps Curl', 'dumbbell', 'arms', array['biceps']::text[]),
  ('Hammer Curl', 'dumbbell', 'arms', array['biceps', 'forearms']::text[]),
  ('Goblet Squat', 'dumbbell', 'legs', array['quads', 'glutes']::text[]),
  ('Walking Lunge', 'dumbbell', 'legs', array['quads', 'glutes']::text[]),
  ('Romanian Deadlift', 'dumbbell', 'legs', array['hamstrings', 'glutes']::text[]),
  ('Leg Press', 'machine', 'legs', array['quads', 'glutes']::text[]),
  ('Leg Extension', 'machine', 'legs', array['quads']::text[]),
  ('Leg Curl', 'machine', 'legs', array['hamstrings']::text[]),
  ('Calf Raise', 'machine', 'legs', array['calves']::text[]),
  ('Chest Press', 'machine', 'chest', array['chest']::text[]),
  ('Pec Deck', 'machine', 'chest', array['chest']::text[]),
  ('Shoulder Press', 'machine', 'shoulders', array['shoulders']::text[]),
  ('Bench Press', 'smith', 'chest', array['chest']::text[]),
  ('Incline Bench Press', 'smith', 'chest', array['chest', 'shoulders']::text[]),
  ('Squat', 'smith', 'legs', array['quads', 'glutes']::text[]),
  ('Lat Pulldown', 'cable', 'back', array['lats']::text[]),
  ('Seated Row', 'cable', 'back', array['middle back', 'lats']::text[]),
  ('Triceps Pushdown', 'cable', 'arms', array['triceps']::text[]),
  ('Face Pull', 'cable', 'shoulders', array['shoulders']::text[]),
  ('Cable Fly', 'cable', 'chest', array['chest']::text[]),
  ('Cable Crunch', 'cable', 'core', array['abs']::text[]),
  ('Pull-Up', 'bodyweight', 'back', array['lats']::text[]),
  ('Chin-Up', 'bodyweight', 'back', array['lats', 'biceps']::text[]),
  ('Push-Up', 'bodyweight', 'chest', array['chest']::text[]),
  ('Dip', 'bodyweight', 'chest', array['chest', 'triceps']::text[]),
  ('Hanging Leg Raise', 'bodyweight', 'core', array['abs']::text[]),
  ('Kettlebell Swing', 'kettlebell', 'legs', array['glutes', 'hamstrings']::text[])
on conflict ((lower(name)), equipment) do update
  set muscles = excluded.muscles
  where public.exercises.muscles = '{}';

-- Cardio activities (same rule: rows that already exist are left alone).
insert into public.exercises (name, equipment, muscle_group, muscles, kind) values
  ('Run', 'treadmill', 'other', array['quads', 'hamstrings', 'calves']::text[], 'cardio'),
  ('Run', 'outdoor', 'other', array['quads', 'hamstrings', 'calves']::text[], 'cardio'),
  ('Walk', 'treadmill', 'other', array['calves', 'quads']::text[], 'cardio'),
  ('Walk', 'outdoor', 'other', array['calves', 'quads']::text[], 'cardio'),
  ('Incline Walk', 'treadmill', 'other', array['glutes', 'calves', 'hamstrings']::text[], 'cardio'),
  ('Cycling', 'outdoor', 'other', array['quads', 'glutes']::text[], 'cardio'),
  ('Cycling', 'stationary', 'other', array['quads', 'glutes']::text[], 'cardio'),
  ('Elliptical', 'machine', 'other', array['quads', 'glutes']::text[], 'cardio'),
  ('Stair Climber', 'machine', 'other', array['glutes', 'quads', 'calves']::text[], 'cardio'),
  ('Rowing', 'machine', 'other', array['middle back', 'lats', 'quads']::text[], 'cardio'),
  ('Swim', 'pool', 'other', array['lats', 'shoulders']::text[], 'cardio'),
  ('Hike', 'outdoor', 'other', array['quads', 'glutes', 'calves']::text[], 'cardio'),
  ('Jump Rope', 'other', 'other', array['calves']::text[], 'cardio')
on conflict ((lower(name)), equipment) do update
  set muscles = excluded.muscles
  where public.exercises.muscles = '{}';

-- Tell the API about the new tables and columns right away.
notify pgrst, 'reload schema';
