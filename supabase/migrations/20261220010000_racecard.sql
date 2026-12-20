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
