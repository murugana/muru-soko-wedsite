# Architecture & Contract

Wedding web app for **Muru & Soko** (Murugan & Amanda) — Seattle couple marrying in Chennai, Dec 9–10 2026
at Fortune Beach Resort, ECR Chennai (ITC Group). This document is the contract between the frontend, backend and testing work.

## Stack

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, React 19, TypeScript 6), deployed on **Vercel** |
| Styling | Tailwind CSS v4 + CSS custom properties; self-hosted fonts via `@fontsource/*` (no runtime Google Fonts) |
| Database | Postgres via **Drizzle ORM**. Production: Supabase Postgres via postgres.js (reads `DATABASE_URL`, else the integration's `DATABASE_POSTGRES_URL`). Local dev / tests: embedded **PGlite** (no Docker needed) |
| Auth | Last name + last 4 digits of phone → signed JWT (`jose`, HS256) in httpOnly cookie `ms_session`, 400-day max-age |
| Push | Standard **Web Push** (VAPID, `web-push` lib) + service worker `public/sw.js`. Works on Android Chrome and on iOS 16.4+ once the site is added to the Home Screen |
| Reminders | `GET /api/cron/reminders` (Bearer `CRON_SECRET`), triggered every 5 min by cron-job.org (Vercel Hobby cron is daily-only; the GitHub Actions schedule is off to save minutes — `reminders.yml` is manual-only) |
| Tests | Vitest (unit-frontend [jsdom], unit-backend [node], integration [node + PGlite]) and Playwright e2e (iPhone, Pixel, desktop) |

## Content is separate from code

Everything a couple/organiser would edit lives in **`content/`** — never hard-code copy in components.

```
content/
  site.json              couple names, dates, venue, transport coordinator, donation link, timezones
  invitations.json       the invitation list, in order: { key, label, description, extendsDates? } (see Invitations)
  pages/*.md             menu pages (frontmatter: title, summary, order) — travel, accommodation,
                         packing, activities, gifts, transport
  seed/events.json       initial events, loaded into the DB by `npm run db:seed` (afterwards events are
                         managed in the admin UI / DB — the site never reads this file at runtime)
  seed/guests.sample.tsv documented sample sheet for "Add guests (table)" (header row = the upsert parameter names)
public/images/           artwork & photos
```

Real guest lists (names + phones) are **not** committed; admins enter them in the admin UI (Guests tab) or call the
guest upsert procedure over HTTP (see **Guest upsert procedure** below).

## Ownership (avoid editing another area's files)

| Area | Owner | Paths |
| --- | --- | --- |
| Shared types | lead (change with care) | `src/lib/types.ts`, this doc |
| Backend | backend agent | `src/server/**`, `src/app/api/**`, `drizzle/**`, `drizzle.config.ts`, `scripts/**`, `vercel.json`, `.github/workflows/**`, `tests/unit/backend/**`, `tests/integration/api/**`, `docs/DEPLOYMENT.md` |
| Frontend | frontend agent | `src/app/**` (except `api/`), `src/components/**`, `src/lib/**` (except `types.ts`), `public/**`, `tests/unit/frontend/**`, `tests/integration/ui/**` |
| Testing | testing agent | `vitest.config.ts`, `vitest.setup.ts`, `playwright.config.ts`, `e2e/**`, `tests/**` (fills gaps), `docs/TESTING.md` |

## Server data access (React Server Components)

`src/server/services.ts` exports (signatures are the contract):

```ts
getCurrentGuest(): Promise<GuestProfile | null>          // from ms_session cookie
listEventsForGuest(guest): Promise<WeddingEvent[]>       // published, audience-filtered, startsAt asc
listAllEvents(): Promise<WeddingEvent[]>                 // admin, incl. unpublished
getEventById(id): Promise<WeddingEvent | null>
listGuests(): Promise<GuestRecord[]>                     // admin
listNotifications(limit?): Promise<BroadcastNotification[]>  // newest first
listNotificationPage(guest, { before?, limit? }): Promise<NotificationPage>   // the guest's inbox, one page (see Notification history)
listAdminNotificationPage({ guestId?, kind?, before?, limit? }): Promise<AdminNotificationPage>  // admin; 404 HttpError for an unknown guestId
```

Pages call these directly for fast server rendering. Client components mutate via the HTTP API below.

## HTTP API

All JSON. Errors: `{ error: string, issues?: Record<string,string> }`. Admin routes return 401 when not
logged in and 403 for non-admins. **Managers** (role `manager`, formerly `viewer`; see **Roles**) may call the admin `GET` routes (events,
hotels, notifications, parties/rooms, rooms — `requireStaff`) — **not** `GET /api/admin/guests` (guest details are
admins-only); every route that changes something keeps
`requireAdmin` and answers them `403` ("Managers can look but not change anything"); token management and view-as are
admins only. The exceptions: managers may reply to and resolve help requests (`requireSupportStaff`) and send
"Remind missing guests" (`POST /api/admin/notify/arrival-reminder`, `requireStaff`). Every `/api/admin/*` route (except token management) also accepts
`Authorization: Bearer <admin API token>` instead of the session cookie — see **Admin API tokens**.

| Method & path | Auth | Body → Response |
| --- | --- | --- |
| `POST /api/auth/login` | — | `{ lastName, phoneLast4 }` → `200 { guest: GuestProfile }` + sets cookie; `lastName` may be the whole last name or any word / contiguous run of words of it (see Domain rules → Login); `400` invalid input; `401` no match or ambiguous; `429` too many attempts (10 failures / 15 min for that last name from that IP, or 50 from the IP across names — guests on shared venue Wi-Fi don't lock each other out) |
| `POST /api/auth/logout` | any | → `204`, clears cookie |
| `GET /api/me` | guest | → `{ guest: GuestProfile }` |
| `GET /api/me/arrival` | guest | → `ArrivalResponse` `{ arrival: Arrival \| null, selfArranged: boolean, party: PartyArrival }` |
| `PUT /api/me/arrival` | guest | `{ flightNumber, arrivalAt }` (UTC ISO; clears "own way"; both `null` clears everything), or `{ selfArranged: true }` ("We'll get there ourselves"; clears the flight) / `{ selfArranged: false }` (undo) → `ArrivalResponse`; `400` with `issues.flightNumber` / `issues.arrivalAt` / `issues.selfArranged` (flight and `selfArranged` together). When the guest's own answer really changed, every admin is notified afterwards (see **Arrival updates to admins**) |
| `GET /api/events` | guest | → `{ events: WeddingEvent[] }` (same as `listEventsForGuest`) |
| `GET /api/notifications` | guest | `?limit=` (≤200, default 50) → `{ notifications: BroadcastNotification[] }` (the latest only; kept for compatibility) |
| `GET /api/me/notifications` | guest | `?before=<cursor>&limit=1–100` (default 30) → `NotificationPage` `{ notifications: BroadcastNotification[], nextCursor: string \| null }` — the guest's whole inbox, newest first, page by page (see **Notification history**); `400` (`issues.before` / `issues.limit`). Never takes a bearer token |
| `GET /api/push/vapid-public-key` | — | → `{ key: string \| null }` |
| `POST /api/push/subscribe` | guest | `{ subscription: PushSubscriptionJSON }` → `201`. The first time a guest subscribes (`guests.push_backlog_sent_at` null, claimed atomically by `claimPushBacklog`), the latest 20 notifications in their inbox are pushed to that device, oldest first, after the response (`sendPushBacklog`) — so what was sent while they had no device still reaches them. Once per guest; guests who already had a device when drizzle/0017 ran are marked done |
| `DELETE /api/push/subscribe` | guest | `{ endpoint }` → `204` |
| `GET /api/admin/events` | admin | → `{ events }` (all) |
| `POST /api/admin/events` | admin | `EventInput & { notify?: boolean }` → `201 { event }`; `400` (`issues.audience`) when `audience` is missing / empty ("Choose at least one invitation"), or holds a key that isn't an invitation (a leftover `all` = every invitation) |
| `PATCH /api/admin/events/:id` | admin | `Partial<EventInput> & { notify?: boolean }` → `{ event }` (changing `startsAt` or `reminderMinutesBefore` resets `reminderSentAt`; `audience` follows the same rules as on create) |
| `DELETE /api/admin/events/:id` | admin | → `204` |
| `GET /api/admin/guests` | admin | → `{ guests: GuestRecord[] }` |
| `POST /api/admin/guests/upsert` | admin / token | **The guest procedure.** `{ guests: GuestUpsertInput[] (1–500), dryRun?: boolean }` → `GuestUpsertResponse`; `200`, or `400` (nothing saved) when a row has errors and it wasn't a dry run. See below |
| `POST /api/admin/guests` | admin | `GuestInput` → `201 { guest }`; `409` login key taken (runs the upsert procedure, create only) |
| `PATCH /api/admin/guests/:id` | admin | `Partial<GuestInput>` → `{ guest }` (runs the upsert procedure with `id`; `409` login key taken) |
| `DELETE /api/admin/guests/:id` | admin | → `204` |
| `GET /api/admin/parties/rooms` | admin / token | → `{ rooms: { [partyKey]: PartyRoom[] } }` (read fresh) |
| `POST /api/admin/parties/rooms` | admin / token | **The party rooms procedure.** `{ parties: PartyRoomsInput[] (1–200), dryRun?: boolean }` → `PartyRoomsResponse`; `200`, or `400` (nothing saved) when a party has errors and it wasn't a dry run. See **Party rooms** below |
| `GET /api/admin/rooms` | admin / token | → `{ rooms: RoomWithParties[] }` (the room list, each room with its party rooms; read fresh) |
| `POST /api/admin/rooms` | admin / token | **The room list procedure.** `{ rooms?: RoomInput[], remove?: string[] (labels), dryRun?: boolean }` → `RoomsResponse`; `200`, or `400` (nothing saved) when a room has errors and it wasn't a dry run. See **Room list** below |
| `GET /api/admin/hotels` | admin | → `{ hotels: HotelRecord[] }` |
| `POST /api/admin/hotels` | admin | `HotelInput` (`name`, `address?`, `mapUrl?`, `latitude?`+`longitude?`, `phone?`, `venueTravel?`, `venueDirectionsUrl?`) → `201 { hotel }`; `409` name taken (case-insensitive) |
| `PATCH /api/admin/hotels/:id` | admin | `Partial<HotelInput>` → `{ hotel }` (renaming carries its guests along) |
| `DELETE /api/admin/hotels/:id` | admin | → `204` (its guests are unlinked) |
| `GET /api/admin/view-as` | admin (cookie only) | → `{ guests: { id, name, partyName }[], current }` (every other guest, sorted; who is being viewed or `null`) |
| `POST /api/admin/view-as` | admin (cookie only) | `{ guestId }` → `{ guest: { id, firstName, lastName } }` + HttpOnly `ms_view_as` cookie (12 h); `400` yourself / bad id, `404` unknown. See **View as guest** |
| `DELETE /api/admin/view-as` | admin (cookie only) | → `204`, cookie cleared |
| `GET /api/admin/tokens` | admin (cookie only) | → `{ tokens: ApiTokenRecord[] }` (never secrets or hashes) |
| `POST /api/admin/tokens` | admin (cookie only) | `{ name }` → `201 { token: ApiTokenRecord, secret }` — the only time the secret is returned |
| `DELETE /api/admin/tokens/:id` | admin (cookie only) | → `204` revoked (idempotent); `404` unknown |
| `POST /api/admin/notify` | admin | `{ title, body, url?, audience: string[] }` → `{ notification: BroadcastNotification }`. `audience` = invitation keys, **required, at least one** (no implicit "everyone"), plus `none` for guests with no invitation set. Exact match on each guest's own keys (`mehendi` reaches only guests holding `mehendi`); push goes to those guests (+ admins) and only their inboxes show it. `400` (`issues.audience`) when it is missing / empty ("Pick at least one invitation …") or holds a key that isn't an invitation |
| `POST /api/admin/notify/arrival-reminder` | admin / manager / token | **"Remind missing guests".** `{ title?, body?, dryRun? }` (defaults: `content/ui.json` `arrival.reminderTitle` / `reminderBody`) → `ArrivalReminderResponse` `{ dryRun, title, body, url: "/travel#arrival", parties: MissingArrivalParty[], counts: { guests, parties }, notification? }`. Recipients = every guest of a party with no arrival answer (read fresh from the DB). Dry run sends nothing; a real call pushes to exactly those guests and records a `kind: "arrival-reminder"` inbox entry addressed to them; `409` when nobody is missing |
| `GET /api/admin/notifications` | admin / token | `?guestId=<uuid>&kind=<kind>&before=<cursor>&limit=1–100` (all optional; default 30) → `AdminNotificationPage` `{ notifications: AdminNotification[] (BroadcastNotification + recipientGuestIds + recipientNames), nextCursor, guest: { id, firstName, lastName, role } \| null }`. No filter = every stored notification; `guestId` = exactly that guest's inbox (same rule); `kind` = one of broadcast / reminder / event-update / arrival-reminder / arrival-update / support-request / support-update. `400` (`issues.guestId` / `kind` / `before` / `limit`), `404` unknown guest |
| `GET /api/support` | guest | → `{ requests: SupportRequest[] }` — the guest's own help requests (open first, newest activity first), each with its messages |
| `POST /api/support` | guest | `{ subject (≤120), message (≤4000) }` → `201 { request }`; every admin and manager is notified (`kind: "support-request"`); `400` with `issues.subject` / `issues.message` |
| `POST /api/support/:id/messages` | guest (creator) | `{ body }` → `{ request }`; `404` if it isn't theirs; writing on a resolved request reopens it. Everyone who acted on it is notified (`support-update`) |
| `GET /api/admin/support` | admin / manager / token | `?status=open\|resolved\|all` (default all) → `{ requests }`: open oldest-first, then resolved newest-first; `400` bad status |
| `POST /api/admin/support/:id/messages` | admin / manager / token | `{ body }` → `{ request }` (reply); the creator and everyone else who acted is notified; `404` unknown id |
| `POST /api/admin/support/:id/resolve` | admin / manager / token | `{ resolution }` (required) → `{ request }`; adds the resolution message, notifies the creator and everyone who acted; `409` already resolved |
| `GET /api/cron/reminders` | `Authorization: Bearer $CRON_SECRET` | → `{ sent: number, events: string[] }` |

`notify: true` on event create/update pushes an "event-update" notification to everyone in the audience
("state change → phone"). Clients also refetch on focus/visibility so open screens stay current.

### Guest upsert procedure

One well-defined procedure creates and updates guests — used identically by the admin Guests tab (single form and
"Add guests (table)"), scripts and Claude via HTTP. Core: `upsertGuests()` in `src/server/guest-upsert.ts`;
parameters: `GuestUpsertInput` in `src/lib/types.ts`, validated by `guestUpsertItemSchema` (`src/server/validation.ts`).

```jsonc
// POST /api/admin/guests/upsert
{ "dryRun": true, "guests": [
  { "firstName": "Asha", "lastName": "Raman", "phone": "+91 98400 12345", "invitations": ["mehendi", "marriage"],
    "hotelName": "Fortune Beach Resort, ECR Chennai", "stayingOnProperty": true, "roomNumber": "214" },
  { "lastName": "Guest", "phone": "0000", "roomNumber": null }
] }
// → 200
{ "dryRun": true,
  "results": [
    { "index": 0, "action": "create", "login": { "lastName": "Raman", "phoneLast4": "2345" },
      "hotel": { "name": "Fortune Beach Resort, ECR Chennai", "status": "existing" },
      "changes": { "firstName": { "from": null, "to": "Asha" }, "roomNumber": { "from": null, "to": "214" }, … } },
    { "index": 1, "action": "update", "guestId": "…", "login": { "lastName": "Guest", "phoneLast4": "0000" },
      "changes": { "roomNumber": { "from": "101", "to": null } } } ],
  "summary": { "created": 1, "updated": 1, "unchanged": 0, "errors": 0 } }
```

- **Parameters** (each its own JSON field; unknown fields are an error): `firstName`, `lastName`, `phone`, `role`
  (`guest`/`admin`), `invitations` (string[] of keys from `content/invitations.json`; a key not on the list is a
  per-field error; the legacy name `tags` is accepted as an alias — sending both is an error), `hotelName`, `stayingOnProperty`, `roomNumber`, `roommates`, `checkIn`,
  `checkOut` (`YYYY-MM-DD`), `notes`, `partyName`, `partySize` (1–50), `partyAdults`, `partyKids` (0–50 each),
  `extraBed`, `arrivalFlight`, `arrivalAt`,
  `arrivalSelfArranged`, `kid` (yes/no: the guest is a child — DB `guests.is_kid`, drizzle/0015), the room needs
  `floorNeed` (`first` = one flight up / `ground` = no stairs / null = any), `separateBeds` (yes/no) and `roomsWith`
  (the other guests this guest shares a room with: a list — or a comma-separated string — of guest ids or first + last
  names; each must be exactly one guest on the list or in the same request, not themselves; stored as guest ids
  (drizzle/0019), so a rename keeps the link; results report names; `[]` / null clears), and optional `id`. See [Room needs](#room-needs).
- **Arrival parameters** (`resolveArrival()`): `arrivalFlight` is normalised like the guest form ("ek 544" → "EK 544").
  `arrivalAt` is an ISO date-time with a zone (exact) or a wall-clock time without one — `2026-12-08 03:35` /
  `2026-12-08T03:35` — read in the wedding time zone (`site.json` `timezone`, IST); results report it in UTC ISO. A flight
  needs a time (given or already stored) and vice versa; `null` on one of the pair with the other omitted clears both. A
  flight clears `arrivalSelfArranged`; `arrivalSelfArranged: true` clears the flight and can't be sent together with one.
  Any arrival change stamps `arrival_updated_at`.
- **Party counts** (`resolvePartyCounts()` in `src/lib/party-counts.ts`, shared with the admin form): `partySize` is the
  total; `partyAdults` / `partyKids` the split (both null = unknown). Adults and/or kids set `partySize` = adults + kids
  (1–50); an omitted side keeps its stored value, and when it has none kids default to 0 while kids alone are an error
  on `partyAdults` (adults can't be guessed); `null` on one side next to a number = 0. `partySize` given with adults/kids
  must equal their sum, else an error on `partySize`: "Party size must equal adults + kids". `partySize` alone (legacy)
  keeps a stored split that still adds up and clears it (both null) otherwise; `partySize: null` clears all three.
  `null` for adults and kids (or one of them with the other omitted) clears the split and keeps the total unless it's
  given too. Results report every resulting change (e.g. `partyKids` 2 → 3 also lists `partySize` 4 → 5).
- **Party names** join an existing party's spelling (case / extra spaces ignored; the most common spelling among its
  members, as the admin picker shows it): "the  SHARMA family" is saved as "The Sharma family". Guests whose party name
  the same request changes don't count, so renaming every member of a party in one request keeps the new spelling.
  Each result with a party name reports `party: { name, status: "existing" | "new", members }` (other guests already
  in it) — "new" flags typos in the guest table preview.
- **Matching**: on the login key (normalized last name + last 4 phone digits), always the **whole** last name — unlike
  guest login, a part of a two-word surname does not match (no accidental merges); then `lastName`/`phone` only identify the
  guest and are not changed. With `id` the guest is targeted directly and `lastName`/`phone` may change — a changed
  login key bumps `token_version` (signs the guest out) and must not collide with another guest.
- **No login**: `phone: null` (`-` in the table, blank in the guest form) saves a guest who won't log in (e.g. a child;
  `guests.phone` / `phone_last4` NULL since drizzle/0015). They are listed in their party and rooms like anyone else
  (admin list: "No login"), never match a login, and are matched on last name + **first name** when re-sent without
  `id`. Giving them a phone later (by `id`) gives them a login.
- **Fields**: omitted = unchanged (a new guest gets the default: role guest, no invitation, `false`, empty); `null` =
  clear. `firstName` is required for a new guest. Invitations are lower-cased and de-duplicated. The single-guest
  routes (`POST /api/admin/guests`, `PATCH /api/admin/guests/:id`) take `invitations` too (alias `tags`).
- **Results**: `action` = `create` | `update` | `unchanged` | `error`; `changes` lists only fields that really change
  (`from` → `to`); `errors` maps field → message (`_` = the row). Rows of one request that share a login key (or
  target the same guest) → `error` on the later row.
- **Hotels**: matched case-insensitively by the `link_guest_hotel` trigger; `hotel.status` says `existing` or `new`
  (a new name creates a bare hotel on save — never in a dry run).
- **dryRun / all-or-nothing**: planning and writing run in one transaction. `dryRun: true` writes nothing (no guests,
  no hotels, no `data_versions` bump). Without it, if any row has an error nothing is written and the response is
  `400` with the same per-row results plus `error`. So a preview that passed is exactly what gets applied.
- **Admin guest table** ("Add guests (table)", `GuestTable` + `src/lib/guest-table.ts`): a client-side grid that builds
  the same parameters — one row per guest, one cell per parameter (columns in the TSV header order). Blank rows are
  skipped; a new row sends only its filled cells (`-` clears, yes/no cells are checkboxes, landing time is a
  `datetime-local` read as IST); a row from "Load existing guests" sends `id` + the cells that differ from the loaded
  values. A TAB-separated block pasted into a cell fills the grid (`guest-tsv.ts` parsing). "Preview changes" = dry
  run, mapped back to table rows by `index` (errors land on their cell); "Save N guests" re-sends the previewed
  parameters without `dryRun`, and only when the preview had no errors; any edit drops the preview. No API change.

### Party rooms

A party (guests sharing a party name, ignoring case / extra spaces) can have **several rooms** — "son + family + 2
parents" = two rooms. Rooms belong to the party, not to a guest: table `party_rooms` (drizzle/0009, hand-written,
idempotent) keyed by `party_key` = `partyKey(partyName)` (`src/lib/arrival.ts`), with `sort`, `room_number` (null = "to
be assigned"), `occupants` (free text: "Ram, Priya + 2 kids"), `people`, `extra_bed`, and — only when different from the
party's — `hotel_name` (display text, not linked to `hotels`), `check_in`, `check_out`, plus `notes`. A party with **no**
rows keeps showing its members' own room fields (`guests.room_number` / `roommates` / `extra_bed`), so existing data is
unchanged; accommodation notes like "3 adults, 2 rooms" are never parsed. Rows of a party whose name later changes are
no longer shown (re-send them under the new name).

**What a guest sees** (`src/lib/party-stay.ts`, loaded by `getGuestStay()` in `src/server/party-stay.ts` from cached
data): their **own stay first** — their party room when one is theirs (`ownRoomIndex`), whose number / hotel / dates win
over their own fields — then everyone else in the party grouped by hotel (own hotel first): every party room, plus
every member who isn't in one (name, hotel, room, dates from their guest record, so a party split across hotels shows
who is where even without party rooms). The home timeline adds the guest's own **check-in / check-out** (their own
dates at `site.json` `checkInTime` / `checkOutTime`, IST) as `StayCard`s linking to /accommodation; they are not
events (never featured, no reminders, no .ics). Not everyone stays at a hotel: a guest with **no stay** (no hotel, not
staying at the resort, no room — `hasStay()`) gets no check-in / check-out whatever dates are stored, and /accommodation
says "You don't have any accommodation registered with us." (`ui.json` → `accommodation.noStay`). New guests in the
admin form start with "Staying at the resort" unticked.

One procedure writes them — `setPartyRooms()` in `src/server/party-rooms.ts`, `POST /api/admin/parties/rooms` (admin
session or API token), used by the admin "By party" editor and scripts alike:

```jsonc
// POST /api/admin/parties/rooms
{ "dryRun": true, "parties": [
  { "partyName": "The Sharma family", "rooms": [
    { "roomNumber": "214", "occupants": "Ram, Priya + 2 kids", "people": 4, "extraBed": true },
    { "occupants": "Parents: Raghavan & Lakshmi", "people": 2, "checkIn": "2026-12-07" } ] } ] }
// → 200
{ "dryRun": true,
  "results": [ { "index": 0, "action": "update",
    "party": { "name": "The Sharma family", "key": "the sharma family", "members": [{ "id": "…", "firstName": "Ram", "lastName": "Sharma" }, …] },
    "rooms": [ { "index": 0, "action": "add", "from": null, "to": { "roomNumber": "214", … } },
               { "index": 1, "action": "add", "from": null, "to": { "roomNumber": null, … } } ] } ],
  "summary": { "updated": 1, "unchanged": 0, "errors": 0, "roomsAdded": 2, "roomsUpdated": 0, "roomsRemoved": 0 } }
```

- `rooms` is the party's **complete new list** (in display order); `[]` removes every room (the party falls back to the
  members' own rooms). Room fields: `roomNumber` (≤20), `occupants` (≤200), `people` (1–50), `extraBed`, `hotelName`,
  `checkIn`/`checkOut` (`YYYY-MM-DD`, check-out ≥ check-in), `notes` (≤500); all optional, omitted = empty; unknown fields
  are an error (`rooms.<i>.<field>`). Up to 20 rooms per party, 200 parties per request.
- `partyName` must be an existing party (some guest has it, any capitalisation) — otherwise an error, so typos never
  create orphan rooms; a party may appear once per request.
- Results compare room by position (`add` / `update` with `changes` / `remove` / `unchanged`); the party's `action` is
  `update`, `unchanged` or `error`. dryRun / all-or-nothing exactly like the guest upsert (one transaction; no write and no
  `data_versions` bump on a dry run; any error → `400`, nothing saved).
- Reads: `getPartyRooms(partyName)` (cache policy `partyRooms`, per party) for /accommodation and `listPartyRooms()`
  (`allPartyRooms`) for /admin; both depend on the `party_rooms` stamp (trigger in drizzle/0009, `TRACKED_TABLES`).
- Guest view: every room of the party, with the guest's own room marked (`ownRoomIndex`: the room whose number equals
  the guest's own room number, else the only room whose occupants name the guest's **full name** (whole words, any
  case/spacing), else the only room naming their first name). Write occupants as full names ("Jagadeeswaran Ramaiyer
  & Geetha Jagadeeswaran"; the owners prefer full names, first names alone read as informal) — the full-name step
  keeps a first name that is someone else's last name (Jagadeeswaran) from matching two rooms.
- **Kids:** guests ticked as kids (`kid`) count as kids in the room they belong to (`roomKids()`: members whose own
  room it is, by the same `ownRoomIndex` rule), so the room reads "2 adults, 2 kids" instead of "4 people"
  (`roomPeopleLabel()`; on /accommodation and the admin By party room lines). So name each person in `occupants`
  by full name ("Ram Jagadeeswaran, Divya Padmanabhan, Indira Ram & Eshaan Ram"), or give them the room number.

#### Shared rooms (one room, several parties)

A room can be shared by people from **different** parties (Swaminathan's parents in one room, Swaminathan in another
with a roommate from another party). No extra table or column: entries are linked by **room number + hotel**
(`linkPartyRooms()` in `src/lib/party-rooms.ts`, pure):

- Same room = room numbers equal ignoring case and all spaces (`roomNumberKey`: `" 2 14A "` = `"214a"`) **and** the same
  hotel (`hotelKey`): the entry's own `hotelName`, else its party's hotel (the hotel most of its members have,
  `partyInfoFrom()`), else the resort; the venue's names in `content/site.json` count as "the resort" too. Names compare
  ignoring case / extra spaces.
- Rooms without a number never link; a party never "shares" with itself; rows of a party no guest has any more
  (renamed) are left out. Only `party_rooms` entries link — a party without party rooms keeps its members' own
  `roommates` text.
- Result: `shares[partyKey][roomIndex]` = the **other** parties' entries in that room (`RoomShare`: `partyKey`,
  `partyName` (most common spelling), `roomIndex`, `occupants`, `people`), and `list` = the admin Room list
  (`RoomListEntry[]`: resort rooms first, then other hotels, room numbers in natural order (`9` < `10`), each with every
  party's entry and total people; unassigned entries last, one line each).
- Reads: `listRoomLinks()` — cache policy `roomLinks` (deps `party_rooms` + `guests`, since party names and hotels come
  from guests), one entry for everyone, built by two queries (all rooms + `party_name`/`hotel_name` of guests): no
  per-party or per-room queries. `/accommodation` uses `getRoomShares(partyName)` (that party's slice);
  `/admin` passes the whole thing to the Guests tab.
- Privacy: a guest's page renders only `occupants` + `partyName` of entries sharing **their** party's rooms
  ("Sharing with Karthik (The Karthiks)", copy `ui.accommodation.sharingWith`); nothing else of other parties.
- The procedure adds informational `warnings` per party (`{"rooms.0.roomNumber": "Room 214 is also used by Karthik
  (The Karthiks): both parties will see they share it."}`), computed on the state **after** the request (so two parties
  sent together warn about each other). Never an error, on dry runs and real saves alike. `GET
  /api/admin/parties/rooms` returns `{ rooms, shares, roomList }`, read fresh.

### Room list (rooms 1–40)

The couple's own list of booked rooms — 40 at the wedding resort (20 ground floor, 20 first floor), other hotels
later — in table `rooms` (drizzle/0013, hand-written, idempotent, `rooms` data_versions trigger): `label` (the couple's
number for the room, unique, matched ignoring case and spaces), `hotel_name` (null = the resort), `floor` (0 = ground,
1 = first, …), `bed_type` (`king` | `twin`), `extra_beds` (0–5), `room_number` (the **hotel's** number, null until the
hotel assigns it) and `notes`. Written only by `setRooms()` in `src/server/rooms.ts` (`POST /api/admin/rooms`, admin
→ Rooms tab): each room in `rooms` is created or **replaced** by label (omitted fields empty, `extraBeds` 0, `maxAdults` / `maxKids` 2 — maximum occupancy, drizzle/0019); each label
in `remove` is deleted; per-room diff (`add` / `update` with `changes` / `unchanged` / `remove` / `error`), dry run,
all-or-nothing. Removing a room that party rooms are assigned to warns; those party rooms become unassigned (FK
`party_rooms.room_label` → `rooms.label`, ON DELETE SET NULL, ON UPDATE CASCADE).

```jsonc
// POST /api/admin/rooms
{ "dryRun": true, "rooms": [ { "label": "1", "floor": 0 }, { "label": "21", "floor": 1, "bedType": "twin", "extraBeds": 1 } ] }
```

- **Assigning**: a party room's `room` (party rooms procedure, the editor's "Room in the room list", or the Rooms
  tab's Assign / Unassign) is a room-list label; an unknown label is an error. Warnings: another party is assigned the
  same room (`rooms.<i>.room`, a shared room — linked by label even without a hotel number), and a party room that
  needs an extra bed in a room with none (`rooms.<i>.extraBed`), and a room-list room that doesn't fit its guests'
  room needs (`rooms.<i>.needs`, below) or holds fewer people than are assigned (`rooms.<i>.capacity`).
- **Guests** (`effectiveRoom()` in `src/lib/rooms.ts`): an assigned party room shows the room's **hotel** number (or
  "Room to be assigned"), its floor with accessibility ("Ground floor — no stairs" / "First floor — reached by
  stairs", copy `ui.accommodation.floor*`) and "Extra bed" / "No extra bed" from the room. The couple's label and the
  bed type are admin-only.
- Reads: `listRooms()` (cache policy `rooms`); `roomLinks` also depends on `rooms`. The Rooms tab shows per-floor and
  assigned / free counts, a filter, a search (`searchRooms()` in `src/lib/rooms.ts`: "7" / "room 7" finds that room by
  label or hotel number; other text matches every word against hotel, notes, party names, occupants and the party's
  guests' names), each room's party rooms, and edit / remove / add.

### Room needs

Room needs belong to **guests** (admin only, never shown to guests): `floorNeed` (`first`: one flight up, or `ground`:
no stairs), `separateBeds`, and `roomsWith` (other guests, by id). Room-list rooms have the matching capabilities
(`floor`, `bedType`, and maximum occupancy `maxAdults` / `maxKids`, default 2 + 2). Pure helpers in `src/lib/room-needs.ts`; `linkPartyRooms(…, guests)` attaches them:

- A party room's needs are its guests' needs: the party's only room, else each guest's own room (`ownRoomIndex`).
  Room list entries carry `needs` ("Sahana Naresh: first floor (one flight up), separate beds; rooms with …") and
  `unmet` when the picked room-list room doesn't fit ("On the ground floor — X needs the first floor", "King bed — X
  needs separate beds"); unknown floor / bed type flags nothing. Saving party rooms warns the same (`rooms.<i>.needs`).
- **Rooms with** (`roomsWithGroups`): each guest's room and the rooms of everyone they share with are one room — a chain
  (A with B, C with A) is one group of any size — on one Room list line ("Shared with" for every party in it), even
  before a room is picked: an entry with no room of its own follows the group's room. One side is enough; the guest
  list shows the link on both guests (`sharesWith`). The admin form picks guests as chips (`RoomsWithPicker`; only
  real guests, never free text); the table / sheet column takes comma-separated full names.
- **Maximum occupancy** (`overCapacity`): a room holds at most `maxAdults` adults and `maxAdults + maxKids` people (a
  kid can take an adult's place). Adults / kids come from the party rooms' people counts and the members ticked as kids
  (`roomKids`). An assigned room over that shows "⚠ 3 adults, 1 kid — room holds 2 adults + 2 kids" (Room list, Rooms
  tab) and saving party rooms warns `rooms.<i>.capacity`.

### Notification history

Every notification is stored in `notifications` when it is sent (broadcast, event update, reminder, arrival reminder,
arrival update) and kept — nothing is ever pruned. Paging: `pageNotificationsDb()` (`src/server/notifications.ts`),
helpers in `src/lib/notification-feed.ts`.

- **Order + cursor**: newest first by `sent_at` desc, then `id` desc. A page's `nextCursor` is the last entry's
  `(sent_at, id)`, base64url-encoded; `sent_at` keeps the database's microseconds (`to_char(… 'US')`), since rows
  written by SQL can differ below a millisecond. The next page is `(sent_at, id) < cursor` (keyset, never OFFSET), so
  notifications sent between page loads never shift, repeat or skip entries. `nextCursor` is null when nothing older is
  left (the reader fetches `limit + 1` matches to know). A cursor we didn't issue → `400`.
- **Visibility**: a guest's pages (and the admin "by guest" filter) contain exactly what `notificationVisibleTo` allows
  — the inbox rule, unchanged (recipient list in SQL, audience in code). Because the audience can't be filtered in SQL,
  rows are read in keyset batches (3 × page size, ≥100) until the page is full — a bounded number of queries per page,
  no per-row queries.
- Guests never see `recipientGuestIds` (other guests' ids); the admin API adds them plus `recipientNames`, resolved
  from the cached guest list (`"(removed guest)"` for a deleted one).
- **Caching**: guest pages and "by guest" pages share the `guestNotifications` policy (deps `notifications` +
  `guests`), keyed by guest id + role + invitations + kind + cursor + page size, so an admin looking at a guest reuses
  that guest's entries; the unfiltered admin list uses `allNotifications` (deps `notifications`), keyed by kind +
  cursor + size. Any new notification bumps the `notifications` stamp and every page reloads. Entries per cursor are
  bounded by the cache's LRU size (2000).
- **UI**: /notifications renders the first page and a "Show older" button (`NotificationInbox`) that appends the next
  page. /admin → Notify → **Notifications** (`NotificationBrowser`): *All notifications* (every stored notification,
  filter by kind and by guest — a searchable picker over the cached guest list) and *My notifications* (the admin's own
  inbox, `/api/me/notifications`).

### Roles

`guests.role` is `guest`, `manager` or `admin` (text column, no DB constraint; set in the guest form's Role select, the
guest table's role column or the upsert procedure). `manager` was called `viewer` until migration 0016, which renamed
the stored values; the API still accepts `viewer` as input and saves it as `manager`, and old session tokens with
`viewer` read as `manager`.

- **manager**: opens /admin and sees it read-only — the page wraps the tabs in `ReadOnlyProvider`
  (`src/components/admin/ReadOnly.tsx`) and the admin components (`useReadOnly()`) hide their forms and Edit / Delete /
  Remove / Assign / Edit rooms buttons; the Notify send form, "Add guests (table)" and the Test tab (test tools, API
  tokens, view as guest) aren't rendered. The **Guests** tab is shown read-only, **without phone numbers**: the page
  replaces each phone with `"hidden"` on the server before it reaches the browser (a phone ending is a guest's login, so
  a manager could otherwise sign in as a guest and change their answers); the list shows "Can log in" / "No login".
  `GET /api/admin/guests` stays admins-only (403). Managers **can** use "Remind missing guests" and reply to / resolve
  support requests. A line "You can see everything here, remind guests about arrival details and help with support
  requests, but not change anything else." sits above the tabs. Authorization is on the server: `requireStaff()`
  (pages, `src/lib/session.ts`) / `requireStaff(req)` (GET routes, the arrival reminder) let managers in,
  `requireAdmin` refuses them (403). On guest pages a manager is an ordinary guest (own invitations, no admin copies of
  notifications); the menu shows the Admin link (`ms_role=manager`).
- An admin can't change their own role to anything but admin (upsert procedure and `PATCH /api/admin/guests/:id`).

### Support requests

Guests ask for help on **/support** (menu "Help"; copy in `content/ui.json` → `support`). Tables (migration 0016):
`support_requests` (guest, subject, status `open|resolved`, resolution, resolved by/at; cascades with the guest) and
`support_messages` (request, author — name and staff flag copied at write time so they survive the author's removal —,
kind `message|resolution|reopened`, body). Logic in `src/server/support.ts`; read fresh (not data-cached).

- **Guest**: new request form; their open and resolved requests, each a conversation with a reply box. Writing on a
  resolved request reopens it (a `reopened` message; resolution cleared).
- **Admin → Support** tab (`SupportQueue`, "Support (n)" while requests are open): filters Open / Resolved / All;
  each request shows who asked, the conversation, Reply and Resolve (a resolution message is required). Admins and
  managers can both act.
- **Notifications** (push + inbox, addressed only to the listed `recipient_guest_ids`): a new request →
  every admin and manager except the asker (`support-request`, links `/admin?request=<id>#support`). A reply,
  resolution or reopen → the creator plus everyone who has acted on the request (authored a message or resolved it),
  minus whoever did it (`support-update`; the creator's link is `/support#request-<id>`, helpers' the admin link).

### View as guest

**View as guest** (`AdminViewAs` → `ViewAsGuest`) sits below everything (after the footer) on every page, for admins
only — the owners asked for it there instead of Admin → Test. Pages stay static: the panel is a client island in
`src/app/(app)/layout.tsx` that shows only when the UI-only `ms_role` cookie says `admin`, and loads its guest list and
current state from `GET /api/admin/view-as` (admins only, cookie session; guests and managers get 403). Pick a guest → `POST /api/admin/view-as` sets the HttpOnly
`ms_view_as` cookie (the guest's id) and opens `/`. While it is set, and **only while the real session — checked against
the database — is an admin's** (`resolveViewer()` / `viewAsTarget()` in `src/server/auth.ts`):

- pages render as that guest: `getCurrentGuest()` (services) returns them, so home (dates + stay cookies re-sync), the
  menu pages' client islands, /accommodation, /notifications and `.ics` downloads are exactly theirs. /admin uses
  `getSessionGuest()` (always the real user), so the Admin link and page keep working;
- guest API routes (`requireGuest(req)`) answer `GET` / `HEAD` as that guest and refuse every other method with `403`
  (`VIEW_AS_READ_ONLY`), so a flight, "own way" or push subscription can never be saved for them (or for the admin);
- the panel shows "Viewing as …" with **Stop viewing as guest** (`DELETE`); the menu's "Viewing as …" line jumps to it
  (`#view-as`). Logout, a new login and a signed-out proxy pass clear the cookie; it expires after 12 hours.

### Admin API tokens

For programmatic callers (scripts, Claude via HTTP) that must prove admin rights without a browser session. Created
in **/admin → Test → API access** (`ApiTokens`), table `api_tokens` (drizzle/0006): `guest_id` (→ guests, cascade),
`name`, `token_hash` (SHA-256 hex; the secret is never stored), `prefix` (first 12 characters, for display),
`created_at`, `last_used_at`, `revoked_at`. Tokens look like `mst_` + 43 base64url characters (256 random bits).

- `requireAdmin(req)` (`src/server/auth.ts`) accepts `Authorization: Bearer <token>`: the hash is looked up (and
  compared in constant time); valid only if not revoked **and** the linked guest still exists with role `admin` at
  request time (demoting the admin → `403` immediately; deleting them deletes their tokens). `last_used_at` is updated.
  Unknown / malformed / revoked → `401`, recorded in `login_attempts` (bucket `(api-token)`) so failed bearer attempts
  count towards the per-IP limit (10 failures / 15 min / IP → `429` for token use). Never cached (no `data_versions` trigger needed).
- Only admin routes accept bearer tokens (`requireGuest` never does), so a token can't act as a guest session.
  Token management (`/api/admin/tokens*`) requires the browser session: a token can't list or mint tokens.

### Push payload

The server sends `PushPayload` JSON (`{ title, body, url?, tag? }`). `public/sw.js` shows it with
`showNotification(title, { body, tag, icon: '/icons/icon-192.png', badge: '/icons/badge-72.png', data: { url } })`
and focuses/opens `url` on click. Expired subscriptions (404/410) are deleted server-side.

## Domain rules

- **Login**: `lastName` compared case-insensitively, trimmed, diacritics/spaces/hyphens ignored;
  `phoneLast4` = last 4 digits of the stored phone. `(normalizedLastName, phoneLast4)` is unique.
  - **Multi-word last names** (`login()` / `pickLoginGuest()` in `src/server/auth.ts`, rules in
    `src/server/normalize.ts`): a guest matches when the phone ending matches **and** the typed name (normalized) equals
    the whole normalized last name **or** one word **or** any contiguous run of words of it. Words are split on spaces
    and hyphens/dashes (apostrophes and dots stay in the word). So "Viswanathan Thattamparambil" can sign in as
    `Viswanathan Thattamparambil`, `Thattamparambil` or `Viswanathan`; "de la Cruz" also as `la Cruz` / `de la` (not
    `de Cruz`: not contiguous). Single-word names behave exactly as before; a fragment of a word never matches.
  - **Lookup**: guests are selected by `phone_last4` in SQL (index `guests_phone_last4_idx`, drizzle/0011) and the name
    is matched in code.
  - **Ambiguity**: an exact whole-name match wins (at most one, the login key is unique). Otherwise exactly one guest
    must match by a part; if several do (same phone ending, shared surname word) the login fails with the same `401`
    text as any other miss (never hinting that several guests exist) and the server logs
    `[login] ambiguous last name … : N guests match`. Those guests sign in with their full last name or another part.
  - Rate limiting (10 failures / 15 min per last name + IP, 50 per IP; failures incl. ambiguous ones) and every error message are unchanged.
  - **Only login is lenient.** The guest upsert procedure (admin form / table / API, seeding) still matches the login
    key **exactly** (whole normalized last name + last 4 digits): a row with only one part of a surname is a different
    guest (created, not merged), so a partial name can never overwrite someone else's record.
- **Test accounts** (always seeded): `Admin` / `0000` (role admin, party "Admin" of 2), `Guest` / `0000` (role guest,
  party "Guest" of 1), both holding every invitation. The party name/size and invitations are only filled in where still empty,
  so admin edits stick. (`scripts/seed.ts` honours `SEED_GUEST_INVITATIONS` to set the Guest's invitations — the e2e
  server uses it, see docs/TESTING.md.)
- **Invitations** (replace the old free-form tags; rules in `src/lib/invitations.ts`, applied by `src/server/audience.ts`):
  - The list lives in `content/invitations.json` (ordered `{ key, label, description, extendsDates? }`): 
    `marriage` ("Wedding": ceremony + lunch), `reception` ("Reception"), `resort-events` ("Resort events
    (mixer, games…)"), `social-mixer`, `mehendi`. `reception` must exist; `none`, `admin-test` and `all` are
    reserved. **`all` ("Everything") is retired** (Dec 2026): drizzle/0014 gave every guest who held it all the other
    invitations, and anywhere a list of keys is read (stored tags, the API, scripts) a leftover `all` stands for every
    invitation on the list (`normalizeInvitations`). The guest form's invitation picker has a "Select all" button
    instead. Server code reads it via `INVITATIONS` (bundled), pages via `getInvitations()` (`src/lib/content.ts`).
  - **Guests** hold zero or more keys (column `guests.tags`, `invitations` in the API and types). Their *effective*
    invitations are their keys that are on the list; **no invitation → `["reception"]`** (keys no longer on the list,
    e.g. old tags, are ignored and flagged in the admin list).
  - **Events**: `events.audience` = the keys whose holders see it, **at least one** (no "everyone"; validated by the
    API and the event form). **A guest sees an event iff their effective invitations share a key with its audience**
    (`canSeeEvent`). Admins see every event. Events with the reserved audience `admin-test` (Admin → Test) are seen by
    admins only.
    drizzle/0008 filled the empty ("everyone") audiences of existing events: welcome-mixer → resort-events +
    social-mixer, beach-games → resort-events, muhurtham + wedding-lunch → marriage, reception → marriage + reception,
    any other → marriage (safe default); an event's empty audience that still turns up (direct SQL) is seen only by
    admins.
  - Everything per event follows the event rule: schedule, featured event + countdown, `/api/events`, `.ics` downloads
    (404 when not invited), the header dates, automatic reminders and event-update pushes (`guestIdsForEvent`), and
    their inbox entries. The event cache key (`audienceKey`) is role + effective invitations.
  - **Notifications** from Admin → Notify go to an explicit selection of keys (exact match on the guest's own keys,
    `none` = guests with no invitation set; `guestIdsForInvitations`, admins always get a copy); the inbox shows a
    broadcast by the same rule. Notifications recorded before invitations (empty audience) stay visible to everyone.
    The arrival reminder uses `recipient_guest_ids` (unchanged).
  - Admins see all events and every notification in their inbox (except notifications addressed to specific other
    guests via `recipient_guest_ids`, see **Arrival reminder**). Every stored notification, and what each guest can
    see, is browsable in /admin (see **Notification history**).
- **Guest dates** (header, home hero, schedule heading): `site.json` `dates` widened to the IST days of any event the
  guest can see that is for an invitation marked `extendsDates` in `content/invitations.json` (the Mehendi) — Mehendi
  invitees get "December 8 – 10, 2026", everyone else the couple's own `dates.display`. Other events (e.g.
  the welcome mixer) don't widen it. `guestDatesDisplay` in `src/lib/events.ts`.
- **Featured "next event" hero**: the soonest event among upcoming events (`endsAt ?? startsAt+2h` in the
  future), i.e. earliest `startsAt` — an event in progress stays featured until it ends. `CATEGORY_PRIORITY`
  only breaks exact start-time ties. Countdown targets its `startsAt`.
  If the featured event is in progress, show "Happening now".
- **Transport link**: show inline transport info/link on an event when
  `!guest.accommodation.stayingOnProperty || !event.onProperty`.
- **Hotels**: table `hotels` (name, address, Google Maps link, latitude/longitude, phone). A guest links to a hotel by
  name: `guests.hotel_name` is a foreign key to `hotels.name` (ON UPDATE CASCADE, ON DELETE SET NULL). A Postgres
  trigger (`link_guest_hotel`, drizzle/0003) trims the name, matches an existing hotel case-insensitively, or creates
  a bare hotel row, so the upsert procedure (admin forms, bulk entry, API) and direct edits in the Supabase dashboard all
  link the same way.
  The wedding venue (`venue.shortName` in `content/site.json`) is ensured as a hotel at deploy, with empty details
  filled from site.json. Guests see the address, phone and an "Open in Google Maps" link on /accommodation.
  Off-site hotels can have `venueTravel` ("3 km away, about 7–10 minutes depending on traffic") and
  `venueDirectionsUrl` (drizzle/0012): guests there (`stayingOnProperty` false) get a "Getting to the venue" section —
  where the events are, shuttles + "you can also book an Uber — {travel}", and a directions link (the resort's map link
  when the hotel has none). Copy: `ui.accommodation.venue*`.
- **Party & arrival**: guests have `partyName`, `partySize`, `partyAdults`, `partyKids` and `accommodation.extraBed`
  (admin form, upsert parameters of the same names, `extraBed`). Adults / kids are nullable smallint columns
  `party_adults` / `party_kids` with `CHECK (>= 0)` (drizzle/0010, hand-written, idempotent, **no backfill**: existing
  guests keep `party_size` with an unknown split); the guests trigger from 0002 already bumps the `guests` stamp. The
  upsert procedure keeps `party_size` = adults + kids whenever the split is set (see **Guest upsert procedure**).
  Display: /accommodation's Party row appends the split when known ("The Sharma family · 4 people · 2 adults, 2 kids";
  "1 adult" / "1 kid" singular, a zero side left out; copy `content/ui.json` → `accommodation.partyAdult(s)` /
  `partyKid(s)` / `partySplit`) and is unchanged ("… · 4 people") when it isn't; the admin Guests row shows the same line
  and the By party card adds "(2 adults, 2 kids)" after "party size 4" (members-on-list vs. size comparison unchanged). Guests enter their own flight + landing time at Chennai (MAA, in IST) on /travel
  (`ArrivalForm` → `/api/me/arrival`; the page stays pre-built), or tap **"We'll get there ourselves"** on the home
  banner (`guests.arrival_self_arranged`, drizzle/0007): no flight needed. Per guest the two are exclusive — saving a
  flight clears "own way" and vice versa (app rule; no DB constraint, so code still running without the column keeps
  working; readers let a flight win if both are ever set). Members of a party share its name (compared ignoring case and
  extra spaces, `partyKey()` in `src/lib/arrival.ts`): once **any** member has a flight **or** is making their own way,
  the party is done (`partyArrivalFor`; who counts: the guest's own answer, else the latest member flight, else a member
  making their own way). No party name = a party of one. While the party isn't done, the home page shows an "Important" banner at
  the very top linking to `/travel#arrival` (admins too, for their own party); /travel shows "You told us you'll make your own way"
  with Undo, or which party member answered.
- **Admin Guests tab** (all from the cached `listGuests()`; helpers in `src/lib/guest-groups.ts`): each row's arrival
  ("Arrival: EK 544 · …", "making their own way", "(entered by / set by X)" for party members, "not entered yet") and
  invitations as chips (`guest-invitations`; "No invitation set → reception only"; keys not on the list flagged);
  an **Invitation** filter (any / one key / "No invitation set", exact) and the search also matches invitation keys
  and labels;
  "N parties haven't added arrival details" (`missingArrivalParties`) with **Remind missing guests**; "N of M guests have
  notifications on" (≥1 push subscription; every guest counts, test accounts included — they're deleted before launch);
  filters "Show only missing arrival" and "Show only guests with no devices" (combine with each other and the search,
  which also matches the arrival line, e.g. "own way" or a flight number); a **By party** view (one card per party —
  guests without a party name are their own one-person cards, marked "(no party name)" — with members, "N on the list ·
  party size S" flagged "size differs" when they disagree (informative only), extra beds, the party's arrival and how many
  members have notifications on, and its **rooms** with an "Edit rooms" / "Add rooms" editor — see **Party rooms**; a
  party is shown when any member matches the filters). The guest form's party field
  suggests existing parties ("The Sharma family (2)") and says "Joins …" / "Will join …" (different capitalisation →
  saved with the existing spelling) or "New party" so typos stand out.
- **Arrival reminder**: recipients are the guests of parties that aren't done — admins are treated like everyone else
  (reminded only when their own party is missing; no admin copy). The inbox entry carries
  `notifications.recipient_guest_ids` (drizzle/0007): a guest's inbox shows a notification when its audience matches
  **and** the recipient list is empty or contains the guest — so admins don't see reminders addressed to others in their
  inbox (Admin → Notify → Notifications → *All notifications* lists everything, and filtering by a guest shows the
reminders addressed to them). The guest inbox cache is therefore keyed per guest. `arrival-update`
  entries use the same mechanism, addressed to the admins.
- **Arrival updates to admins** (`notifyAdminsOfArrivalChange`, `src/server/arrival-notify.ts`; text `arrivalNotice` in
  `src/lib/arrival-summary.ts`, templates `content/ui.json` `arrival.adminNotice*`): after a guest's PUT
  `/api/me/arrival` saves, the route compares the guest's own answer before/after (flight + landing instant, "own way",
  or nothing). If it changed — first flight, changed flight, "own way" (also from the home banner), or cleared (incl.
  **undoing "own way"**, which is announced as "Cleared their arrival details") — every admin gets a push
  (`tag: arrival-update-<guestId>`, url `/admin#guests`) and an inbox entry `kind: "arrival-update"` whose
  `recipient_guest_ids` are the admins **at send time** (so guests never see it; a later-promoted admin doesn't see older
  ones). E.g. title "Arrival: Priya Sharma (The Sharma family, party of 4)", body "EK 544, Tue 8 Dec 3:35 AM IST" /
  "Changed to EK 546, … (was EK 544, …)" / "Will make their own way to the venue" / "Cleared their arrival details". A
  save that changes nothing notifies nobody; with no admins nothing is recorded (an empty recipient list would mean
  everyone). Admin edits through the guest upsert procedure never notify. Push errors are caught and logged (the entry is
  still recorded with `recipients: 0`) and the route catches any other failure, so the guest's save never fails.
  Admin → Notify → Notifications lists them as "Arrival update" (*All notifications*, and *My notifications* for an
  admin who was one at send time).
- **Rooms** on /accommodation: when the guest's party has party rooms, the card lists all of them ("Your party's
  rooms", copy in `content/ui.json` → `accommodation`) instead of the guest's own Room / Sharing with / Extra bed lines.
- **Check-out** on /accommodation shows the date plus `checkOutTime` from `content/site.json` (11:00 AM).
- **Times** display in Asia/Kolkata (IST), with a subtle "Seattle: …" secondary time.

## Environment variables

See `.env.example`. Locally everything is optional (PGlite in `.data/pglite`, dev auth secret, push
sending becomes a logged no-op without VAPID keys). Tests use in-memory PGlite (`DATABASE_URL` unset,
`PGLITE_DIR=memory://`).

## Caching and the login gate

- `src/proxy.ts` (Next 16 "proxy", formerly middleware) redirects requests without a validly signed session cookie
  to `/login` before any page is served. It does not touch the database. It also keeps the UI-only, non-HttpOnly
  `ms_role` cookie (also set at login, cleared at logout) in sync so the static menu can show the Admin link.
  Authorization never relies on `ms_role`.
- The header's date range is per guest (see **Guest dates** below) but lives in the static layout, so it comes from
  the UI-only `ms_dates` cookie: set at login, re-synced by the (dynamic) home page on every visit (so invitation/event edits
  show up), cleared at logout and by the proxy when there is no valid session. An inline script applies it before
  first paint; without the cookie the header shows `site.json` `dates.display`. Display only, never authorization.
- Likewise the pre-built /transport page personalises for guests staying at the resort through the UI-only
  `ms_stay` cookie (`src/lib/stay.ts`): `resort` (staying on property and every event they can see is on property),
  `resort-away` (on property, but some event isn't, e.g. the Reception), absent otherwise. Set (or cleared) at login,
  re-synced by the home page (`SyncStay`), cleared at logout and by the proxy without a valid session. An inline script
  sets `data-stay` on `StayScope` before first paint; CSS picks the variant (resort guests never see the partner-hotel
  shuttles; everyone sees "Back to the airport" and the coordinator). Display only, never authorization.
- Content pages (travel, packing, activities, gifts, transport) are pre-built at deploy time. Home, accommodation,
  notifications, admin and login render per request. `src/route-policy.json` declares which is which, and
  `scripts/check-route-policy.mjs` enforces it after every build (also in `vercel-build`, CI and e2e).
- Server data is read through a version-checked in-memory cache (`src/server/cache.ts`): each entry records the
  `data_versions` stamps (Postgres triggers bump them on any write, including direct SQL) and a max age per policy.
  One small query per request validates entries. A new deployment starts with empty caches. Tracked tables: `events`,
  `guests`, `hotels`, `notifications`, `party_rooms`, `push_subscriptions`.
