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
