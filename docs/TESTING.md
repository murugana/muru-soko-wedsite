# Testing

Owner: testing agent. Four layers, fastest first. Everything runs offline against embedded PGlite — no Docker,
no Postgres, no real push service.

| Layer | Command | What it covers | Time |
| --- | --- | --- | --- |
| Types | `npm run typecheck` (`tsc --noEmit`) | the whole repo incl. tests and e2e | ~10 s |
| Unit | `npm run test:unit` | `tests/unit/frontend/**` (jsdom: helpers, components, `public/sw.js`) and `tests/unit/backend/**` (node: JWT/cookies, rate limit, guest upsert schema, API token helpers, audience, push sender, reminders); frontend also covers the spreadsheet (TSV) parser | ~10 s |
| Integration | `npm run test:integration` | `tests/integration/api/**`: route handlers called directly against an in-memory PGlite (auth, admin events/guests/notify, the guest upsert procedure incl. dry run writes nothing / all-or-nothing / token_version, arrival parameters + party spelling, "own way" + arrival reminder (recipients, push, per-guest inbox, token, 409), migration upgrade paths, admin API tokens, push subscribe, cron reminders, `/calendar/:slug`); `tests/integration/ui/**`: login + admin forms against a fake API | ~25 s |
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
- **Isolation** (`e2e/support/fixtures.ts`): every test context sends its own `x-forwarded-for`, so failed logins and the
  rate-limit test never lock out other tests. Tests that need particular guest data create a uniquely named guest via
  the guest upsert procedure (`makeGuest` / `upsertGuests`), and every event a test creates has a unique audience tag (and is deleted
  afterwards), so the seeded `Guest` account always sees exactly the six seeded events.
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
| `auth` | redirect to /login, wrong digits, client validation, case-insensitive last name, persistent cookie (reload + new context from `storageState`), logout, 429 rate limit |
| `home` | featured event + countdown under pinned time (Dec 9 → Mehendi beats Beach Games; Dec 10 → Muhurtham; Happening now; tick-over; after the wedding), day grouping, IST + Seattle times, `.ics` downloads, transport info rules (on/off-property guest), lazy photos, arrival banner first in `<main>` while missing / hero first once a flight is given |
| `menu` | open/close (button, Esc, focus return), every content page renders its markdown, Admin link only for admins, accommodation details per guest |
| `admin` | guest → redirected / 403, admin creates (IST → UTC → guest sees it), edits with notify, unpublishes, deletes; audience tags; broadcast → guest inbox; guest table: spreadsheet block pasted into a cell (hotel name with a comma) → preview → save → guest logs in and sees the hotel; Edit a guest's room → guest sees it; API token created in /admin → Bearer dry run + apply → revoked → 401 |
| `admin-guest-table` | "Add guests (table)": two guests typed into the table (checkboxes, dates, IST landing time, Duplicate row) → preview (saves nothing; editing drops it) → Save → checked through `GET /api/admin/guests`; a bad phone / party size is marked on its cell with the message, Save stays disabled until fixed, Enter moves down a column, no page overflow at phone width |
| `push` | SW registration, iOS Add-to-Home-Screen hint, enable flow, blocked state, subscribe API, SW push → notification, real encrypted delivery + 410 cleanup |
| `arrival-self` | banner is the first element in `<main>` with both actions visible; guest taps "We'll get there ourselves" → confirmation at the top, then banner gone (also for the other party member), /travel shows it with Undo, admin rows say "making their own way (set by …)", "Show only missing arrival" no longer lists them, reminder dry run excludes them; "Remind missing guests" confirm lists a missing guest but not a guest with a flight / making their own way, and only the missing guest's /notifications gets it; party picker ("Will join …", "New party") → By party card with size, arrival and "Notifications on: 1 of 2"; "Show only guests with no devices" |
| `copy` | couple-requested copy: travel (MAA, official e-Visa link, no Seattle routing), packing, activities (Team US, Frisbee, Soccer, Yard games, no Kolam), no "Fortune ECR" anywhere (also guarded by `tests/unit/backend/content-copy.test.ts`) |
| `transport` | off-property guest: partner-hotel shuttles + "Back to the airport" + coordinator, no resort line; seeded Guest (on property, sees the off-property Reception) → "resort-away": resort line, "Events away from the resort", airport, coordinator in that order, no "partner hotel" text visible anywhere, page still pre-built (no `data-stay` in the HTML); `ms_stay=resort` → "all the events are right here", airport + coordinator, no partner hotels; home visit re-syncs the cookie and client-side navigation shows the right variant; admin moving a guest to the resort shows after their next home visit; Mehendi invitee's Mehendi card has the Mehendi's own note + "Questions? Contact us" (no "Shuttle details", no coordinator wording) while the Reception card is unchanged; no overflow at 390 px (also `tests/integration/ui/transport-page.test.tsx`: the real page + the stay CSS rules in jsdom) |
| `story-photos` | home thumbnails (arch crop kept) open a lightbox with the whole photo (`object-fit: contain`, natural aspect, inside the viewport), focus on Close, scroll locked; Esc / Close return focus; ←/→, buttons and touch-pointer swipes navigate (wrapping); tap on the photo keeps it open, tap beside it closes; no overflow at 390 px; no console errors |
| `cron` | 401 without/with wrong bearer, due reminder sent once to the audience's inbox, not resent |
| `pwa` | manifest + icons, offline page, no console errors, no horizontal overflow at 390/412 px (incl. admin tabs + open menu), axe (WCAG 2.1 AA) on login/home/admin, every input labelled |

CI (`.github/workflows/ci.yml`, job `e2e`) installs Chromium + WebKit with `npx playwright install --with-deps chromium webkit`,
runs with `PW_WEBKIT=1` and `retries: 1`, and uploads `playwright-report/` + `test-results/` when it fails.

## What is not covered automatically

- **Real WebKit locally** — only Chromium is installed in the dev container; the iPhone project runs on real WebKit in CI only.
- **Real push delivery to a phone** (FCM / Apple Push), iOS Home-Screen (standalone) mode and the Android install prompt —
  test by hand: deploy, add to Home Screen on an iPhone (iOS 16.4+), enable notifications, then send a broadcast from
  Admin → Notify and lock the phone. On Android Chrome, enable notifications in the browser and repeat.
- Native date/time pickers in iOS Safari for the admin event form.
