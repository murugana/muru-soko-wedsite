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
hotels, notifications, rooms — `requireStaff`) — **not** `GET /api/admin/guests` (guest details are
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
| `GET /api/me/arrival` | guest | → `ArrivalResponse` `{ arrival: Arrival \| null, selfArranged: boolean, party: PartyArrival }` (`party.members`: each member's own answer + who gave it, `filledBy`) |
| `PUT /api/me/arrival` | guest | `{ flightNumber, arrivalAt }` (UTC ISO; clears "own way"; both `null` clears everything), or `{ selfArranged: true }` ("We'll get there ourselves"; clears the flight) / `{ selfArranged: false }` (undo); optional `applyTo`: party member ids ("Who is this for?") or `"unanswered"` (self + members with no answer) — without it only the guest's own answer changes → `ArrivalResponse`; `400` with `issues.flightNumber` / `issues.arrivalAt` / `issues.selfArranged` (flight and `selfArranged` together). When the guest's own answer really changed, every admin and manager is notified afterwards (see **Arrival updates to admins**); other party members whose answer changed are told who did it (see **Arrival updates to party members**) |
| `POST /api/auth/join` | — | `/join`: `{ code, firstName, lastName, phone (≥7 digits), partyName }` → `201 { guest }` + the session cookies (logged in straight away, like login). The code must be an active sign-up code (matched ignoring case, spaces, dashes); the guest is created through the upsert procedure with a NEW party (`partyName`) and the code's invitations (none = reception only), `signup_code_id` = the code and `welcome_pending` = true. `400 issues.code` unknown / switched-off code (counted like a failed login, under the pseudo name "(join code)": 10 per IP → `429`); `409 issues.loginInstead` when this last name + phone ending is already on the list (only told to code holders); `409 issues.partyName` when that party exists. Admins + managers get one "guest-signup" notice (`src/server/signup-codes.ts`) |
| `POST /api/me/welcome` | guest | The welcome questions are done or skipped → `204`; clears `welcome_pending` (the home page stops redirecting to `/welcome`). View-as `403` |
| `GET /api/admin/signup-codes` | admin / manager | → `{ codes: SignupCode[] }` (`id, code, label, invitations, active, createdAt`). Who joined with each: `GuestRecord.signupCodeId` in the guest list |
| `POST /api/admin/signup-codes` | admin | `{ code?, label?, invitations? }` → `201 { code }`. No `code` = a random 6-character one (no 0/O/1/I/L); a custom code is 4–20 letters / digits, stored upper case. `409` taken, `400` bad code / unknown invitation |
| `PATCH /api/admin/signup-codes/:id` | admin | `{ label?, invitations?, active? }` → `{ code }`; `active: false` stops new sign-ups (who joined stays recorded). `404` |
| `DELETE /api/admin/signup-codes/:id` | admin | `204`; `409` once anyone joined with it (switch it off instead), `404` |
| `GET /api/me/party` | guest | → `PartyView` `{ partyName, members: PartyMemberView[], resortName, hotels }` — the guest first, then the rest of their party (same rule as `partyKey()`) by name; each member: `guestId`, names, `kid`, `you`, `canLogin` (has a phone), `stay` (`resort` / `hotel` / `none` / `null` = not answered) + `hotelName`, `attending` (event ids among their own events, `null` = not answered), `needsTransport` (`null` = not answered), `events` (the events their invitations show), `editable` (not you and no phone: name / kid can be corrected, member can be removed) (`src/server/party.ts`) |
| `POST /api/me/party` | guest | `{ firstName, lastName, kid?, phone?, stay?, hotelName?, attending?, needsTransport? }` → `201 { party: PartyView, addedId }`. The new person gets the adder's **invitations** (so they choose from the same events) and exactly the answers sent — the add form sends, per question, the adder's answer ("Same as …" ticked) or the one set in the form; nothing is copied server-side. Answers are checked as in PATCH (hotel on the list, events among theirs). Adds someone to the guest's party through the upsert procedure (`createOnly`; no phone = no login, keyed by name); a guest without a party name gets `ui.json` `party.newPartyName` ("The {lastName} family") for both. `409` (`party.addConflict`) when they're already on the list; `400` bad phone. Staff get "guest-change" (and "transport-request" when added with `needsTransport: true`), the new member "party-update" |
| `PATCH /api/me/party/:id` | guest | `{ stay?: "resort" \| "hotel" \| "none" \| null, hotelName? (with "hotel": a Hotels-list name), attending?: uuid[] \| null, needsTransport?: boolean \| null, firstName?, lastName?, kid? }` → `PartyView`. Anyone in the party can answer for any member (`404` outside the party); names / kid only for `editable` members (`403`); `attending` must be among the member's own events (`400`). `stay` maps to upsert parameters: resort → `stayingOnProperty` + the venue's hotel name; hotel → `hotelName`; none → `noHotel`; `null` clears all three. Staff get "guest-change"; another member whose details changed gets "party-update"; an answer changed to `needsTransport: true` also sends staff "transport-request" |
| `DELETE /api/me/party/:id` | guest | Removes an `editable` member (no phone, not you) from the guest list → `PartyView`; `403` otherwise, `404` outside the party. Staff get "guest-change" |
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
| `GET /api/admin/rooms` | admin / token | → `{ rooms: RoomWithGuests[] }` (the room plan: each room with its guests, adults / kids, unmet needs and split "rooms with"; read fresh) |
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
| `GET /api/admin/notifications` | admin / token | `?guestId=<uuid>&kind=<kind>&before=<cursor>&limit=1–100` (all optional; default 30) → `AdminNotificationPage` `{ notifications: AdminNotification[] (BroadcastNotification + recipientGuestIds + recipientNames), nextCursor, guest: { id, firstName, lastName, role } \| null }`. No filter = every stored notification; `guestId` = exactly that guest's inbox (same rule); `kind` = one of broadcast / reminder / event-update / arrival-reminder / arrival-update / arrival-member / guest-change / guest-signup / party-update / support-request / support-update / transport-request. `400` (`issues.guestId` / `kind` / `before` / `limit`), `404` unknown guest |
| `GET /api/support` | guest | → `{ requests: SupportRequest[] }` — the guest's own help requests (open first, newest activity first), each with its messages |
| `POST /api/support` | guest | `{ subject (≤120), message (≤4000) }` → `201 { request }`; every admin and manager is notified (`kind: "support-request"`); `400` with `issues.subject` / `issues.message` |
| `POST /api/support/:id/messages` | guest (creator) | `{ body }` → `{ request }`; `404` if it isn't theirs; writing on a resolved request reopens it. Everyone who acted on it is notified (`support-update`) |
| `GET /api/admin/support` | admin / manager / token | `?status=open\|resolved\|all` (default all) → `{ requests }`: open oldest-first, then resolved newest-first; `400` bad status |
| `POST /api/admin/support/:id/messages` | admin / manager / token | `{ body }` → `{ request }` (reply); the creator and everyone else who acted is notified; `404` unknown id |
| `PATCH /api/support/:id/messages/:messageId` | the message's author (guest, admin or manager) | `{ body }` → `{ request }`; edits their own message or reply and marks it edited (`editedAt`). Nobody is notified; the request's last activity doesn't change. `409` for a resolution message (never editable); `404` for anyone else's message; `403` while viewing as a guest |
| `POST /api/admin/support/:id/assign` | admin / manager | `{ assigneeId }` (an admin or manager) → `{ request }`; recorded in History; the new assignee is notified (`support-update`, "{name} assigned you: …") unless they assigned themselves. Same assignee → no change. `400 issues.assigneeId` if not an admin / manager |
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
    "hotelName": "Fortune Beach Resort, ECR Chennai", "stayingOnProperty": true, "room": "14" },
  { "lastName": "Guest", "phone": "0000", "room": null }
] }
// → 200
{ "dryRun": true,
  "results": [
    { "index": 0, "action": "create", "login": { "lastName": "Raman", "phoneLast4": "2345" },
      "hotel": { "name": "Fortune Beach Resort, ECR Chennai", "status": "existing" },
      "changes": { "firstName": { "from": null, "to": "Asha" }, "room": { "from": null, "to": "14" }, … } },
    { "index": 1, "action": "update", "guestId": "…", "login": { "lastName": "Guest", "phoneLast4": "0000" },
      "changes": { "room": { "from": "7", "to": null } } } ],
  "summary": { "created": 1, "updated": 1, "unchanged": 0, "errors": 0 } }
```

- **Parameters** (each its own JSON field; unknown fields are an error): `firstName`, `lastName`, `phone`, `role`
  (`guest`/`admin`), `invitations` (string[] of keys from `content/invitations.json`; a key not on the list is a
  per-field error; the legacy name `tags` is accepted as an alias — sending both is an error), `hotelName`, `stayingOnProperty`, `room` (a room-list label, see [Rooms](#rooms-one-per-guest)), `checkIn`,
  `checkOut` (`YYYY-MM-DD`), `notes`, `partyName`, `partyAdults`, `partyKids` (0–50 each), `arrivalFlight`, `arrivalAt`,
  `arrivalSelfArranged`, `arrivalAlsoFor` (party members — ids or full names — who get the row's resulting arrival
  answer too, given by this guest; a member whose own row in the request sets an arrival is an error), `kid` (yes/no: the guest is a child — DB `guests.is_kid`, drizzle/0015), the room needs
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
- **Party counts** (`resolvePartyCounts()` in `src/lib/party-counts.ts`, shared with the admin form): `partyAdults` /
  `partyKids`; the party's size is their sum (not stored). Giving either sets both (1–50 in total); an omitted side
  keeps its stored value, and when it has none kids default to 0 while kids alone are an error on `partyAdults`;
  `null` on one side next to a number = 0; `null` for both clears them. They are a **party fact**: the trigger
  `guests_party_sync` (drizzle/0020) copies a change to every member, and a guest joining a party takes its counts.
  Two rows of one request giving one party different counts are an error. `partySize` is no longer a parameter.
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

### Rooms (one per guest)

One fact per person (drizzle/0020, Dec 2026): `guests.room_label` → `rooms.label`, the room-list room the guest sleeps
in (FK ON DELETE SET NULL, ON UPDATE CASCADE). The hotel, the hotel's room number, the floor, the extra bed and who
shares the room are all worked out from the room and the other guests in it. Retired in 0020: party rooms (table
`party_rooms`, `POST /api/admin/parties/rooms`), `guests.room_number` / `roommates` (free text per guest),
`guests.party_size` (= adults + kids) and `guests.extra_bed`. 0020 carried the data over before dropping it: the
guests a party room's "who's in it" named (full names, within the party) became "rooms with" each other and a party
room linked to a room-list room put them in that room. (0020's per-guest `needs_extra_bed` and its capacity triggers
were retired again in 0021: the extra bed is the room's — see below.)

- **Putting guests in rooms**: the guest upsert procedure's `room` (a room-list label, matched ignoring case and
  spaces; an unknown label is an error; `null` = not roomed) — from the guest form's Room picker, the table's Room
  column, the Rooms tab's "Put in room" / "Take out" (any number of ticked guests — a whole party or a "rooms with" group — at once), or scripts.
- **Extra bed** (one bit per room, drizzle/0021–0022; `extraBedAuto()` / `extraBedNeeded()` in
  `src/lib/room-needs.ts`): the room's "Extra bed needed" tick. Automatic (`rooms.extra_bed_needed` null): ticked when
  the room has more adults than its beds sleep (`maxAdults`, default 2) — i.e. a 3rd adult — or any kid (guests ticked
  `kid`). The admin can tick / untick it per room (true / false, e.g. unticked for a baby; also on an empty room); the
  choice stays while the room's guests change, until "Automatic again". The site records the requirement only — it
  doesn't track the hotel (`rooms.extra_beds`, "arranged with the hotel", was dropped in 0022). The bit is shown on
  the Rooms tab (row tick box + header list of rooms that need one), in the Directory (every guest in the room) and to
  guests ("Extra bed" on /accommodation).
- **Capacity** (`overCapacity()`): the beds sleep `maxAdults` adults and the extra bed 1 more adult or 2 kids (a kid
  can also take a free place in the beds): 3 adults, or 2 adults + 2 kids, fit a standard room. A fuller room is
  **never refused** — it is flagged ("4 adults — room sleeps 2 adults + an extra bed (1 adult or 2 kids)") on the Rooms
  tab and as a warning on `room` ("Room 7 is over capacity: …"); making a room's beds smaller than its guests is a
  warning too (`setRooms()`).
- **What a guest sees** (`src/lib/party-stay.ts`, loaded by `getGuestStay()` in `src/server/party-stay.ts` from cached
  data — the room list and the guest list; only names, parties and rooms of others are used): their **own stay first**
  (their room's hotel — the resort when the room has none — with the hotel's number, floor with accessibility
  "Ground floor — no stairs" / "First floor — reached by stairs", "Extra bed" when the room's bit is ticked, and "Sharing
  with" = the other guests in the room, any party: "Karthik Iyer (The Iyers)"); else their own hotel. Then the party
  grouped by hotel (own hotel first): each room a member is in (the members in it, anyone of another party sharing it,
  adults / kids in it, extra bed or not, floor) and each member without a room (name, dates when they differ). The
  couple's own labels and bed types are admin-only. The home timeline adds the guest's own **check-in / check-out**
  (their dates at `site.json` `checkInTime` / `checkOutTime`, IST) as `StayCard`s linking to /accommodation; not
  events (never featured, no reminders, no .ics). A guest with **no stay** (no hotel, not at the resort, no room —
  `hasStay()`) gets none, and /accommodation says `ui.accommodation.noStay`.
- **Admin**: the Rooms tab (`RoomsAdmin`, data `roomPlan()` in `src/lib/rooms.ts`, also `GET /api/admin/rooms`): each
  room with its guests, adults / kids, its "Extra bed needed" tick box ("(your choice)" when it differs from the
  automatic rule), the guests' needs, what the room doesn't meet (floor, beds), "rooms with" it splits, an
  over-capacity flag; per-floor / assigned / extra-bed counts, filters
  (free, ground, first, issues), a search (`searchRooms()`: "7" / "room 7" finds that room by label or hotel number;
  other text matches every word against hotel, notes, party names and guests' names); then the guests with a stay but
  no room yet, by party (`unroomedParties()`). The By party card lists the party's rooms (`PartyRooms`, read-only,
  "Shared with …" when another party is in one) and members not roomed yet. The Directory shows each guest's room,
  "shared" and the room's extra bed (Yes / No; searching "extra bed" finds them).

### Room list (rooms 1–40)

The couple's own list of booked rooms — 40 at the wedding resort (20 ground floor, 20 first floor), other hotels
later — in table `rooms` (drizzle/0013, hand-written, idempotent, `rooms` data_versions trigger): `label` (the couple's
number for the room, unique, matched ignoring case and spaces), `hotel_name` (null = the resort; the Rooms tab picks it
from the Hotels tab's hotels), `floor` (0 = ground,
1 = first, …), `bed_type` (`king` | `twin`), `extra_bed_needed` (null = automatic, true / false = the admin's tick;
drizzle/0021, the Rooms tab row's "Extra bed needed" tick box + "Automatic again"; `extra_beds` was dropped in 0022),
`max_adults` (adults the beds sleep, default 2, drizzle/0019; `max_kids` was dropped in 0021), `room_number` (the **hotel's** number, null
until the hotel assigns it) and `notes`. Written only by `setRooms()` in `src/server/rooms.ts` (`POST
/api/admin/rooms`, admin → Rooms tab): each room in `rooms` is created or **replaced** by label (omitted fields empty,
`extraBedNeeded` null, `maxAdults` 2); each label in `remove` is deleted (its guests become not roomed — a
warning); per-room diff (`add` / `update` with `changes` / `unchanged` / `remove` / `error`), dry run, all-or-nothing.

```jsonc
// POST /api/admin/rooms
{ "dryRun": true, "rooms": [ { "label": "1", "floor": 0 }, { "label": "21", "floor": 1, "bedType": "twin", "extraBedNeeded": true } ] }
```

Reads: `listRooms()` (cache policy `rooms`).

### Room needs

Room needs belong to **guests** (admin only, never shown to guests): `floorNeed` (`first`: one flight up, or `ground`:
no stairs), `separateBeds` and `roomsWith` (other guests, by id). Room-list rooms have the matching capabilities
(`floor`, `bedType`); the extra bed and capacity are the room's (see **Rooms (one per guest)**). Pure helpers in `src/lib/room-needs.ts`:

- `unmetNeeds()`: what a room doesn't meet for the guests in it ("On the ground floor — X needs the first floor",
  "King bed — X needs separate beds"); unknown floor / bed type flags nothing. Putting a
  guest in a room that doesn't fit is allowed with a warning on `room`.
- **Rooms with**: one side is enough (`sharesWith` shows the link on both guests). The Rooms tab offers a party's
  "rooms with" group in one go and flags a room that splits one ("X rooms with Y, who is not roomed yet / in room 8").
  The admin form picks guests as chips (`RoomsWithPicker`; only real guests, never free text); the table / sheet
  column takes comma-separated full names.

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
  Remove / Put in room / Take out buttons; the Notify send form, "Add guests (table)" and the Test tab (test tools, API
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
kind `message|resolution|reopened`, body, `edited_at` — migration 0025), `support_requests.assignee_id` and
`support_history` (request, actor name, kind `created|assigned|replied|edited|resolved|reopened`, from / to text, time,
`seq` for same-instant order — migration 0026, which also builds History for existing requests from their messages and
assigns each to its resolver, else the last helper who replied). Logic in `src/server/support.ts`; read fresh (not data-cached).

- **Guest**: new request form; their open and resolved requests, each a conversation with a reply box. Writing on a
  resolved request reopens it (a `reopened` message; resolution cleared).
- **Admin → Support** tab (`SupportQueue`, "Support (n)" while requests are open): filters Open / Resolved / All;
  each request shows who asked, the conversation, Reply and Resolve (a resolution message is required). Admins and
  managers can both act.
- **Assignee**: new requests start unassigned ("Unassigned — choose someone"); nothing assigns them automatically,
  not even replying or resolving. Any admin or manager can assign or reassign it ("Assigned to" picker) or resolve it,
  whoever it's assigned to. The new assignee is notified; after that they're notified of activity like everyone who acted.
- **History** (Admin → Support only; never sent to guests — `SupportRequest.staff`): opened,
  assigned (from → to), replied, edited (old and new text), resolved, reopened; a collapsed "History (n)" section in
  each request.
- **Editing**: everyone can edit their own messages and replies (an "Edit" link under each; saved ones show "· edited").
  A resolution message can't be edited. Editing notifies nobody and doesn't reopen or re-sort the request.
- **Notifications** (push + inbox, addressed only to the listed `recipient_guest_ids`): a new request →
  every admin and manager except the asker (`support-request`, links `/admin?request=<id>#support`). A reply,
  resolution or reopen → the creator, the assignee and everyone who has acted on the request (authored a message or resolved it),
  minus whoever did it (`support-update`; the creator's link is `/support#request-<id>`, helpers' the admin link).

### Treasure hunt

Guests find printed QR codes in order; the clue on each code leads to the next one. Scanning the right next code is the
proof (nothing is typed). Tables (migration 0027): `hunt_steps` (position 1…n, unique; `token` — the unguessable part of
the code's link `/hunt/<token>`, 16 base64url characters; `question` — the clue shown once the code is found, editable
any time, so codes can be printed first), `hunt_progress` (one row per player: `found` = how many codes they've found,
in order; started / finished times; cascades with the guest) and `hunt_settings` (one row: `open`, `signup_code_id`).
Logic in `src/server/hunt.ts`, the state machine in `src/lib/hunt.ts` (`scanOutcome`); read fresh (not data-cached).

- **State**: one number per player. Scanning code `p` with `found = f`: `p = f + 1` → move on (`started` for code 1,
  `finished` for the last code, else `advanced`); `p ≤ f` → `already-found`; `p > f + 1` → `out-of-order` ("This is
  not the right answer. Keep looking!"). Nothing but the next code changes anything. The move is a conditional update
  (`where found = p − 1`; code 1 is an insert … on conflict do nothing), so two scans at once count once.
- **Scanning**: `/hunt/<token>` renders the player's page and POSTs `/api/hunt/scan` from the browser (never a side
  effect of loading the page, so link previews can't play), then replaces the address with `/hunt`. Signed out, the
  proxy sends `/hunt/<token>` to `/login?next=/hunt/<token>`: "Sign in to play", and, when the hunt has an active sign-up
  code, "Sign up to play" → `/join?code=…&next=…` → `/welcome?next=…` → back to the code. `next` must match
  `safeHuntPath` (only `/hunt/<token>`; no open redirects).
- **Open / closed**: while closed, guests' scans return `closed` ("starts soon"); admins and managers can still play to
  test (`preview`).
- **Codes** (Admin → Hunt, admins only): "Make / Add codes" appends at the end (a locked transaction, so positions never
  collide); only the last code can be deleted, and only while nobody has found it — printed codes never change. QR codes
  are drawn in the browser (`qrcode`, `HuntQr`) from the page's own origin; `/hunt-codes` prints one per page titled
  "<couple> · Treasure hunt" with the step number small in a corner (for whoever hides them, not in the title).
- **Players** (Admin → Hunt): the leaderboard (finished first by time, then codes found) with full names and parties,
  and Reset (starts a player over).
- **Leaderboard on /hunt** (Dec 2026, owners' request): every signed-in guest sees the same ranking under their own
  board (`HuntView.leaderboard`), with short names only — first name, then the initial of every other name
  (`leaderboardName`: "Vaisagh Vasudevan Thampi" → "Vaisagh V T") — "Finished in …" or "n of N found", and their own
  row marked "(you)". No ids, full names or parties reach guests.
- **Finishing** notifies every admin and manager except the player (`hunt-finished`, push + inbox, links `/admin#hunt`).
- **Menu**: "Treasure hunt" (after Help) for every signed-in guest, whether or not they've played or the hunt is open
  (Dec 2026, owners' request). Before that it showed only to players, via a UI-only `ms_hunt` cookie, now removed.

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
- **Party & arrival**: guests have `partyName`, `partyAdults`, `partyKids` (a party fact, see **Guest upsert
  procedure**; `partySize` in records = their sum). Display: /accommodation's Party
  row "The Sharma family · 4 people · 2 adults, 2 kids" ("1 adult" / "1 kid" singular, a zero side left out; copy
  `content/ui.json` → `accommodation.partyAdult(s)` / `partyKid(s)` / `partySplit`); the admin Guests row shows the same
  line and the By party card adds "(2 adults, 2 kids)" after "party size 4". Guests enter a flight + landing time at
  Chennai (MAA, in IST) on /travel (`ArrivalForm` → `/api/me/arrival`; the page stays pre-built), or tap **"We'll get
  there ourselves"** on the home banner (`guests.arrival_self_arranged`, drizzle/0007): no flight needed. Per guest the
  two are exclusive — saving a flight clears "own way" and vice versa.
  **Answers are per person** (drizzle/0020): each guest has their own answer, and `guests.arrival_by` records who gave
  it (the guest, or a party member who answered for them; trigger `guests_arrival_owner` keeps it right for writes from
  anywhere: no answer → null, a changed answer without a new `arrival_by` → the guest's own). On /travel, "Who is this
  for?" lists the party (members with their status: not added yet / making their own way / added by X) with the guest
  and every member without an answer ticked (and anyone whose answer the guest gave); the PUT sends `applyTo` (ids —
  each must be in the guest's party, else `400`). The banner's "We'll get there ourselves" is party aware: when
  others in the party have no answer (`PartyArrival.othersUnanswered`) it first asks **Just me** (no `applyTo`) or
  **Everyone in my party who hasn't answered (n)** (`applyTo: "unanswered"`, the guest + members without an answer);
  otherwise it saves just the guest at once. When someone else gave the guest's answer, /travel shows it
  read-only ("Ravi Ram added your arrival: …" / "… told us you'll make your own way") with **Change mine** to override.
  Admins do the same in the guest form ("Also for (same answer)" → `arrivalAlsoFor`; an answer given by someone else is
  locked until "Change theirs"). 0020 copied each party's one answer once to members without one; nothing is copied
  automatically since. The home "Important" banner shows while the guest's **own** answer is missing (admins too);
  "missing" is per person everywhere (`partyArrivalFor`, `missingArrivalParties` in `src/lib/arrival.ts`).
- **Admin Guests tab** (all from the cached `listGuests()`; helpers in `src/lib/guest-groups.ts`): each row's arrival
  ("Arrival: EK 544 · …", "making their own way", "(entered by / set by X)" when a member gave it, "not entered yet") and
  invitations as chips (`guest-invitations`; "No invitation set → reception only"; keys not on the list flagged);
  an **Invitation** filter (any / one key / "No invitation set", exact) and the search also matches invitation keys
  and labels;
  "N guests in M parties have no arrival details yet" (`missingArrivalParties`) with **Remind missing guests**; "N of M guests have
  notifications on" (≥1 push subscription; every guest counts, test accounts included — they're deleted before launch);
  filters "Show only missing arrival" and "Show only guests with no devices" (combine with each other and the search,
  which also matches the arrival line, e.g. "own way" or a flight number); a **By party** view (one card per party —
  guests without a party name are their own one-person cards, marked "(no party name)" — with members, "N on the list ·
  party size S" flagged "size differs" when they disagree (informative only), extra-bed needs, each member's arrival and how many
  members have notifications on, and the rooms its members are in (read-only, `PartyRooms`; rooms are assigned in the
  **Rooms** tab or the guest form's Room field — see **Rooms (one per guest)**); a
  party is shown when any member matches the filters). The guest form's party field
  suggests existing parties ("The Sharma family (2)") and says "Joins …" / "Will join …" (different capitalisation →
  saved with the existing spelling) or "New party" so typos stand out.
- **Arrival reminder**: recipients are the guests whose own arrival answer is missing — admins are treated like everyone else
  (reminded only when their own answer is missing; no admin copy). The inbox entry carries
  `notifications.recipient_guest_ids` (drizzle/0007): a guest's inbox shows a notification when its audience matches
  **and** the recipient list is empty or contains the guest — so admins don't see reminders addressed to others in their
  inbox (Admin → Notify → Notifications → *All notifications* lists everything, and filtering by a guest shows the
reminders addressed to them). The guest inbox cache is therefore keyed per guest. `arrival-update`
  entries use the same mechanism, addressed to the admins.
- **Guest list changes to admins and managers** (`notifyStaffOfGuestChanges`, `src/server/guest-change-notify.ts`; text
  `guestChangeNotice` in `src/lib/guest-change-notice.ts`, copy `content/ui.json` `guestChanges`): every **saved** guest
  add / change / removal — the upsert procedure (guest form, table, Rooms tab "Put in room", API token scripts) and
  `DELETE /api/admin/guests/:id` — sends ONE push (`tag: guest-change-<time>`, url `/admin#guests`) and inbox entry
  `kind: "guest-change"` per save, addressed to every admin and manager at send time **except the person who saved**.
  E.g. "Guest list updated": "Asha Boss added Priya Sharma and Ravi Sharma. Asha Boss updated Gita Rao (room, arrival)."
  (up to 5 names per line, then "and N more"; party members a row also changed are listed as updated). Names and
  field names only — never values (managers never see phone numbers). Dry runs, failed (400) saves and saves that
  change nothing notify nobody; errors are logged and never fail the save. Guest-made changes from future guest
  pages (party page, join code) use the same function.
- **Sign-ups to admins and managers** (`notifyStaffOfSignup` in `src/server/signup-codes.ts`, copy `content/ui.json`
  `join.notice*`): each `/join` sends one push (`tag: guest-signup-<guestId>`, url `/admin#guests`) and inbox entry
  `kind: "guest-signup"` — "New sign-up": "Kavya Joiner joined the guest list with code FAMILY26 – Family (The Joiner
  family)." — to every admin and manager (the upsert's generic "guest-change" is skipped for joins, `notifyStaff: false`).
  People a joined guest then adds from /profile are announced as usual ("guest-change") and recorded under the same code.
- **Adding a guest field (profile question)**: guest answers are one list, `PROFILE_QUESTIONS` in
  `src/components/profile-questions.tsx` (label, welcome question, form, "Same as" summary, PATCH body). /profile's
  member cards, the welcome steps (`WELCOME_STEPS` = the questions, then flight, then party) and the add form's "Same
  as {name}" checkboxes are all generated from it. The chain is enforced by the type checker: a new column in
  `GuestAnswers` must be mapped in `ANSWER_PATCH_KEYS` (`src/server/party.ts`) to a parameter in `profileAnswersShape`
  (`src/server/validation.ts`), and that parameter must have an entry in `PROFILE_QUESTIONS` (`QUESTIONS_MATCH_API`),
  or `npm run typecheck` / the build fails; `party.test.ts` checks the mapping covers every question.
- **Party updates** (`src/server/party-notify.ts`, copy `content/ui.json` `party.notice*`, field names from
  `guestChanges.fields`): a /profile save that changed **another** member's details sends them a push
  (`tag: party-update-<guestId>`, url `/profile`) and an inbox entry `kind: "party-update"` addressed only to them —
  "Your details": "Priya Sharma updated your details: hotel, events, transport." — and a member added from /profile gets
  "Priya Sharma added you to The Sharma family." Your own answers and members who weren't changed send nothing. Staff
  are told separately ("guest-change", the save goes through the upsert procedure with the guest as the actor).
- **Transport requests** (`src/server/transport-notify.ts`, copy `content/ui.json` `party.transportNotice*`): when a
  guest answers "We need transport: Yes" for themselves or a party member (PATCH from /profile or the welcome questions,
  or POST adding someone with Yes), every admin and manager except the guest gets a separate push
  (`tag: transport-request-<guestId>`, url `/admin#guests`) and inbox entry `kind: "transport-request"` — "Transport
  needed: Raj Sharma" / "Priya Sharma said Raj Sharma (The Sharma family) will need transport." Only a change to Yes
  counts: answering Yes again, No or clearing it sends nothing. Admin edits in the Guests tab don't send it.
- **Arrival updates to party members** (`notifyMembersOfArrivalChange`, `src/server/arrival-notify.ts`; text
  `memberArrivalNotice` in `src/lib/arrival-summary.ts`, templates `content/ui.json` `arrival.memberNotice*`): after the
  same PUT, every **other** party member whose answer really changed (the `applyTo` targets) gets a push
  (`tag: arrival-member-<guestId>`, url `/travel#arrival`) and an inbox entry `kind: "arrival-member"` addressed only to
  them — "Your arrival details": "Priya Kumar added your arrival: EK 544 · …" / "… changed your arrival to …" / "… told
  us you'll make your own way to the venue." / "… removed your arrival details." The person who saved is never told
  about their own change. Members with no device yet (or no login) still get the inbox entry, and it is pushed with
  their backlog when they turn notifications on for the first time (`claimPushBacklog` / `sendPushBacklog`). Failures
  are logged and never fail the save.
- **Arrival updates to admins** (`notifyAdminsOfArrivalChange`, `src/server/arrival-notify.ts`; text `arrivalNotice` in
  `src/lib/arrival-summary.ts`, templates `content/ui.json` `arrival.adminNotice*`): after a guest's PUT
  `/api/me/arrival` saves, the route compares the guest's own answer before/after (flight + landing instant, "own way",
  or nothing). If it changed — first flight, changed flight, "own way" (also from the home banner), or cleared (incl.
  **undoing "own way"**, which is announced as "Cleared their arrival details") — every admin and manager gets a push
  (`tag: arrival-update-<guestId>`, url `/admin#guests`) and an inbox entry `kind: "arrival-update"` whose
  `recipient_guest_ids` are the admins and managers **at send time** (so guests never see it; a later-promoted admin doesn't see older
  ones). E.g. title "Arrival: Priya Sharma (The Sharma family, party of 4)", body "EK 544, Tue 8 Dec 3:35 AM IST" /
  "Changed to EK 546, … (was EK 544, …)" / "Will make their own way to the venue" / "Cleared their arrival details". A
  save that changes nothing notifies nobody; with no admins nothing is recorded (an empty recipient list would mean
  everyone). Admin edits through the guest upsert procedure never notify. Push errors are caught and logged (the entry is
  still recorded with `recipients: 0`) and the route catches any other failure, so the guest's save never fails.
  Admin → Notify → Notifications lists them as "Arrival update" (*All notifications*, and *My notifications* for an
  admin who was one at send time).
- **Rooms** on /accommodation: the card shows the guest's own room (from the room list) and "Sharing with" the other
  guests in it; below, "Your party's rooms" lists every room a party member is in plus members without a room yet
  (copy in `content/ui.json` → `accommodation`).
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
- Likewise the transport section of the pre-built Getting There page (/travel#transport) personalises for guests staying at the resort through the UI-only
  `ms_stay` cookie (`src/lib/stay.ts`): `resort` (staying on property and every event they can see is on property),
  `resort-away` (on property, but some event isn't, e.g. the Reception), absent otherwise. Set (or cleared) at login,
  re-synced by the home page (`SyncStay`), cleared at logout and by the proxy without a valid session. An inline script
  sets `data-stay` on `StayScope` before first paint; CSS picks the variant (resort guests never see the partner-hotel
  shuttles; everyone sees the coordinator). Display only, never authorization.
- Content pages (travel with its transport section from `content/pages/transport.md` (`menu: false`), packing, activities, gifts) are pre-built at deploy time. Home, accommodation,
  notifications, admin and login render per request. `src/route-policy.json` declares which is which, and
  `scripts/check-route-policy.mjs` enforces it after every build (also in `vercel-build`, CI and e2e).
- Server data is read through a version-checked in-memory cache (`src/server/cache.ts`): each entry records the
  `data_versions` stamps (Postgres triggers bump them on any write, including direct SQL) and a max age per policy.
  One small query per request validates entries. A new deployment starts with empty caches. Tracked tables: `events`,
  `guests`, `hotels`, `notifications`, `push_subscriptions`.
