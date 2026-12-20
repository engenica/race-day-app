-- Local development only: the organiser account used for testing.
insert into public.admins (email) values ('organiser@example.com') on conflict do nothing;
