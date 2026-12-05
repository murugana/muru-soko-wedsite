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

On every **production** deployment, `scripts/migrate.ts` (run by `vercel-build`) does the following. **Preview builds skip it**: they share the production database, so migrating there would change live data before the live code understands it (`scripts/migrate-policy.ts`; set `ALLOW_PREVIEW_MIGRATIONS=1` on a preview that has its own database):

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
> added your real admin(s) (role `admin` in the guest form or the guest list) and checked you can log in:
> 1. add the env var `DISABLE_TEST_ACCOUNTS` on Vercel (otherwise every deploy re-creates the test accounts):
>    `admin` turns off only the **Admin** test account (keeps `Guest / 0000` for checking the guest view; production
>    is set this way since Dec 2026), `true` turns off both; redeploy, and
> 2. delete the turned-off test account(s) in **Admin → Guests**.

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

## 6. Enter the guest list

There is **one procedure** for creating and updating guests — the admin forms, bulk entry and scripts/Claude all use it
(`POST /api/admin/guests/upsert`, details in [ARCHITECTURE.md](ARCHITECTURE.md#guest-upsert-procedure)). Every guest
field is its own named parameter:

```
firstName  lastName  phone  role  invitations  hotelName  stayingOnProperty  roomNumber  roommates  checkIn  checkOut  notes  partyName  partySize  partyAdults  partyKids  extraBed  arrivalFlight  arrivalAt  arrivalSelfArranged  kid  floorNeed  separateBeds  roomsWith
```

- `phone`: any format; guests log in with their last name + the **last 4 digits**. Last-name matching ignores case,
  spaces, hyphens, apostrophes and accents. Guests with two (or more) last names can sign in with the whole name or
  either part ("Viswanathan Thattamparambil", "Thattamparambil" or "Viswanathan"); the phone digits pick the right
  person. If two guests with the same phone ending share a surname word, that word alone won't sign either in (they
  use their full last name). When importing, a guest is found by the **whole** (last name, last 4 digits): existing
  guests are updated, new ones created — so always enter the full last name, a single part would create a second guest.
- `phone` = `-` (or blank in the guest form): a guest who won't log in, e.g. a child. They still show in their party
  and rooms; two such guests with the same last name are told apart by first name.
- `role`: `guest` (default) or `admin`. `stayingOnProperty`, `extraBed`: yes/no. Dates: `YYYY-MM-DD`.
- `invitations`: which events the guest is invited to — keys from [`content/invitations.json`](../content/invitations.json):
  `marriage` (wedding + reception), `reception` (reception only), `resort-events` (mixer, games…),
  `social-mixer`, `mehendi`. Several are fine (`mehendi; marriage` in a spreadsheet cell, a list in JSON). A guest with
  **no invitation** sees the **reception only**. Unknown keys are an error on that row (nothing is saved). The retired `all` is still
  accepted as shorthand for every invitation. The old
  name `tags` (parameter / column header) is still accepted. To add or rename an invitation, edit
  `content/invitations.json` (and redeploy); then tick it on events in **Admin → Events**.
- `partyName`: the household, e.g. `The Sharma family` — give everyone in a party the **same** name (case doesn't
  matter; a different capitalisation is saved with the existing party's spelling, and the preview marks names that
  start a **new party** so typos stand out); once one member enters their flight or says they'll make their own way,
  the whole party counts as done. `partySize`: 1–50, the number of people in the party.
- `partyAdults` / `partyKids`: how many adults and kids are in the party (0–50 each). Give them and `partySize` is
  set to adults + kids for you (only adults given → kids = 0; kids alone need the adults, given now or already saved).
  If you also give `partySize` it must add up, otherwise that row is an error ("Party size must equal adults + kids")
  and nothing is saved. `partySize` alone (the old way) still works: it keeps the saved adults/kids while they still add
  up to it and clears them when they don't. `-` / `null` in both clears the split (the size stays). Guests entered
  before the split existed just keep their party size. Guests see "The Sharma family · 4 people · 2 adults, 2 kids" on
  their Accommodation page (wording in `content/ui.json` → `accommodation`).
- `kid` = yes for a child. A party room whose occupants name kids then reads "2 adults, 2 kids" instead of "4 people".
- Arrival (usually entered by guests themselves on the Getting There page, but you can set it too): `arrivalFlight` (e.g.
  `EK 544`) with `arrivalAt` — a landing time like `2026-12-08 03:35`, read as **IST**, or an ISO time with a zone
  (`2026-12-08T03:35:00+05:30`) — or `arrivalSelfArranged` = yes for "they'll make their own way". A flight clears
  "own way" and vice versa; `-` in `arrivalFlight` clears the arrival.
- `hotelName` links the guest to a hotel in the **Hotels** tab (case doesn't matter; commas are fine). A name that
  doesn't exist yet creates that hotel; fill in its address, map link and coordinates in **Admin → Hotels**.
- Only the fields you give change; leaving a field out keeps its value. Clearing a value: `null` in JSON, `-` in a
  spreadsheet cell.

### In the admin site

- **One guest**: Admin → Guests → **Add a guest**, or **Edit** on a guest in the list (only changed fields are sent;
  changing the last name or phone ending signs that guest out).
- **Many guests**: type them straight into **Admin → Guests → Add guests (table)** (one row per guest; **Duplicate**
  copies a row for family members), or keep the list in a spreadsheet whose first row is the header above (**Copy header row** on the page
  gives it to you; [`content/seed/guests.sample.tsv`](../content/seed/guests.sample.tsv) is an example). Select the
  rows incl. the header, copy, and paste into the first cell of **Admin → Guests → Add guests (table)** → **Preview changes**. The
  preview shows every row as New / Update / No change / Error with the changed cells highlighted (and the old value).
  Nothing is saved until you click **Save N guests**; if any row has an error nothing is saved. Re-pasting the same
  list is safe. **Load existing guests** puts everyone into the table for bulk edits (only changed cells are saved).

### From a script, or Claude acting for you (API token)

1. Log in as an admin → **Admin → Test → API access** → name the token (e.g. `Claude`) → **Create token**. Copy it
   immediately — it is shown only once. It acts as you on the admin API only while you are an admin; **Revoke** it in
   the same place when it's no longer needed (it stops working at once).
2. Preview first (`dryRun: true` — nothing is written):

   ```bash
   export TOKEN='mst_…'   # the token from step 1
   curl -sS https://muru-soko-wedsite.vercel.app/api/admin/guests/upsert \
     -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
     -d '{"dryRun": true, "guests": [
           {"firstName": "Asha", "lastName": "Raman", "phone": "+91 98400 12345", "invitations": ["mehendi", "marriage"],
            "hotelName": "Fortune Beach Resort, ECR Chennai", "stayingOnProperty": true, "roomNumber": "214",
            "partyName": "The Raman family", "partyAdults": 2, "partyKids": 2},
           {"lastName": "Guest", "phone": "0000", "roomNumber": null}
         ]}'
   ```

   The response lists each guest with `action` (`create` / `update` / `unchanged` / `error`), the exact `changes`
   (`from` → `to`), `hotel.status` (`existing` / `new`) and per-field `errors`, plus a `summary`.
3. If the preview is right, send the **same body without `dryRun`**. It is all-or-nothing: with any row in error the
   response is `400` and nothing is saved. Up to 500 guests per request.

Wrong or revoked tokens get `401` (and count towards the login rate limit), a token whose admin was demoted gets `403`.

### Parties with more than one room

A party (everyone with the same `partyName`) can have several rooms — e.g. the son's family in one room and his parents
in another. Rooms are set **per party** with their own procedure, `POST /api/admin/parties/rooms` (same admin login or
API token, same preview-then-apply rule). In the admin site: **Admin → Guests → By party → Edit rooms** (or **Add
rooms**) on the party's card → fill one block per room → **Preview changes** → **Save rooms**.

```bash
curl -sS https://muru-soko-wedsite.vercel.app/api/admin/parties/rooms \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"dryRun": true, "parties": [
        {"partyName": "The Sharma family", "rooms": [
          {"roomNumber": "214", "occupants": "Ram, Priya + 2 kids", "people": 4, "extraBed": true},
          {"occupants": "Parents: Raghavan & Lakshmi", "people": 2, "notes": "Ground floor"}
        ]}
      ]}'
```

- `rooms` is the party's **whole** room list, in the order guests see it; sending it again replaces the list, `[]`
  removes all rooms. Fields (all optional): `roomNumber` (leave out = "Room to be assigned"), `occupants` (who's in it,
  free text), `people`, `extraBed` (true/false), and only if different from the party's: `hotelName`, `checkIn`,
  `checkOut` (`YYYY-MM-DD`), plus `notes`.
- `partyName` must match an existing party (case doesn't matter) — a typo is an error, nothing is created.
- The response shows each party's room changes (`add` / `update` with `from` → `to` / `remove` / `unchanged`) and a
  `summary`. If it looks right, send the **same body without `dryRun`**. All-or-nothing: any party in error → `400`,
  nothing saved. `GET /api/admin/parties/rooms` lists every party's rooms.
- Guests then see all their party's rooms on the **Accommodation** page, with their own room marked (matched by their own
  room number, else by their full name — or failing that their first name — in "who's in it"; write full names). Parties without rooms keep showing each guest's own room as
  before; notes like "3 adults, 2 rooms" are not read automatically.
- **Roommates from another party**: give both parties a room with the **same room number** (at the same hotel — leave
  "Hotel" empty for the resort). Each side then sees "Sharing with <who's in it> (<party>)" on that room, e.g.
  Swaminathan's room 214 "Swaminathan" + the Karthiks' room 214 "Karthik". Room numbers match ignoring capitals and
  spaces; rooms without a number never link. The preview says "Room 214 is also used by …" — a note, not an error.
  Change either number and the link is gone. **Admin → Guests → Room list** shows every room across parties sorted by
  room number, with everyone in it, to check the final room list.
Don't insert rows straight into the `guests` table (e.g. a Supabase dashboard upload): the login columns
`last_name_normalized` and `phone_last4` are computed by the procedure, and guests without them can't sign in.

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

**Arrival reminders**: Admin → Guests shows how many parties haven't added arrival details (neither a flight nor
"We'll get there ourselves"). **Remind missing guests** first shows exactly who it will reach (names under "Who gets
it") and lets you edit the message (defaults in `content/ui.json` → `arrival.reminderTitle` / `reminderBody`); it then
sends a push and an inbox message, linking to the arrival form, **only** to those guests. Scripts/Claude can do the same
with an API token: `POST /api/admin/notify/arrival-reminder` with `{"dryRun": true}` to preview, then `{}` (or
`{"title": "…", "body": "…"}`) to send.

Admins send messages from **Admin → Notify** by ticking which invitations get it (exact match on the guests' own
invitations — ticking "Mehendi" reaches only guests holding "Mehendi"; "No invitation set" reaches guests
without one). Nothing can be sent until at least one is ticked; the form shows how many guests it reaches. Creating /
editing an event with "notify guests" ticked pushes an update to everyone who can see that event, and automatic
reminders go to the same people. Phones that uninstalled the app or revoked
permission are cleaned up automatically.

**Past notifications** are all kept. Guests scroll back through everything they were sent on /notifications
("Show older", 30 at a time). In **Admin → Notify → Notifications**, *All notifications* lists every notification ever
sent (kind, text, time in IST, who it was addressed to, how many guests' phones got it), filterable by kind and by guest
(type a name — the list then shows exactly what that guest sees in their inbox); *My notifications* is your own inbox.
Scripts/Claude can read the same with an API token:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" "https://muru-soko-wedsite.vercel.app/api/admin/notifications?kind=arrival-reminder"
# → { "notifications": [ { "id", "kind", "title", "body", "url", "sentAt", "recipients", "audience",
#       "recipientGuestIds", "recipientNames", … } ], "nextCursor": "…" | null, "guest": null }
# next page: …&before=<nextCursor>; one guest's inbox: ?guestId=<guest id> (ids from GET /api/admin/guests)
```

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
| Example guest list for "Add guests (table)" (also offered as "Download sample") | `content/seed/guests.sample.tsv` |
| Photos & artwork | `public/images/` |

Edit on GitHub (pencil icon) or locally, commit to the main branch, and Vercel redeploys automatically.
