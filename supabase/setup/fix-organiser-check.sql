-- Fixes "Not the organiser's account" when the email really is in public.admins.
-- Supabase dashboard > SQL Editor > New query > paste ALL of this > Run.
-- Safe to run more than once. It changes nothing except tidying the admins list and the organiser check.

-- 1. Tidy the admins list (strips stray spaces, lower-cases).
update public.admins set email = lower(btrim(email)) where email <> lower(btrim(email));

-- 2. Make the organiser check forgiving about spaces and capitals on both sides.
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

-- 3. Show the result: every organiser, and whether a matching sign-in account exists.
--    Both "has_sign_in_account" values should be true.
select a.email,
       length(a.email) as characters,
       exists (select 1 from auth.users u where lower(btrim(u.email)) = a.email) as has_sign_in_account
  from public.admins a
 order by a.email;
