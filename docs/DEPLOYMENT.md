# Deployment (Vercel + Supabase Postgres)

This guide takes the site from the GitHub repo **murugana/muru-soko-wedsite** to a live URL with a
database, logins, push notifications and automatic event reminders. Budget ~20 minutes.

## 0. What you need

- A GitHub account with access to `murugana/muru-soko-wedsite`.
- A free Vercel account (sign in with GitHub): <https://vercel.com>.
- Node.js 20+ on your computer (only to generate keys; any machine works).

## 1. Import the repository into Vercel

1. Vercel dashboard → **Add New… → Project**.
2. Pick **murugana/muru-soko-wedsite** (grant the Vercel GitHub app access to it if it isn't listed) → **Import**.
3. Framework preset: **Next.js** (auto-detected). Leave Build Command / Output Directory at their defaults.
   Vercel automatically runs the `vercel-build` script from `package.json`, which
   **applies database migrations and then runs `next build`**.
4. Don't deploy yet if it offers — or let it deploy and fail/run without a database; you'll redeploy in step 4.

## 2. Add the database (Supabase Postgres from the Vercel Marketplace)

1. In the project: **Storage** tab -> **Create Database** -> **Supabase** -> connect it to this project
   (Production + Preview). Pick a region near Chennai (e.g. Mumbai `ap-south-1` or Singapore).
2. The integration creates variables with a `DATABASE_` prefix. The app reads them automatically:
   - `DATABASE_POSTGRES_URL` - pooled connection (transaction pooler), used by the running site
   - `DATABASE_POSTGRES_URL_NON_POOLING` - direct connection, used for migrations at build time
   The other Supabase keys (`*_ANON_KEY`, `*_SERVICE_ROLE_KEY`, ...) are not used.

Any Postgres works: the app looks for `DATABASE_URL`, then `DATABASE_POSTGRES_URL`, then `POSTGRES_URL`
(and the matching `*_NON_POOLING` for migrations). Neon or another provider only needs `DATABASE_URL`.

On every deployment, `scripts/migrate.ts` (run by `vercel-build`):

- applies the SQL migrations in `drizzle/`,
- makes sure the two test accounts exist (**Admin / 0000** – admin, **Guest / 0000** – guest),
- loads `content/seed/events.json` into the events table **the very first time only** (afterwards events
  are managed in the admin UI; deleting all events will not bring the seed back).

## 3. Set the secrets (Settings → Environment Variables)

Add each of these for **Production** (and Preview if you use preview deployments):

| Name | Value | How to get it |
| --- | --- | --- |
| `AUTH_SECRET` | 32+ random characters | `openssl rand -base64 32` (or `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). **Required in production** – without it every page/API request errors. Changing it logs everyone out. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | VAPID public key | Run `npm run vapid:generate` in the repo → copy `publicKey` |
| `VAPID_PRIVATE_KEY` | VAPID private key | same command → copy `privateKey` (keep secret!) |
| `VAPID_SUBJECT` | `mailto:you@example.com` | any contact email of yours, prefixed with `mailto:` |
| `CRON_SECRET` | 16+ random characters | `openssl rand -hex 24`. Vercel Cron sends it automatically as `Authorization: Bearer …` |

Generate the VAPID pair **once** and keep it: if you change it later, every phone has to re-enable
notifications. Without VAPID keys the site works but push sending is a logged no-op (notifications still
appear in the in-app inbox).

## 4. Deploy

**Deployments** tab → latest deployment → **⋯ → Redeploy** (env var changes only apply to new deployments).
Watch the build log for `[migrate] postgres: migrations applied, test accounts ensured`.

Then open the site URL (e.g. `https://muru-soko-wedsite.vercel.app`) and log in with
last name **Admin**, last 4 digits **0000**. You land as an admin and can open the admin area.

> **Security – do this before sharing the link.** `Admin / 0000` is publicly guessable. Once you have
> imported/created your real admin(s) (role `admin` in the CSV or guest editor) and checked you can log in:
> 1. add the env var `DISABLE_TEST_ACCOUNTS` = `true` on Vercel (otherwise every deploy re-creates the test
>    accounts), redeploy, and
> 2. delete the **Admin** and **Guest** test accounts in **Admin → Guests**.

## 5. Event reminders (cron)

- `vercel.json` registers a Vercel Cron job for `/api/cron/reminders` once a day (the Hobby plan allows
  only daily crons). That's just a safety net.
- The real schedule is the GitHub Actions workflow `.github/workflows/reminders.yml`, which calls the
  endpoint **every 5 minutes**. Set up its secrets in GitHub:
  1. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**.
  2. `SITE_URL` = your production URL, e.g. `https://muru-soko-wedsite.vercel.app` (no trailing slash needed).
  3. `CRON_SECRET` = exactly the same value as on Vercel.
  4. **Actions** tab → enable workflows if prompted → "Event reminders" → **Run workflow** once to test;
     the log should show `{"sent":0,"events":[]}` (or the reminders it sent).

  GitHub may delay scheduled runs by a few minutes and pauses schedules in repos with no activity for 60
  days — push a commit or re-enable the workflow if that happens. Reminders are sent from
  `reminderMinutesBefore` before an event until 15 minutes after it starts, exactly once per event
  (changing an event's start time or reminder setting re-arms it).

- If you upgrade to Vercel Pro you can instead change the schedule in `vercel.json` to `*/5 * * * *`.

## 6. Import the guest list

1. Prepare a CSV in the format of [`content/seed/guests.sample.csv`](../content/seed/guests.sample.csv):

   ```
   firstName,lastName,phone,role,tags,hotelName,stayingOnProperty,roomNumber,roommates,checkIn,checkOut,accommodationNotes,partyName,partySize,extraBed
   ```

   - `phone`: any format; guests log in with the **last 4 digits**. `lastName` matching ignores case,
     spaces, hyphens, apostrophes and accents.
   - `role`: `guest` (default when empty) or `admin`.
   - `tags`: e.g. `family` or `"family, bride-side"` (quote fields that contain commas). Events with an
     audience are only shown/pushed to guests with a matching tag (empty audience = everyone).
   - `stayingOnProperty`: `true`/`false` (also yes/no). Dates: `YYYY-MM-DD`.
   - `partyName`: the household, e.g. `The Sharma family` — give everyone in a party the **same** name (case doesn't
     matter). Once one member enters their flight on the Getting There page, the whole party counts as done.
   - `partySize`: number of people in the party (1–50, empty = not set). `extraBed`: `true`/`false` (empty = no).
   - The last three columns are optional: older CSVs without them still import, and then leave those fields of
     existing guests unchanged.
   - Export from Google Sheets/Excel with **File → Download → CSV**.
2. Log in as an admin → **Admin → Guests → Import CSV** → paste the CSV → Import.
3. Rows are **upserted** by (last name, last 4 digits): existing guests are updated, new ones created.
   The result shows `created`, `updated` and per-row errors. Re-importing the same file is safe.

4. `hotelName` links the guest to a hotel in the **Hotels** tab (case doesn't matter). A name that doesn't exist yet
   creates that hotel; fill in its address, Google Maps link and coordinates in **Admin → Hotels**.

### Importing from a script

The same import is an API. Log in once as an admin to get the session cookie, then POST the CSV as JSON:

```bash
curl -c cookies.txt -H 'content-type: application/json' -d '{"lastName":"Admin","phoneLast4":"0000"}' https://muru-soko-wedsite.vercel.app/api/auth/login
```

```bash
jq -Rs '{csv: .}' guests.csv | curl -b cookies.txt -H 'content-type: application/json' --data-binary @- https://muru-soko-wedsite.vercel.app/api/admin/guests/import
```

The response is `{ "created": n, "updated": n, "errors": [...] }`. Don't insert rows straight into the `guests` table
(e.g. a Supabase dashboard CSV upload): the login columns `last_name_normalized` and `phone_last4` are computed by
the app, and guests without them can't sign in.

Real guest lists are never committed to the repo.

## 7. Push notifications on phones

Guests must log in and tap **Enable notifications** (the browser asks for permission).

- **iPhone / iPad (iOS / iPadOS 16.4 or newer)**: Web Push only works for sites added to the Home Screen.
  Open the site in **Safari** → Share button → **Add to Home Screen** → open the app from the new icon →
  log in → enable notifications. (In Chrome/Firefox on iOS, or in a normal Safari tab, it isn't available.)
  Check *Settings → Notifications → [site name]* if nothing arrives; Focus modes can silence them.
- **Android (Chrome, Edge, Samsung Internet, Firefox)**: works directly in the browser; installing the app
  ("Add to Home screen" / "Install app") is optional but recommended. If notifications were blocked, re-allow
  them via the padlock icon → Permissions → Notifications.
- **Desktop browsers** work too while the browser is running.

Admins can send a message to everyone from **Admin → Notify**; creating/editing an event with
"notify guests" ticked pushes an update to that event's audience. Phones that uninstalled the app or revoked
permission are cleaned up automatically.

## 8. Local development

```bash
npm install
cp .env.example .env.local   # optional – everything has local defaults
npm run db:seed              # creates .data/pglite (embedded Postgres) with test accounts + events
npm run dev
```

No Docker/Postgres needed: without `DATABASE_URL` the app uses PGlite in `.data/pglite` (set `PGLITE_DIR`
to change it). Migrations are applied automatically on first use. Delete `.data/` to start over.
To work against the production database locally, put its connection string as `DATABASE_URL` in `.env.local` and run `npm run db:migrate`.

Changing the schema: edit `src/server/db/schema.ts` → `npm run db:generate` (creates a new SQL file in
`drizzle/`) → commit it. The next deploy applies it.

## Changing content

All wording and data lives in [`content/`](../content) — no code changes needed:

| What | Where |
| --- | --- |
| Couple names, dates, venue, transport coordinator, donation link, time zones | `content/site.json` |
| Menu pages (travel, accommodation, packing, activities, gifts, transport) | `content/pages/*.md` (frontmatter `title`, `summary`, `order`) |
| Initial event schedule | `content/seed/events.json` – only loaded into an **empty, never-seeded** database; after launch edit events in the admin UI |
| Guest import format | `content/seed/guests.sample.csv` |
| Photos & artwork | `public/images/` |

Edit on GitHub (pencil icon) or locally, commit to the main branch, and Vercel redeploys automatically.
