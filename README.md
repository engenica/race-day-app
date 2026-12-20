# Each Way

The Stephen's Day race book: a phone web app for a friendly horse-racing party where one organiser takes every bet, enters the results, and settles up.

* **Organiser** (one login, email code or magic link): adds bets, enters results and SPs, marks people as paid, loads the racecard, sets the viewer PIN.
* **Founding team** (shared PIN, no account): watches bets, results and standings live. Read only.
* Everyone else sees only the PIN screen. The database refuses all direct access without the PIN or the organiser login.

Built with plain JavaScript + [Vite](https://vite.dev), [Supabase](https://supabase.com) (Postgres, auth, realtime) and hosted on [Netlify](https://www.netlify.com).

## Run it locally

```bash
npm install
npm test                 # betting maths + racecard parser
npm run dev              # http://localhost:5173
```

With no `.env.local`, the app runs in **local mode**: everything is saved in that browser only (Settings > Load example data to try it).

To run against a real database locally you need Docker  and the Supabase CLI:

```bash
npx supabase start       # local Postgres, auth, realtime and a test mailbox at http://127.0.0.1:54324
cp .env.example .env.local   # then paste the local URL and publishable key printed by `supabase start`
```

The local seed makes `organiser@example.com` the organiser. Create that user once with the local Studio or the auth admin API, then sign in and read the code from the test mailbox.

## Set up for real (once)

1. **Supabase**: create a project (region: Ireland / eu-west-1). In *SQL Editor*, paste `supabase/setup/all-in-one.sql` (change the email on its last line to the organiser's) and run it.
2. **Supabase auth**: *Authentication > Users > Add user* with the organiser's email. *Authentication > Sign In / Providers*: turn **off** "Allow new users to sign up". *Authentication > Emails > Magic Link*: paste `supabase/templates/magic_link.html` so the email includes the 6-digit code. *Authentication > URL Configuration*: set Site URL to the Netlify address.
3. **Netlify**: *Add new project > Import an existing project > GitHub*, pick this repo. Build settings come from `netlify.toml`. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (from Supabase *Project Settings > API Keys*), then deploy.
4. Open the site, sign in as the organiser, open **Settings**: set the viewer PIN, load the racecard CSV, copy the link for the founding team.

## Racecard CSV

One row per runner. Headings (first row): `time,course,number,horse` and optionally `race_name`. Semicolon or tab separated files from Excel work too. Settings > Template downloads an example. Uploading replaces the whole racecard; bets already taken are kept.

## How the data is protected

* Row level security is on for every table. Only signed-in users whose email is in `public.admins` can read or write bets, races, paid marks and the racecard.
* Viewers call `viewer_snapshot(pin)`, which checks the PIN against a bcrypt hash and returns a read-only copy. 10 wrong PINs from one address in 15 minutes locks that address out for 15 minutes.
* Changing the PIN signs all viewers out until they enter the new one.
* Live updates: any change fires a data-free "changed" broadcast; phones then re-fetch through the secured paths. Viewers also re-check every 20 seconds.

## Settle-up rules

Standard UK & Irish each-way place terms (auto from runners and handicap, or set by hand per race), non-runners refunded, the organiser is the bank, no Rule 4 deductions. See `src/logic.js` and `tests/logic.test.js`.
