# Frontend

Owner: frontend agent. Next.js 16 App Router, React 19, Tailwind v4 (`src/app/globals.css`), self-hosted fonts.
Server components by default; client islands are `Countdown`, `Menu`, `EnableNotifications`, `LoginForm`,
`RefreshOnFocus`, `ServiceWorkerRegister` and the admin forms. No UI kits or animation libraries.

## Routes

| Route | File | Auth | Notes |
| --- | --- | --- | --- |
| `/login` | `src/app/login/page.tsx` | anonymous (logged-in → `/`) | `LoginView` + `LoginForm` → `POST /api/auth/login`, then `router.replace("/")` |
| `/` | `src/app/(app)/page.tsx` | guest | "Important" arrival banner at the very top (only while the party has no arrival answer — from the guest, a party member, or an admin in Admin → Guests → Edit; it comes back if the answer is cleared), hero, featured event + countdown, enable-notifications card, schedule grouped by IST day, photos (`StoryPhotos`: tap a thumbnail → lightbox with the whole photo) |
| `/travel`, `/packing`, `/activities` | `src/app/(app)/<slug>/page.tsx` | guest | Markdown from `content/pages/<slug>.md`; `/travel` adds the `ArrivalForm` client island (flight + landing time → `/api/me/arrival`; once the party has an answer it shows a read-only summary with Edit / Undo instead of the form) |
| `/accommodation` | `src/app/(app)/accommodation/page.tsx` | guest | **Own stay first ("prime")**, then the rest of the party, then markdown — both from `getGuestStay()` (`src/server/party-stay.ts`, rules in `src/lib/party-stay.ts`). The card's hotel, Room, Floor, Sharing with, Extra bed, Check-in / Check-out are the guest's own: their party room when one is theirs (`ownRoomIndex`; its number / hotel / dates win), else their own fields. A guest with no stay and no party rooms/members sees only `no-stay` ("You don't have any accommodation registered with us.", `accommodation.noStay`). Below, "Your party's rooms" (or "Your party" when it lists members too, `accommodation.partyTitle`): every party room (own marked) and every party member not in any room (`party-member`: name, room, dates when different from yours), grouped by hotel with the guest's own hotel first (`room-group` headings + Map link only when there is more than one hotel). Only names, hotels, rooms and dates of party members are shown — never phones. The Party row is "The Sharma family · 4 people", plus "· 2 adults, 2 kids" when the adults / kids split is known (`partyLabel` + `partyCountsLabel`, copy `content/ui.json` → `accommodation.partyAdult(s)` / `partyKid(s)` / `partySplit`). When the party has party rooms (`getPartyRooms`), the card lists every room of the party ("Your party's rooms": room number or "Room to be assigned", who's in it, people, extra bed, hotel/dates when different, notes) with the guest's own room marked "Your room", in place of the Room / Sharing with / Extra bed lines. A room's people read "2 adults, 2 kids" when guests ticked as kids belong to it (`roomKids` / `roomPeopleLabel`), else "4 people". A room another party also has (same room number, same hotel — `getRoomShares`) gets a line "Sharing with Karthik (The Karthiks)" under its "who's in it" (only the other entries' occupants + party name); copy in `content/ui.json` → `accommodation` (`sharingWith`: `{who}`) |
| `/transport` | `src/app/(app)/transport/page.tsx` | guest | Pre-built. Off-property guests (no `ms_stay` cookie): markdown (partner-hotel shuttle table), "Back to the airport" (`ui.json` `transportAirport`), coordinator card (tel / WhatsApp). Guests staying at the resort (UI-only `ms_stay` cookie, `StayScope`) never see the partner-hotel shuttles: resort line (`ui.json` `transportStay`) — `resort` (all their events at the resort) "all the events are right here"; `resort-away` (e.g. the off-property Reception) "most are here" + "Events away from the resort" (rides via the coordinator) — then "Back to the airport" and the coordinator |
| `/gifts` | `src/app/(app)/gifts/page.tsx` | guest | Markdown + donation button (`site.json → donation`) |
| `/notifications` | `src/app/(app)/notifications/page.tsx` | guest | Enable control + inbox: the newest 30 (`listNotificationPage(guest)`) in `NotificationInbox`, "Show older" appends older pages (`GET /api/me/notifications?before=`) until everything the guest was sent is shown (same entry look as before; no day headings, to keep the page's look) |
| `/support` | `src/app/(app)/support/page.tsx` | guest | **Help** (menu link after the content pages; copy `content/ui.json` → `support`). `SupportCenter`: "Ask for help" form (subject + message), then the guest's Open and Resolved requests (`listSupportForGuest`), each a conversation (`SupportMessages`; staff replies tinted, the resolution set apart as "Resolved by …") with a Reply box; replying on a resolved request reopens it. `#request-<id>` (from a notification) scrolls to that request. Dynamic (reads the session) |
| `/admin` | `src/app/(app)/admin/page.tsx` | admin or manager (guest → `/`) | Tabs: Events / Notify / Support / Guests / Directory / Rooms / Hotels / Test (`#events`, `#notify`, `#support`, `#guests`, `#directory`, `#rooms`, `#hotels`, `#test` hash selects a tab). Managers get the same tabs read-only, without Test: Guests without phone numbers ("Can log in" / "No login") but with "Remind missing guests", and Support, where they can reply and resolve (ARCHITECTURE → Roles). **Support** (`SupportQueue`): help requests, Open / Resolved / All filters, Reply and Resolve with a message; `?request=<id>` opens one (ARCHITECTURE → Support requests). **Directory** (`GuestDirectory`, rows from `buildDirectory()` in `src/lib/guest-directory.ts`): every guest — party, name, room (room-list label + hotel number, or the guest's own room number), shared (with whom), extra bed, floor ("First floor" chip), hotel; arrival (the party's flight + landing time in IST, "Making their own way" or "Not entered yet", with "entered by …" when another member entered it — the /travel rule); "Group by" By party / By room / By hotel / By arrival (landing day + hour, earliest first, e.g. "Tue, Dec 8 · 3 AM – 4 AM IST", with flight + time next to the name; then "Making their own way", then "Arrival not entered yet"); one search box over every field (all words must match; "shared", "extra bed", "first floor", "private", flight numbers, "own way", "not entered" work as words). A guest's room is the party room naming them (`ownRoomIndex`; a one-room party → that room), else "Party rooms: …"; a guest's own room number that is a room-list room's hotel number gets its floor. Notify: send form + **Notifications** (`NotificationBrowser`: *All notifications* — every stored notification, filters Kind + guest picker; *My notifications* — the admin's own inbox). Guests: list with Edit/Remove (each row: phone, hotel, devices, "last login <date> IST" / "never logged in"), add/edit form — including **Arrival in Chennai** (`ArrivalFields`, logic in `src/lib/admin-arrival-form.ts`): Not entered yet / Flight (number + landing time in IST) / Making their own way, saved through the upsert procedure's arrival parameters (only when changed; "Not entered yet" clears them). One answer covers the party, so the party's home-page arrival banner and the missing-arrival list follow it, "Add guests (table)". Test: test tools + "API access" (admin API tokens) |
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
- `stay.ts` — UI-only `ms_stay` cookie: `stayHintFor(guest, events)` → `resort` / `resort-away` / null, `readStayCookie`, pre-paint `inlineStayScript` for `StayScope`
- `transport-note.ts` — `transportNoteFor(ui, slug)`: an event card's inline transport note (per-event override from `ui.json` `transportNoteByEvent`)
- `lightbox.ts` — `wrapIndex`, `swipeDirection(dx, dy)` (≥50 px, mostly horizontal), `containRect` (where an `object-fit: contain` image paints; a tap outside it closes the lightbox)
- `time.ts` — Intl formatting (`formatTime`, `formatDualTime` → `{ primary: "7:30 AM IST", secondary: "Seattle 6:00 PM Wed" }`,
  `formatTimeRange`, `dayKey`, `tzAbbreviation`), `zonedLocalToUtcIso` / `utcIsoToZonedLocal` (datetime-local ⇄ UTC), `countdown`
- `ics.ts` — `buildIcs(events, { calendarName })`
- `admin-forms.ts` — `buildEventPayload(values, tz)` (IST → UTC), `buildNotifyPayload`, `buildGuestPayload`, `guestToForm`,
  `buildGuestUpsert(values, original?)` (guest form → upsert parameters: filled-in fields when adding, `id` + changed fields when editing), `parseTags`, `REMINDER_OPTIONS`,
  invitation helpers `buildInvitationOptions(guests, invitations)` (the invitation list + exact guest counts per key and
  for "No invitation set"; the admin page derives it from `getInvitations()` + the cached `listGuests()`),
  `notifyReach` (exact match) / `eventReach` (event rule: no invitation = reception)
- `invitations.ts` — the invitation list (`INVITATIONS` from `content/invitations.json`, `parseInvitations`) and the
  rules: `effectiveInvitations` (none → `["reception"]`), `canSeeEvent`, `inNotificationAudience` (exact, `none`),
  `knownInvitations` / `unknownInvitations`, `invitationLabel`; see ARCHITECTURE → Invitations
- `push.ts` — `urlBase64ToUint8Array`, `isIos`, `isStandalone`, `detectPushSupport`
- `party-rooms.ts` — party rooms: `toRoom` / `roomToInput`, `diffRooms` (position by position: add / update / remove /
  unchanged), `ownRoomIndex(rooms, guest)` (own room number, else the only room naming the full name, else the first name), `roomSummary`,
  `fill`, `totalPeople`, editor rows `roomToForm` / `formToRooms` (errors keyed `rooms.<i>.<field>` like the procedure);
  shared rooms: `roomNumberKey`, `hotelKey`, `partyInfoFrom`, `linkPartyRooms(rooms, parties, resortNames)` →
  `{ list, shares }` (same room number + hotel across parties; see ARCHITECTURE → Shared rooms), `shareText`
- `guest-tsv.ts` — `parseGuestTsv(text)`: rows pasted from a spreadsheet (TAB-separated, header row = `GUEST_UPSERT_FIELDS`,
  case-insensitive, unknown headers rejected; empty cell = unchanged, `-` = clear; invitations split on `;`/`,` (the old `tags` header still maps to `invitations`); yes/no booleans)
  → upsert parameters; `splitTsv`, `cellValue(field, raw)`, `headerField(h)`, `GUEST_TSV_HEADER`, `displayValue`
- `party-counts.ts` — adults / kids in a party: `resolvePartyCounts` (the total rules the upsert procedure applies:
  partySize = adults + kids, mismatch error, partySize alone clears a split that no longer adds up), `partyCountsLabel`
  ("2 adults, 2 kids", "1 adult, 1 kid", zero side left out; copy from `content/ui.json`).
- `guest-table.ts` — the admin guest table's rows (one string cell per upsert parameter, columns `TABLE_FIELDS` = the
  TSV header order): `rowToUpsert` / `rowsToUpsert` (new row: filled cells only, `-` clears; row loaded from a guest:
  `id` + changed cells, emptied cell clears), `guestToRow(guest, tz)` (landing time in IST), `normalizeCell`,
  `pasteIntoRows(rows, text, { row, field })` (a TAB-separated block fills the grid from that cell — or by column
  name when it starts with a header row — adding rows; a single value returns null so the browser pastes it)

- `notification-feed.ts` — notification history paging: `encodeCursor` / `decodeCursor` (`(sentAt µs, id)` → base64url),
  `parseNotificationQuery(params, { allowFilters })` (`before` / `limit`, admins also `kind` / `guestId` → issues),
  `notificationQueryString`, `compareNotifications` (newest first, id tie-break), `mergeNotifications` (dedupe + order;
  a refreshed first page never drops loaded older pages), `addressedTo` ("To: Mehendi" / "To: Ana Ray, Ben Cole" /
  "To: Everyone (before invitations)" / "To: guests invited to the event (…)"), `nameList`, `GUEST_KIND_LABEL` /
  `ADMIN_KIND_LABEL`, `NOTIFICATION_KINDS`, `NOTIFICATION_PAGE_SIZE` (30)
- `arrival-summary.ts` — `arrivalSummary(data, tz, copy)` (the /travel summary: own flight / own way / answered by a
  party member, byline "Added by {name} · {when}"), `formatSavedAt`; admin notification text `arrivalNotice`,
  `arrivalStateOf` / `sameArrivalState`, `noticeGuestLabel`, `formatNoticeTime` ("Tue 8 Dec 3:35 AM IST")

## Components (`src/components`)

`SiteChrome` (header, footer, page header), `SiteDates` (header date range from `ms_dates`; `SyncSiteDates` on the
home page keeps the cookie current), `StayScope` (`display: contents` wrapper on /transport carrying `data-stay` from `ms_stay`, set before first paint by an inline script; CSS `.stay-note` / `.stay-hide-resort` in globals.css; `SyncStay` on the home page keeps the cookie current), `StoryPhotos` (home "From our travels": arch thumbnails unchanged, wrapped in buttons "View photo: <alt>" with a zoom cursor; lightbox `role=dialog` "Photo: <caption>" with the whole photo (`next/image` fill, `object-contain`, `sizes=100vw`), caption, "1 / 3", "Close photo" / Esc / tap beside the photo, "Previous photo" / "Next photo" / ←→ / swipe (wrapping), focus trapped and returned, body scroll locked, fade off under reduced motion), `Menu`, `FeaturedEvent`, `Countdown`, `EventCard`, `TransportInfo`
(`TransportInline`, `CoordinatorCard`), `EnableNotifications`, `LoginForm`, `LoginView`, `Markdown`, `ContentPage`,
`RefreshOnFocus` (router.refresh on focus/visibility, throttled 5 s), `NotificationInbox` (/notifications list + "Show older"), `ServiceWorkerRegister`, `ornaments`
(rings / heart / kolam rules, waves, `CityPair`: Space Needle — wave — ♥ — wave — gopuram), `admin/*` (`AdminTabs`, `EventManager`,
`EventForm`, `NotifyForm`, `NotificationBrowser` (Notify tab → "Notifications": toggle "All notifications" / "My notifications" (`aria-pressed`); All: "Filter by guest" search box → "Matching guests" buttons "Show notifications for <name>" (name / party, every word) → "What <name> can see" + "Clear guest filter", select "Kind"; entries show kind chip, IST time, "pushed to N guests", title, body, `addressedTo` line, link; "Show older"; the unfiltered first pages come from the server render and merge a refreshed render in), `InvitationPicker` (invitation checkboxes from `content/invitations.json`: `event` = every key + "Seen by N guests."; `notify` = every key + "No invitation set", each with its exact guest count, "Reaches N guests."; `guest` = the guest's own, "No invitation set → reception only" when none, plus a "Select all" button (`<name>-invitations-select-all`, disabled when all are ticked) — there is no "Everything"), `GuestAdmin` → `GuestManager` (`GuestList` with Edit, arrival count + `ArrivalReminder` ("Remind missing guests": dry run → confirm with names + editable message → send), device summary, filters "Show only missing arrival" / "Show only guests with no devices", views Guests / By party — each party card has `PartyRooms` (its rooms, or the members' own room numbers while it has none; "Edit rooms" / "Add rooms" opens `PartyRoomsEditor`: one fieldset per room, Add room / Remove room N, "Preview changes" = dry run of `POST /api/admin/parties/rooms` with a per-room New / Changed / Removed / No change chip, "Save rooms" only after a clean preview, any edit drops it); `GuestForm` add/edit with `PartyNameField` (datalist of existing parties + Joins / Will join / New party hint) and "Adults in the party" / "Kids in the party" under "Number of people in the party", and a "Kid" checkbox (the guest is a child; `GuestTable` column "Kid") — typing adults / kids fills in the number (`partySizeFromCounts`), a number that doesn't add up is flagged "Party size must equal adults + kids"; the Guests row's "Party: …" line and the By party card's "party size 4 (2 adults, 2 kids)" (`party-split`) show the split), `GuestTable` ("Add guests (table)": spreadsheet-like grid, one row per guest / one column per upsert parameter with header help, sticky header + first-name column, scrolls inside its own box; Add row / Duplicate / Remove, Enter moves down a column, a spreadsheet block pasted into any cell fills the grid, "Load existing guests" for bulk edits; "Preview changes" = dry run → per-row status chip + changed cells ("was: …") + "new hotel" / "new party" badges + errors on the exact cell; "Save N guests" only after a clean preview, any edit drops the preview), `ApiTokens`). `ArrivalForm` (/travel): with nothing entered, the empty form. Once the party has an answer, a settled read-only
summary (`arrival-summary`, below a fine rule): the guest's own flight ("EK 544 · Tue, Dec 8, 3:35 AM IST" + "Added by
Priya Sharma · Wed, Dec 2, 10:15 AM IST") with **Edit** (→ the form pre-filled, focus on Flight number; **Cancel** returns
without saving, focus back on Edit; **Save** returns to the updated summary and focuses it); "own way" with **Edit** (blank
flight form) and **Undo** (→ empty form, focus on Flight number); another member's answer with "Flying separately? Add
your flight". Confirmations go to an always-present `role="status"` live region (`arrival-status`); errors are
`role="alert"`. Copy: `content/ui.json` `arrival.summary*`. `ArrivalBanner` (home) is a client island and the **first element in `<main>`**, above the hero: a full-width attention strip (`.notice-banner` in globals.css: pale-gold paper, rose leading rule, rose "! Important" badge `.notice-badge`), `section role="region"` named "Important" + title, copy `content/ui.json` `arrival.bannerImportant` / `bannerTitle` / `bannerBody` / `bannerCta` / `bannerSelfCta` / `bannerSelfDone`. Two ≥44px actions side by side (stacked full-width below `sm`, 640px): "Add flight details" link (`/travel#arrival`) + "We'll get there ourselves" (PUT `{ selfArranged: true }`, brief confirmation in the same strip (`role="status"`), then gone). Fades in (`anim-fade`, off under reduced motion). All guest writes go through `POST /api/admin/guests/upsert`.

## Test hooks

| `data-testid` | Where | Extra attributes |
| --- | --- | --- |
| `featured-event` | Home hero card | `data-event-slug` |
| `countdown` | Inside featured card | `data-state`: `pending` (pre-hydration) / `counting` / `live` ("Happening now") / `over`; unit cells have `data-unit="days|hours|minutes|seconds"` |
| `event-card` | One per event in the schedule | `data-event-slug`; element id `event-<slug>` |
| `event-map-link` | An event card's "Open in Google Maps" link, on its own line under the venue name / address | — |
| `site-dates` | Header date range (hidden below `sm`, still has text) | |
| `transport-info` | Inline block in an event card when `needsTransport()`; also the coordinator card on `/transport` | event cards: `data-variant`: `coordinator` (default `ui.json` `transportNote` + "Shuttle details" + coordinator line) / `contact` (event listed in `ui.json` `transportNoteByEvent`, e.g. the Mehendi: its own note + `transportQuestions` "Questions? Contact us" + call / WhatsApp, no shuttle link or ride promise; `transportNoteFor()` in `src/lib/transport-note.ts`) |
| `stay-scope` | /transport wrapper | `data-stay`: `resort` / `resort-away` (absent = default page) |
| `stay-note` | /transport resort line (both in the HTML, CSS shows one) | `data-variant`: `all` / `away` |
| `transport-shuttles` | /transport markdown card (partner-hotel shuttles; hidden for `resort` and `resort-away`) | |
| `stay-away-events` | /transport "Events away from the resort" (only `resort-away`) | `data-variant="away"` |
| `transport-airport` | /transport "Back to the airport" (everyone) | |
| `story-photo` | Home thumbnail button (name "View photo: <alt>") | |
| `photo-lightbox` | Home photo lightbox (`role=dialog`); image `photo-lightbox-image`, swipe area `photo-lightbox-stage` | `data-index` |
| `menu-button` | Header burger (`aria-label="Menu"`, `aria-expanded`, `aria-controls="site-menu"`) | |
| `menu-panel` | Slide-in `role="dialog"` (only in the DOM while open; portalled to `<body>`) | |
| `enable-notifications` | Home page card and `/notifications` | `data-state`: `loading` / `unsupported` / `ios-needs-install` / `default` / `working` / `enabled` / `blocked` / `error` |
| `accommodation-details` | `/accommodation` | |
| `stay-card` | Home timeline: the guest's own check-in / check-out (`StayCard`, `stayTimeline()`), under its day, at `site.json` `checkInTime` / `checkOutTime` — only for guests with a stay (`hasStay()`: hotel, resort or room); "Check in at {hotel}", room, link `stay-card-link` → /accommodation (copy `ui.json` → `stay`). Not an event: never featured, no reminder, no .ics | `data-kind`: `check-in` / `check-out` |
| `party-rooms` | Inside `accommodation-details` when the party has rooms or other members (heading "Your party's rooms" / "Your party"); `room-group` per hotel (`data-hotel`) when more than one; one `party-room` per room and one `party-member` per member not in a room (`data-room-number`); `room-shared` inside a room shared with another party ("Sharing with …") | `party-room`: `data-room-number`, `data-own="true"` (+ `aria-current`) on the guest's own room |
| `party-rooms-admin` | `/admin` By party card: the party's rooms (`party-room-line` each, with `party-room-shared` "· Shared with …" when another party has the same room) + "Edit rooms of <party>" button | `data-rooms` (also on `party-group`) |
| `room-list-row` | `/admin` Guests tab, "Room list" view (`role=list` "Room list"; the guest search narrows it): one line per room across parties ("Room 214 · 3 people", "Shared" chip), `room-list-entry` per party entry ("Karthik · The Karthiks · 1 person") | `data-room-number` (empty = to be assigned), `data-shared="true"` when several parties are in it |
| `party-without-rooms` | `/admin` Guests tab, "Room list" view, under "No rooms entered yet" (`parties-without-rooms`): each party (or guest without a party) staying at a hotel / the resort / with a room number but with no party rooms entered (`partiesWithoutRooms()` in `src/lib/party-rooms.ts`): "Gautam Rao · Fortune Beach Resort, ECR Chennai · 3 people" + members. Guests with no stay are left out | — |
| `room-needs` / `room-needs-unmet` | `/admin` Guests tab "Room list" entries and Rooms tab entries (`RoomNeeds` in `PartyRooms.tsx`): "Needs · Sahana Naresh: first floor (one flight up), separate beds; rooms with …" per guest with needs, and "⚠ King bed — … needs separate beds" when the room-list room doesn't fit. `party-room-needs` on the By party room line | — |
| `guest-room-needs-form` / `guest-room-needs` | `/admin` guest form fieldset "Room needs" (Floor select, "Shares a room with (other guests)" picker, "Separate beds"); the guest list line "Room needs: …" (rooms-with shown on both guests) | — |
| `rooms-with-picker` / `rooms-with-chip` | The guest form's "Shares a room with" picker: one chip per guest (× = `Remove <name>`); typing picks from the guest list, anything else shows "Pick a guest from the list" | — |
| `room-over-capacity` | "Room list" rows and Rooms tab rows: "⚠ 3 adults — room holds 2 adults + 2 kids" when the assigned room-list room is too full | — |
| `party-rooms-form` | The rooms editor (`aria-label` "Rooms of <party>"); inputs labelled "Room N · Room number" / "Who's in it" / "People" / "Extra bed" / "Hotel (if different)" / "Check-in (if different)" / "Check-out (if different)" / "Notes"; fieldsets `party-room-edit` (`data-change` after a preview, `party-room-warning` when the preview says another party uses that room number — informational, Save stays enabled); `party-rooms-preview` (`data-changes`); `party-room-removed` | `data-hydrated="true"` once live |
| `arrival-details` | `/travel` arrival card (`#arrival`); its form has `data-hydrated="true"` once loaded — wait for it before typing | `data-state`: `loading` / `ready` / `error` |
| `arrival-summary` | Inside `arrival-details` once the party has an answer (replaces the form until Edit); group "Saved arrival details"; button "Edit" (or "Flying separately? Add your flight"), "Undo" for own way; children `arrival-summary-flight`, `arrival-summary-by` | `data-kind`: `flight` / `self`; `data-by`: `you` / `party`; `data-hydrated` |
| `arrival-status` | Live region (`role="status"`) in `arrival-details`: "saved" / "undone" confirmations | |
| `arrival-party-done` | Inside `arrival-summary` when another party member already answered (flight or "own way") | |
| `arrival-self-arranged` | Inside `arrival-summary` while the guest said they'll make their own way (buttons "Edit", "Undo") | |
| `arrival-banner` | Home page, first child of `main#main` (above the hero) while the guest's party has no arrival answer; region "Important When do you land?"; actions in `arrival-banner-actions`: "Add flight details" (link) / "We'll get there ourselves" | `data-hydrated="true"` once live |
| `arrival-banner-done` | Brief confirmation (`role="status"`) that replaces the banner, in the same top spot, after "We'll get there ourselves" | |
| `guest-arrival` | `/admin` Guests tab, one per guest row (list `aria-label="Guest list"`) | `data-filled`, `data-arrival`: `flight` / `self` / `missing` |
| `guest-invitations` | `/admin` Guests tab, per guest row and per member in "By party": the guest's invitation chips (`invitation-chip`, `data-invitation`: key, or `none` for "No invitation set → reception only") | `data-invitations`: valid keys, comma-separated |
| `guest-table-invitations` | "Add guests (table)": the list of invitation keys the Invitation column accepts | |
| `arrival-missing-count` | `/admin` Guests tab: "N parties haven't added arrival details" | `data-count` |
| `device-summary` | `/admin` Guests tab: "N of M guests have notifications on" | `data-with-devices`, `data-total` |
| `arrival-reminder` | `/admin` Guests tab, "Remind missing guests" (disabled at 0); confirm form `arrival-reminder-confirm` (reach line `arrival-reminder-reach` with `data-guests`/`data-parties`, names `arrival-reminder-recipients` under "Who gets it", "Reminder title", "Reminder message", "Send to N guests", "Cancel") | `data-hydrated` |
| `party-group` | `/admin` Guests tab, "By party" view: one card per party (`party-size` with `data-mismatch` — inside it `party-split` "(2 adults, 2 kids)" when members have a split —, `party-arrival`, `party-devices`) | `data-party`, `data-arrival` |
| `party-counts` | Guest form: the "Adults in the party" / "Kids in the party" inputs | |
| `party-hint` | Guest form, under "Party name": joins an existing party or starts a new one | `data-kind`: `existing` / `new` |
| `party-new` | Guest table preview badge on a `partyName` cell that starts a new party (also `hotel-new` on a hotel that will be created) | |
| `city-pair` | Seattle ↔ Chennai motif (`CityPair`: login card, site footer, `/offline`) | parts marked `data-part`: `needle`, `wave-left`, `heart`, `wave-right`, `gopuram` |
| `admin-event-form` | `/admin` Events tab (always shown: "New event", or "Edit …" after clicking Edit) | |
| `admin-notify-form` | `/admin` Notify tab (hidden until the tab is selected — click `role=tab` "Notify" or load `/admin#notify`) | |
| `admin-guest-form` | `/admin` Guests tab: add / edit form (`aria-label` "Add guest" or "Edit <first> <last>") | `data-hydrated="true"` once live |
| `admin-guest-table` | `/admin` Guests tab: "Add guests (table)" form (click tab "Guests" or `/admin#guests`); cells are labelled "Row N · <column>" (e.g. "Row 2 · Last name", "Row 1 · Lands (IST)") | `data-hydrated="true"` once live |
| `guest-table` | The grid in `admin-guest-table`; rows `guest-table-row` (`data-status`: `none` (no preview) / `create` / `update` / `unchanged` / `error`, `data-guest-id` for loaded guests) with status chip `guest-row-status`; cells `td[data-field="<param>"]` + `data-changed="true"` / `data-error="true"` after a preview; summary `guest-preview-summary`; error list `guest-table-errors` (buttons focus the cell) | |
| `inbox-list` | `/notifications` inbox list (inside region "Inbox"); entries `inbox-item` (`data-notification-id`); button `inbox-show-older` ("Show older", only while older entries exist) | `data-count` (entries shown) |
| `admin-notifications` | `/admin` Notify tab, "Notifications"; list `admin-notification-list` (`aria-label` "Notifications", `aria-busy` while loading, `data-count`), entries `admin-notification` (`data-kind`, `data-notification-id`; "To: …" line `admin-notification-to`), `admin-notification-filters`, chosen guest `admin-notification-guest` (`data-guest-id`), button `admin-notifications-older` | `data-view`: `all` / `mine`; `data-hydrated` |
| `guest-directory` | `/admin` Directory tab; search box "Search the directory", group "Group by" (By party / By room / By hotel); `directory-count` (`data-count`); `directory-group` per group (`data-group` = its title); `directory-row` per guest | `data-view`; rows: `data-guest-id`, `data-first-floor` |
| `admin-read-only` | `/admin` for managers: "You can see everything here, remind guests about arrival details and help with support requests, but not change anything else." | |
| `admin-view-as` | admins only: "View as guest" panel below the footer on every page (`id="view-as"`, client-rendered from the `ms_role` cookie) | |
| `view-as-guest` | inside `admin-view-as`: select "View as guest", "View as this guest", while viewing "Viewing as …" + "Open their home page" / "Stop viewing as guest" | `data-viewing` (guest id, empty when not viewing) |
| `admin-api-tokens` | `/admin` Test tab, "API access"; new secret in `api-token-secret` (shown once); rows `api-token-row` (`data-revoked`) | |

Accessible names worth using: login fields "Last name" and "Last 4 digits of your phone", button "Enter";
menu "Close menu" / "Log out"; event form labels "Title", "Starts (IST)", "Ends (IST, optional)", "Venue",
"Category", "Reminder", checkboxes "At the resort", "Published", "Notify guests about this change", submit
"Create event" / "Save changes"; per-row buttons "Edit <title>", "Delete <title>" (uses `window.confirm`);
notify form "Title", "Message", "Link (optional)", group "Send to" with one checkbox per invitation named "<label> (N guest[s])"
(e.g. "Mehendi (2 guests)") plus "No invitation set (N guests)", submit "Send" — **disabled while nothing is ticked** —
then "Send to N guest(s)"; event form group "Invitations" (checkboxes named by label: "Wedding", "Reception",
"Resort events (mixer, games…)", "Social mixer", "Mehendi"); guest form group "Invitation" (every label, + button "Select all"); reach lines `data-testid="notify-invitation-reach"` / `event-invitation-reach` / `guest-invitation-reach`;
Guests tab select "Invitation" ("Any invitation", each label, "No invitation set"); guest rows "Edit <first> <last>" / "Remove <first> <last>", guest form submit
"Add guest" / "Save changes", "+ Add instead"; guest table "Add row", "Load existing guests", "Copy header row", link "Download sample", per row "Duplicate row N" / "Remove row N",
"Preview changes", "Save N guest(s)"; API access "Token name", "Create token", "Revoke <name>".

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

- `tests/unit/frontend/**` — helpers (notification cursor encode/decode + query/filter mapping + merge + addressed-to + guest picker matching, invitation counts / reach, featured-event priority & IST-day edge cases, time zones, ics, admin payloads,
  push detection) and components (Countdown with fake timers, LoginForm, Menu, EnableNotifications, RefreshOnFocus).
- `tests/integration/ui/**` — login flow against a fake API, admin EventForm/EventManager payloads (IST → UTC, PATCH vs POST, delete),
  NotifyForm (invitation picker, Send disabled until one is ticked, recipient count), notification history
  (`notification-history.test.tsx`: inbox "Show older" appends pages / error / refresh merge; admin browser: addressed-to
  lines, guest search + kind filter requests, Clear, Show older with filters, My notifications), GuestForm (via the upsert procedure, invitation checkboxes), GuestList (chips, Invitation filter), GuestManager edit flow, party rooms editor + shared rooms (By party: "Shared with" lines, the preview's shared-room note, the Room list view + search; `accommodation-shared-room.test.tsx`: the real /accommodation page's "Sharing with" line) (By party: rooms / fallback, preview → save, edit drops the preview, errors, remove), GuestTable (type / paste a block → preview with cell errors → save gated on a clean preview, keyboard, duplicate/remove, load existing), ApiTokens.
- `next/navigation` is mocked via `nav-mock.ts` in each folder.
