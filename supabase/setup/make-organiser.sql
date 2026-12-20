-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Replace the email with the organiser's email (lower case). This is the only account that can edit.
insert into public.admins (email) values ('organiser@example.com') on conflict do nothing;

-- To hand over to someone else later:
-- delete from public.admins where email = 'old@example.com';
-- insert into public.admins (email) values ('new@example.com');
