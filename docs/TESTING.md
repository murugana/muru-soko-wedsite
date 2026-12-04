# Testing

Owner: testing agent. Four layers, fastest first. Everything runs offline against embedded PGlite — no Docker,
no Postgres, no real push service.

| Layer | Command | What it covers | Time |
| --- | --- | --- | --- |
| Types | `npm run typecheck` (`tsc --noEmit`) | the whole repo incl. tests and e2e | ~10 s |
| Unit | `npm run test:unit` | `tests/unit/frontend/**` (jsdom: helpers, components, `public/sw.js`) and `tests/unit/backend/**` (node: JWT/cookies, rate limit, last-name normalisation + login name parts (`normalize.test.ts`: 1/2/3-word surnames, hyphens, extra spaces, case, accents, contiguous runs only, word fragments rejected), guest upsert schema, API token helpers, invitations (list, effective invitations, event visibility matrix, exact-match notification audience), push sender (event vs. invitation recipients), reminders); frontend also covers the spreadsheet (TSV) parser and the shared-room linking rules (`party-rooms.test.ts`: same number + hotel links, case/space-insensitive, other hotel / blank / same party don't, the party's hotel and the resort's names, Room list order) and the guest directory (`guest-directory.test.ts`: room by first name, shared on both sides, own-room fallback + floor lookup, unmatched party rooms, search on every field incl. "shared" / "extra bed" only matching guests who have them, party / room / hotel grouping) and party adults / kids (`party-counts.test.ts`: total rules, labels incl. singular/plural, form auto-total and validation, table cells, By party) | ~10 s |
| Integration | `npm run test:integration` | `tests/integration/api/**`: route handlers called directly against an in-memory PGlite (auth, login with part of a multi-word last name (`login-name-parts.test.ts`: full name / each part / contiguous run log in, wrong part or digits → the usual 401, exact full-name match preferred, ambiguous parts → generic 401 + server log, rate limit unchanged, upsert still matches the whole name), admin events/guests/notify (an event needs an invitation; Notify needs a selection, exact-match recipients incl. `none`), invitation visibility per seeded event (dates cookie, `/api/events`, `.ics`, reminders, inbox), the guest upsert procedure incl. unknown invitations rejected, party adults / kids (`party-counts.test.ts`: dry run diff incl. the computed total, sets / keeps the stored side / clears, "Party size must equal adults + kids" saves nothing, partySize alone clears a split that no longer adds up, single-guest routes, data version bump), dry run writes nothing / all-or-nothing / token_version, arrival parameters + party spelling, party rooms procedure (401/403/token, dry run writes nothing, per-room diff, all-or-nothing, cache invalidation incl. raw SQL; shared rooms: the "also used by" warning (not for the same party, another hotel or a blank number; two parties in one request warn about each other), GET `shares` + `roomList`, cached `getRoomShares` / `listRoomLinks` follow raw SQL and a party's hotel change (guests stamp)), "own way" + arrival reminder (recipients, push, per-guest inbox, token, 409), admin "arrival-update" notifications (`arrival-notify.test.ts`: exactly one per real change, admin recipients only, no-op / admin upsert don't notify, guest inbox excludes it, push failure doesn't fail the save, admins at send time), notification history (`notification-history.test.ts`: `/api/me/notifications` pages of 30 complete + ordered vs. the inbox rule applied to the whole table, small pages across same-instant and sub-millisecond `sent_at` ties, targeted entries only for their recipients, stable when new ones arrive between pages, 400 bad cursor, 401 incl. bearer; `/api/admin/notifications` 401/403/token, 400/404, all = every row with recipient names, kind filter, by guest = that guest's inbox for four guests, admin "My" has the arrival update), migration upgrade paths (incl. 0008 filling empty event audiences, 0010 adding party adults / kids: existing rows untouched, old inserts work, CHECK >= 0, idempotent, journal + snapshot chain; 0011 phone-ending index: rows untouched, login key still unique, idempotent, journal + snapshot chain; 0014 retiring `all`: holders get every other invitation, other keys kept, idempotent, journal + snapshot chain), manager role + view as guest (`manager-and-view-as.test.ts`: manager reads every admin list except guests (403), gets 403 on every change incl. tokens and view-as; view-as cookie set/cleared, GET answers as the guest, writes 403 and nothing saved, ignored for non-admins, cleared by logout), support requests (`support.test.ts`: new request notifies admins + managers only, guests see only their own, 400/401/403/404, replies / resolve / reopen notify the creator + everyone who acted minus the actor, 409 second resolve, queue order + filters, view-as writes 403, cascade on guest delete, legacy `viewer` input saved as `manager`; 0016 migration in `migrations-upgrade.test.ts`), admin API tokens, push subscribe, cron reminders, `/calendar/:slug`); `tests/integration/ui/**`: login + admin forms against a fake API (incl. `party-counts.test.tsx`: guest form adults / kids → auto total, mismatch flagged / server error on its field, edit sends only changes; guest table Adults / Kids columns, preview diff + error cell, Load existing; Guests row + By party split) | ~25 s |
| E2E | `npm run test:e2e` (`playwright test --trace off`) | real production build in real browsers on three device projects | ~3 min |

`npm test` (= `vitest run`) runs unit + integration together. Run one file with `npx vitest run tests/unit/frontend/sw.test.ts`.

## E2E (Playwright)

```bash
npm run test:e2e                                  # build + run all projects (iphone, android, desktop)
npx playwright test --project android             # one device
npx playwright test e2e/admin.spec.ts -g "bulk"   # one spec / test
E2E_SKIP_BUILD=1 npx playwright test              # reuse the existing .next build (must have been built by a previous e2e run)
PW_WEBKIT=1 npx playwright test --project iphone  # real WebKit (needs `npx playwright install webkit`)
npx playwright test --trace on                    # record traces when debugging (view with `npx playwright show-trace`)
```

How it works (`playwright.config.ts`, `e2e/start-server.mjs`):

- **One server for all workers**: `webServer` wipes `.data/e2e`, seeds it (`scripts/seed.ts`: Admin/0000, Guest/0000,
  the six events from `content/seed/events.json`), runs `next build`, then `next start` on **port 3400**
  (`E2E_PORT` to change) with throwaway `AUTH_SECRET`, `CRON_SECRET` and a test VAPID key pair (`e2e/support/env.ts`).
- **Projects**: `iphone` = `devices["iPhone 14"]`; it runs on Chromium with the iPhone viewport/UA/touch locally and on
  real WebKit when `PW_WEBKIT=1` (CI). `android` = Pixel 7, `desktop` = Desktop Chrome. Chromium projects use
  `channel: "chromium"` (new headless) because the old headless shell reports `Notification.permission` as
  `"denied"` even after `grantPermissions()`.
- **Isolation** (`e2e/support/fixtures.ts`, `e2e/support/env.ts`): every test context sends its own `x-forwarded-for`, so
  failed logins and the rate-limit test never lock out other tests. Tests that need particular guest data create a
  uniquely named guest via the guest upsert procedure (`makeGuest` / `upsertGuests`; no invitation unless given → reception
  only). Invitations are a fixed list, so events can't get a private tag any more; instead the e2e server seeds the
  shared `Guest` account with `marriage` + `resort-events` (`SEED_GUEST_INVITATIONS`, `E2E_GUEST_INVITATIONS`) — it sees
  exactly the five seeded events of those invitations — and every event a test creates is for `social-mixer` only
  (`E2E_EVENT_INVITATION`, deleted afterwards), which the shared Guest never holds. Guests that must see a test event
  get `social-mixer` and never assert an exact event list (parallel tests' events are visible to them too); exact
  visibility checks filter to the seeded slugs. Outside e2e both test accounts hold every invitation.
- **Time**: the featured event and "past" dimming are computed on the server, so `setNow(iso)` sets both
  `page.clock` (browser: countdown) and an `ms_test_now` cookie that the home page honours **only** when the server
  runs with `E2E_TIME_OVERRIDE=1` (`src/server/clock.ts`; never set in production). Cron reminder tests use the real
  clock with events created relative to "now".
- **Push**: headless browsers have no push service, so the enable-flow test stubs `PushManager.subscribe` (real P-256
  keys) and asserts the permission → VAPID key → subscribe → `POST /api/push/subscribe` flow. Server-side delivery is
  proven against a local HTTPS mock push service (`e2e/support/push-service.ts`, self-signed cert trusted via
  `NODE_EXTRA_CA_CERTS`): the test decrypts the aes128gcm payload and checks the VAPID header, TTL/urgency, and that a
  `410 Gone` deletes the subscription. `sw.js` showing a notification is checked by delivering a push through the
  Chromium DevTools protocol (skipped on WebKit) and unit-tested in `tests/unit/frontend/sw.test.ts`.

Specs (`e2e/*.spec.ts`, all run on all three projects unless a test is device-specific):

| Spec | Covers |
| --- | --- |
| `auth` | redirect to /login, wrong digits, client validation, case-insensitive last name, a guest with two last names signs in through the form with the full name, either part, or hyphenated (a word fragment fails), persistent cookie (reload + new context from `storageState`), logout, 429 rate limit |
| `home` | featured event + countdown under pinned time (Dec 9 → Mehendi beats Beach Games; Dec 10 → Muhurtham; Happening now; tick-over; after the wedding), day grouping, IST + Seattle times, `.ics` downloads, transport info rules (on/off-property guest), lazy photos, arrival banner first in `<main>` while missing / hero first once a flight is given |
| `menu` | open/close (button, Esc, focus return), every content page renders its markdown, Admin link only for admins, accommodation details per guest |
| `admin` | guest → redirected / 403, admin creates (IST → UTC → guest sees it), edits with notify, unpublishes, deletes; invitations (event needs one — form + API 400; visibility matrix for every invitation incl. none → reception only and several combined); broadcast (Send disabled until an invitation is ticked) → guest inbox; Notify to Mehendi reaches the invitee but not a guest with no invitation or the shared Guest; editing a guest's invitations (chips + their schedule); guest table: spreadsheet block pasted into a cell (hotel name with a comma) → preview → save → guest logs in and sees the hotel; Edit a guest's room → guest sees it; API token created in /admin → Bearer dry run + apply → revoked → 401 |
| `admin-guest-table` | "Add guests (table)": two guests typed into the table (incl. their invitations) (checkboxes, dates, IST landing time, Duplicate row) → preview (saves nothing; editing drops it) → Save → checked through `GET /api/admin/guests`; a bad phone / party size / unknown invitation is marked on its cell with the message, Save stays disabled until fixed, Enter moves down a column, no page overflow at phone width |
| `push` | SW registration, iOS Add-to-Home-Screen hint, enable flow, blocked state, subscribe API, SW push → notification, real encrypted delivery + 410 cleanup |
| `arrival-self` | banner is the first element in `<main>` with both actions visible; guest taps "We'll get there ourselves" → confirmation at the top, then banner gone (also for the other party member), /travel shows it with Undo, admin rows say "making their own way (set by …)", "Show only missing arrival" no longer lists them, reminder dry run excludes them; "Remind missing guests" confirm lists a missing guest but not a guest with a flight / making their own way, and only the missing guest's /notifications gets it; party picker ("Will join …", "New party") → By party card with size, arrival and "Notifications on: 1 of 2"; "Show only guests with no devices" |
| `arrival-summary` | /travel: fill → read-only summary (focus, live status) → reload still summary → Edit (pre-filled) → Cancel → Edit → change → updated summary (also after reload); admin inbox shows both "Arrival update" entries + Notify history, the guest and a bystander don't; "own way" summary with Edit / Undo and the admin's "Will make their own way" / "Cleared" entries |
| `notification-history` | a guest (invitation `reception` only, making their own way — so parallel tests' broadcasts / reminders don't reach them) gets 33 broadcasts sent to `reception`: first page 30, "Show older" until the oldest → all 33 once each, newest first, same entry look, no overflow; admin: arrival reminder → filter by the reminded guest (searchable picker) shows it ("Arrival reminder"), + Kind filter only arrival reminders, a guest with a flight doesn't have it, All notifications lists it, *My notifications* shows another guest's "Arrival update". Paged lists: `showOlderUntil()` (fixtures) clicks "Show older" until an entry appears — the admin inbox gets every test's notifications, so other specs (`arrival-summary`) use it too |
| `party-counts` | admin adds a guest with 2 adults + 2 kids through the guest form (Number of people fills in as 4) → saved 4/2/2, Guests row "Party: … · 4 people · 2 adults, 2 kids", By party "party size 4 (2 adults, 2 kids)" → the guest's /accommodation shows "… · 4 people · 2 adults, 2 kids" (no overflow); a guest with an unknown split keeps "… · 3 people" (`test.slow()`: types many fields) |
| `party-rooms` | guest in a two-room party sees both rooms on /accommodation (own room marked by room number, the other member's by first name; dry run saves nothing; no overflow); admin adds rooms in By party (Edit rooms → Add room → Preview changes → Save rooms) and the guest sees them after a reload; shared room: two parties get the same room number via `POST /api/admin/parties/rooms` (preview warns) → each guest sees "Sharing with" the other (not on the parents' room), admin By party "Shared with" on both cards + Room list line with both, then one number changes → the link is gone on both sides. Room numbers in this spec are unique per test (`214-<uid>`), because equal numbers now link across parties |
| `story-photos` | home thumbnails (arch crop kept) open a lightbox with the whole photo (`object-fit: contain`, natural aspect, inside the viewport), focus on Close, scroll locked; Esc / Close return focus; ←/→, buttons and touch-pointer swipes navigate (wrapping); tap on the photo keeps it open, tap beside it closes; no overflow at 390 px; no console errors |
| `transport` | off-property guest: partner-hotel shuttles + "Back to the airport" + coordinator, no resort line; seeded Guest (on property, sees the off-property Reception) → "resort-away": resort line, "Events away from the resort", airport, coordinator in that order, no "partner hotel" text visible anywhere, page still pre-built (no `data-stay` in the HTML); `ms_stay=resort` → "all the events are right here", airport + coordinator, no partner hotels; home visit re-syncs the cookie and client-side navigation shows the right variant; admin moving a guest to the resort shows after their next home visit; Mehendi invitee's Mehendi card has the Mehendi's own note + "Questions? Contact us" (no "Shuttle details", no coordinator wording) while the Reception card is unchanged; no overflow at 390 px (also `tests/integration/ui/transport-page.test.tsx`: the real page + the stay CSS rules in jsdom) |
| `copy` | couple-requested copy: travel (MAA, official e-Visa link, no Seattle routing), packing, activities (Team US, Frisbee, Soccer, Yard games, no Kolam), no "Fortune ECR" anywhere (also guarded by `tests/unit/backend/content-copy.test.ts`) |
| `tron` | 401 without/with wrong bearer, due reminder sent onck to the inbox of guests invited to the event, not resent |

| `support` | Help in the menu → ask (validation, no overflow); admins + manager notified; manager follows the link and replies; guest notified and sees it; admin resolves (resolution required); guest sees it resolved, manager notified; guest writes again → reopened, manager notified. Another guest sees nothing and gets 403/404 from the helpers' API |
| `admin-directory-manager` | Directory: a guest with a first-floor room-list room + extra bed found by search (id, then hotel number + "first floor"), By party / By room group titles, no page overflow; a manager sees /admin read-only (no event / guest / notify forms, no Edit / Delete / Remove, no Test tab), `POST /api/admin/hotels` → 403, menu has Admin; admin views the site as a guest ("Vanakkam, <name>" on home), `PUT /api/me/arrival` → 403, Test tab "Viewing as …" → Stop → home is the admin's again |
| `cron` | 401 without/with wrong bearer, due reminder sent once to the audience's inbox, not resent || `pwa` | manifest + icons, offline page, no console errors, no horizontal overflow at 390/412 px (incl. admin tabs + open menu), axe (WCAG 2.1 AA) on login/home/admin, every input labelled |

CI (`.github/workflows/ci.yml`, job `e2e`) installs Chromium + WebKit with `npx playwright install --with-deps chromium webkit`,
runs with `PW_WEBKIT=1` and `retries: 1`, and uploads `playwright-report/` + `test-results/` when it fails.

CI runs **once per pull request** (not on every push as well) and not for docs-only changes. The repo is private,
so every Actions minute counts against the free 2,000/month (a run is ~25 min). Run the full suites locally while
iterating; push when ready for the one CI run. A commit whose message contains `[skip ci]` is not run at all.
Event reminders are triggered by an external cron-job.org job; `.github/workflows/reminders.yml` is manual-only.

## What is not covered automatically

- **Real WebKit locally** — only Chromium is installed in the dev container; the iPhone project runs on real WebKit in CI only.
- **Real push delivery to a phone** (FCM / Apple Push), iOS Home-Screen (standalone) mode and the Android install prompt —
  test by hand: deploy, add to Home Screen on an iPhone (iOS 16.4+), enable notifications, then send a broadcast from
  Admin → Notify and lock the phone. On Android Chrome, enable notifications in the browser and repeat.
- Native date/time pickers in iOS Safari for the admin event form.
