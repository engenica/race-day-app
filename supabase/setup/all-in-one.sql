-- Each Way: complete database setup in one go.
-- Supabase dashboard > SQL Editor > New query > paste ALL of this > change the email on the last line > Run.

-- Each Way: tables, security rules and PIN-gated viewer access.
--
-- Who can do what:
--   * Organiser (admin): signs in with an email magic link / code. Their email must be in public.admins.
--     Admins can read and write everything.
--   * Founding-team viewers: no account. They type a shared PIN; the app calls viewer_snapshot(pin),
--     which returns a read-only copy of the race book if the PIN is right.
--   * Everyone else: nothing. Row level security blocks all direct table access for anonymous users.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table public.admins (
  email text primary key check (email = lower(email))
);

create table public.bets (
  id          text primary key,
  time        text not null check (time ~ '^\d{2}:\d{2}$'),
  course      text not null check (length(course) between 1 and 60),
  horse       integer not null check (horse between 1 and 99),
  stake       numeric(10,2) not null check (stake > 0 and stake <= 100000),
  type        text not null check (type in ('win', 'ew')),
  name        text not null check (length(name) between 1 and 60),
  odds        text not null default '' check (length(odds) <= 12),
  at          bigint,
  updated_at  timestamptz not null default now()
);

create table public.races (
  id          text primary key,
  time        text not null,
  course      text not null,
  runners     text not null default '',
  handicap    boolean not null default false,
  places      jsonb not null default '[]'::jsonb,
  sp          jsonb not null default '{}'::jsonb,
  nr          jsonb not null default '[]'::jsonb,
  terms       text not null default 'auto',
  settled     boolean not null default false,
  updated_at  timestamptz not null default now()
);

-- One row per person the organiser has marked as paid. key = lower-cased name.
create table public.paid (
  key         text primary key,
  name        text not null,
  net         numeric(10,2) not null,
  at          bigint,
  updated_at  timestamptz not null default now()
);

-- Single-row table holding the viewer PIN (bcrypt hash, never the PIN itself).
create table public.viewer_settings (
  id          integer primary key default 1 check (id = 1),
  pin_hash    text,
  updated_at  timestamptz not null default now()
);
insert into public.viewer_settings (id) values (1);

-- Wrong-PIN log, used to slow down guessing.
create table public.pin_attempts (
  id          bigint generated always as identity primary key,
  ip          text not null,
  at          timestamptz not null default now()
);
create index pin_attempts_ip_at on public.pin_attempts (ip, at);

-- ---------------------------------------------------------------- who is an admin

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------- row level security

alter table public.admins          enable row level security;
alter table public.bets            enable row level security;
alter table public.races           enable row level security;
alter table public.paid            enable row level security;
alter table public.viewer_settings enable row level security;
alter table public.pin_attempts    enable row level security;

-- Admins: full access to the race book. No policies for anon, so anon gets nothing.
create policy "admins manage bets"  on public.bets  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins manage races" on public.races for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins manage paid"  on public.paid  for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- An admin can see the admin list (used by the app to confirm "you're the organiser").
create policy "admins read admins"  on public.admins for select to authenticated using (public.is_admin());
-- viewer_settings and pin_attempts: no policies at all. Only the functions below touch them.

-- ---------------------------------------------------------------- live update pings

-- Any change to the race book sends a tiny "changed" broadcast on a public channel.
-- It carries no data: phones that hear it re-fetch through the normal (secured) paths.
create or replace function public.ping_changed()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', 'each-way', false);
  exception when others then
    null; -- never block a save because the ping failed; viewers also poll
  end;
  return null;
end;
$$;

create trigger bets_changed  after insert or update or delete on public.bets  for each statement execute function public.ping_changed();
create trigger races_changed after insert or update or delete on public.races for each statement execute function public.ping_changed();
create trigger paid_changed  after insert or update or delete on public.paid  for each statement execute function public.ping_changed();

-- ---------------------------------------------------------------- viewer PIN

-- Admin sets (or clears, with null/empty) the viewer PIN. 4 to 8 digits.
create or replace function public.set_viewer_pin(p_pin text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only the organiser can change the viewer PIN' using errcode = '42501';
  end if;
  if p_pin is null or p_pin = '' then
    update public.viewer_settings set pin_hash = null, updated_at = now() where id = 1;
    return;
  end if;
  if p_pin !~ '^\d{4,8}$' then
    raise exception 'The PIN must be 4 to 8 digits' using errcode = '22023';
  end if;
  update public.viewer_settings
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), updated_at = now()
   where id = 1;
end;
$$;

create or replace function public.viewer_pin_is_set()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_admin() and (select pin_hash is not null from public.viewer_settings where id = 1);
$$;

-- Read-only copy of the race book for PIN holders.
-- Returns {"ok": true, "bets": [...], "races": [...], "paid": [...]} or {"ok": false, "error": "..."}.
-- Errors are returned (not raised) so the wrong-PIN log entry is kept.
create or replace function public.viewer_snapshot(p_pin text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_ip   text;
  v_fail integer;
begin
  v_ip := coalesce(
    split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1),
    'unknown');

  select count(*) into v_fail from public.pin_attempts
   where ip = v_ip and at > now() - interval '15 minutes';
  if v_fail >= 10 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  select pin_hash into v_hash from public.viewer_settings where id = 1;
  if v_hash is null then
    return jsonb_build_object('ok', false, 'error', 'no_pin');
  end if;

  if p_pin is null or extensions.crypt(p_pin, v_hash) <> v_hash then
    insert into public.pin_attempts (ip) values (v_ip);
    delete from public.pin_attempts where at < now() - interval '1 day';
    return jsonb_build_object('ok', false, 'error', 'bad_pin');
  end if;

  return jsonb_build_object(
    'ok', true,
    'bets',  coalesce((select jsonb_agg(to_jsonb(b) - 'updated_at') from public.bets b), '[]'::jsonb),
    'races', coalesce((select jsonb_agg(to_jsonb(r) - 'updated_at') from public.races r), '[]'::jsonb),
    'paid',  coalesce((select jsonb_agg(to_jsonb(p) - 'updated_at') from public.paid p), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------- grants

revoke all on function public.is_admin()               from public, anon;
revoke all on function public.ping_changed()           from public, anon, authenticated;
revoke all on function public.set_viewer_pin(text)     from public, anon;
revoke all on function public.viewer_pin_is_set()      from public, anon;
revoke all on function public.viewer_snapshot(text)    from public;

grant execute on function public.is_admin()            to authenticated;
grant execute on function public.set_viewer_pin(text)  to authenticated;
grant execute on function public.viewer_pin_is_set()   to authenticated;
grant execute on function public.viewer_snapshot(text) to anon, authenticated;

revoke all on public.viewer_settings, public.pin_attempts from anon, authenticated;

-- Explicit table grants (newer Supabase projects don't always grant these by default). RLS still applies.
grant select, insert, update, delete on public.bets, public.races, public.paid to authenticated;
grant select on public.admins to authenticated;

-- Racecard: the day's races and runners, imported by the organiser (CSV) the day before.
-- Used to pick races from a list and to show horse names next to numbers.

create table public.racecard (
  id          text primary key,              -- race id + '-' + horse number
  race_id     text not null,
  time        text not null check (time ~ '^\d{2}:\d{2}$'),
  course      text not null check (length(course) between 1 and 60),
  race_name   text not null default '' check (length(race_name) <= 120),
  number      integer not null check (number between 1 and 99),
  horse       text not null check (length(horse) between 1 and 60)
);
create index racecard_race on public.racecard (race_id);

alter table public.racecard enable row level security;
create policy "admins manage racecard" on public.racecard for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.racecard to authenticated;

create trigger racecard_changed after insert or update or delete on public.racecard for each statement execute function public.ping_changed();

-- Swap the whole racecard in one go (all or nothing).
create or replace function public.replace_racecard(p_rows jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare n integer;
begin
  if not public.is_admin() then
    raise exception 'Only the organiser can change the racecard' using errcode = '42501';
  end if;
  delete from public.racecard where true;
  insert into public.racecard (id, race_id, time, course, race_name, number, horse)
  select r->>'id', r->>'race_id', r->>'time', r->>'course', coalesce(r->>'race_name', ''), (r->>'number')::int, r->>'horse'
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.replace_racecard(jsonb) from public, anon;
grant execute on function public.replace_racecard(jsonb) to authenticated;

-- Viewers get the racecard too (for horse names).
create or replace function public.viewer_snapshot(p_pin text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_ip   text;
  v_fail integer;
begin
  v_ip := coalesce(
    split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1),
    'unknown');

  select count(*) into v_fail from public.pin_attempts
   where ip = v_ip and at > now() - interval '15 minutes';
  if v_fail >= 10 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  select pin_hash into v_hash from public.viewer_settings where id = 1;
  if v_hash is null then
    return jsonb_build_object('ok', false, 'error', 'no_pin');
  end if;

  if p_pin is null or extensions.crypt(p_pin, v_hash) <> v_hash then
    insert into public.pin_attempts (ip) values (v_ip);
    delete from public.pin_attempts where at < now() - interval '1 day';
    return jsonb_build_object('ok', false, 'error', 'bad_pin');
  end if;

  return jsonb_build_object(
    'ok', true,
    'bets',     coalesce((select jsonb_agg(to_jsonb(b) - 'updated_at') from public.bets b), '[]'::jsonb),
    'races',    coalesce((select jsonb_agg(to_jsonb(r) - 'updated_at') from public.races r), '[]'::jsonb),
    'paid',     coalesce((select jsonb_agg(to_jsonb(p) - 'updated_at') from public.paid p), '[]'::jsonb),
    'racecard', coalesce((select jsonb_agg(to_jsonb(c)) from public.racecard c), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.viewer_snapshot(text) from public;
grant execute on function public.viewer_snapshot(text) to anon, authenticated;


-- Make the organiser check forgiving about stray spaces and capital letters on either side.
-- (An email typed or pasted into the Supabase table editor can pick up a trailing space,
-- which made the exact comparison fail even though the address looked identical.)

update public.admins set email = lower(btrim(email)) where email <> lower(btrim(email));

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where lower(btrim(a.email)) = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;

-- ---------------------------------------------------------------- the organiser
-- CHANGE THIS to the organiser's email (lower case), the same one you add under Authentication > Users.
insert into public.admins (email) values ('organiser@example.com') on conflict do nothing;
