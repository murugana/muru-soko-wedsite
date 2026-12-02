# Frontend

Owner: frontend agent. Next.js 16 App Router, React 19, Tailwind v4 (`src/app/globals.css`), self-hosted fonts.
Server components by default; client islands are `Countdown`, `Menu`, `EnableNotifications`, `LoginForm`,
`RefreshOnFocus`, `ServiceWorkerRegister` and the admin forms. No UI kits or animation libraries.

## Routes

| Route | File | Auth | Notes |
| --- | --- | --- | --- |
| `/login` | `src/app/login/page.tsx` | anonymous (logged-in → `/`) | `LoginView` + `LoginForm` → `POST /api/auth/login`, then `router.replace("/")` |
| `/` | `src/app/(app)/page.tsx` | guest | Hero, featured event + countdown, enable-notifications card, schedule grouped by IST day, photos |
| `/travel`, `/packing`, `/activities` | `src/app/(app)/<slug>/page.tsx` | guest | Markdown from `content/pages/<slug>.md`; `/travel` adds the `ArrivalForm` client island (flight + landing time → `/api/me/arrival`) |
| `/accommodation` | `src/app/(app)/accommodation/page.tsx` | guest | Guest's own hotel/room/roommates/dates/notes, then markdown |
| `/transport` | `src/app/(app)/transport/page.tsx` | guest | Markdown (GFM table) + coordinator card (tel / WhatsApp) |
| `/gifts` | `src/app/(app)/gifts/page.tsx` | guest | Markdown + donation button (`site.json → donation`) |
| `/notifications` | `src/app/(app)/notifications/page.tsx` | guest | Enable control + inbox (`listNotifications(50, guest)`) |
| `/admin` | `src/app/(app)/admin/page.tsx` | admin (guest → `/`) | Tabs: Events / Notify / Guests (`#events`, `#notify`, `#guests` hash selects a tab) |
| `/calendar/:slug` | `src/app/calendar/[slug]/route.ts` | guest (else 302 `/login`) | `.ics` download for one event; `/calendar/all` = every visible event |
| `/offline` | `src/app/offline/page.tsx` | public, static | Precached by the service worker as the offline fallback |
| `/manifest.webmanifest` | `src/app/manifest.ts` | public | PWA manifest |

Auth gate: `src/app/(app)/layout.tsx` and every page call `requireGuest()` / `requireAdmin()` from
`src/lib/session.ts` (layouts and pages render in parallel, so pages re-check). No middleware.

## Content

All couple-editable copy is in `content/`: `site.json`, `pages/*.md` (frontmatter `title`, `summary`, `order` —
the menu is built from these), and **`content/ui.json`** (new: hero eyebrow, greeting `"Vanakkam, {firstName}"`,
section titles, login intro, transport note, story photos + captions). Loaded by `src/lib/content.ts` (server-only).

## Library (`src/lib`, pure + unit tested)

- `events.ts` — `pickFeaturedEvent(events, now, tz)`, `needsTransport(guest, event)`, `groupEventsByDay`,
  `isHappeningNow`, `isPast`, `eventEndMs` (endsAt ?? start+2h), `telHref`, `whatsappHref`,
  `guestDayRange` / `guestDatesDisplay` / `formatDayRange` (the guest's own date line, see ARCHITECTURE → Guest dates)
- `site-dates.ts` — UI-only `ms_dates` cookie helpers + the pre-paint inline script for the header's `SiteDates`
- `time.ts` — Intl formatting (`formatTime`, `formatDualTime` → `{ primary: "7:30 AM IST", secondary: "Seattle 6:00 PM Wed" }`,
  `formatTimeRange`, `dayKey`, `tzAbbreviation`), `zonedLocalToUtcIso` / `utcIsoToZonedLocal` (datetime-local ⇄ UTC), `countdown`
- `ics.ts` — `buildIcs(events, { calendarName })`
- `admin-forms.ts` — `buildEventPayload(values, tz)` (IST → UTC), `buildNotifyPayload`, `buildGuestPayload`, `parseTags`, `REMINDER_OPTIONS`,
  audience helpers `buildAudienceOptions(guests)` (tags on guests + counts; admin page derives it from the cached `listGuests()`),
  `audienceReach`, `audienceFromForm`
- `push.ts` — `urlBase64ToUint8Array`, `isIos`, `isStandalone`, `detectPushSupport`

## Components (`src/components`)

`SiteChrome` (header, footer, page header), `SiteDates` (header date range from `ms_dates`; `SyncSiteDates` on the
home page keeps the cookie current), `Menu`, `FeaturedEvent`, `Countdown`, `EventCard`, `TransportInfo`
(`TransportInline`, `CoordinatorCard`), `EnableNotifications`, `LoginForm`, `LoginView`, `Markdown`, `ContentPage`,
`RefreshOnFocus` (router.refresh on focus/visibility, throttled 5 s), `ServiceWorkerRegister`, `ornaments`
(rings / heart / kolam rules, waves, `CityPair`: Space Needle — wave — ♥ — wave — gopuram), `admin/*` (`AdminTabs`, `EventManager`,
`EventForm`, `NotifyForm`, `AudiencePicker` (Everyone / tag checkboxes with guest counts, filter box from 8 tags), `GuestAdmin` → `GuestList`, `GuestForm`, `GuestImport`).

## Test hooks

| `data-testid` | Where | Extra attributes |
| --- | --- | --- |
| `featured-event` | Home hero card | `data-event-slug` |
| `countdown` | Inside featured card | `data-state`: `pending` (pre-hydration) / `counting` / `live` ("Happening now") / `over`; unit cells have `data-unit="days|hours|minutes|seconds"` |
| `event-card` | One per event in the schedule | `data-event-slug`; element id `event-<slug>` |
| `site-dates` | Header date range (hidden below `sm`, still has text) | |
| `transport-info` | Inline block in an event card when `needsTransport()`; also the coordinator card on `/transport` | |
| `menu-button` | Header burger (`aria-label="Menu"`, `aria-expanded`, `aria-controls="site-menu"`) | |
| `menu-panel` | Slide-in `role="dialog"` (only in the DOM while open; portalled to `<body>`) | |
| `enable-notifications` | Home page card and `/notifications` | `data-state`: `loading` / `unsupported` / `ios-needs-install` / `default` / `working` / `enabled` / `blocked` / `error` |
| `accommodation-details` | `/accommodation` | |
| `arrival-details` | `/travel` arrival card (`#arrival`); its form has `data-hydrated="true"` once loaded — wait for it before typing | `data-state`: `loading` / `ready` / `error` |
| `arrival-party-done` | Inside `arrival-details` when another party member already entered the arrival | |
| `arrival-banner` | Home page, while the guest's party has no arrival details | |
| `guest-arrival` | `/admin` Guests tab, one per guest row | `data-filled` |
| `city-pair` | Seattle ↔ Chennai motif (`CityPair`: login card, site footer, `/offline`) | parts marked `data-part`: `needle`, `wave-left`, `heart`, `wave-right`, `gopuram` |
| `admin-event-form` | `/admin` Events tab (always shown: "New event", or "Edit …" after clicking Edit) | |
| `admin-notify-form` | `/admin` Notify tab (hidden until the tab is selected — click `role=tab` "Notify" or load `/admin#notify`) | |
| `admin-guest-import` | `/admin` Guests tab (click tab "Guests" or `/admin#guests`) | |

Accessible names worth using: login fields "Last name" and "Last 4 digits of your phone", button "Enter";
menu "Close menu" / "Log out"; event form labels "Title", "Starts (IST)", "Ends (IST, optional)", "Venue",
"Category", "Reminder", checkboxes "At the resort", "Published", "Notify guests about this change", submit
"Create event" / "Save changes"; per-row buttons "Edit <title>", "Delete <title>" (uses `window.confirm`);
notify form "Title", "Message", "Link (optional)", group "Send to", submit "Send to all guests" (Everyone) / "Send to selected guests" (tags);
event form group "Audience". Both pickers: radios "Everyone (N guests)" / "Only guests with these tags", one checkbox per tag
named "<tag> (N guest[s])", "Find a tag" filter (8+ tags), reach line `data-testid="notify|event-audience-reach"`; import "Paste CSV", "Import guests".

The login submit button is disabled until hydration (prevents a native GET submit) — wait for it to be enabled.

## PWA / push

- `public/sw.js`: `push` → `showNotification(title, { body, tag, icon: /icons/icon-192.png, badge: /icons/badge-72.png, data: { url } })`;
  `notificationclick` focuses a matching window, else navigates/opens `url`. Offline: cache-first for `/_next/static`,
  `/_next/image`, `/images`, `/icons`; network-first for navigations with fallback to the last cached copy, then `/offline`.
  Registered as `/sw.js?dev=1` in development, which disables all caching.
- Enable flow: tap → `Notification.requestPermission()` (first await, iOS gesture rule) → key from
  `NEXT_PUBLIC_VAPID_PUBLIC_KEY` or `GET /api/push/vapid-public-key` → `pushManager.subscribe` → `POST /api/push/subscribe { subscription }`.
  iOS Safari outside standalone shows Add-to-Home-Screen steps; Android shows "Install the app" after `beforeinstallprompt`.
- Icons: `node scripts/generate-icons.mjs` regenerates `public/icons/*` (script "M&S" monogram in Pinyon Script).

## Tests

- `tests/unit/frontend/**` — helpers (featured-event priority & IST-day edge cases, time zones, ics, admin payloads,
  push detection) and components (Countdown with fake timers, LoginForm, Menu, EnableNotifications, RefreshOnFocus).
- `tests/integration/ui/**` — login flow against a fake API, admin EventForm/EventManager payloads (IST → UTC, PATCH vs POST, delete),
  NotifyForm, GuestForm, GuestImport, GuestList.
- `next/navigation` is mocked via `nav-mock.ts` in each folder.
