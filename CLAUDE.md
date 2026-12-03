# Working principles for this repo

Read `docs/ARCHITECTURE.md` (contract), `docs/FRONTEND.md`, `docs/TESTING.md` and `AGENTS.md` (Next.js 16 notes) first.

## Look and feel is fixed
- **Do not change the general look and feel of the guest-facing site** — layout, styling, copy placement, or what
  appears on guest pages — to add or simplify functionality. Visual changes interfere with the owners' testing.
- The home page and menu pages must look the same for admins and guests. **Admin-only features belong inside the
  admin page** (`/admin`, as tabs or buttons there), never as extra buttons/chips on guest pages.
- Visual changes happen only when the owners explicitly ask for them.

## Content is separate from code
- Editable copy lives in `content/` (site.json, ui.json, pages/*.md). Events and guests live in the database and are
  managed in the admin UI. Never hard-code couple-editable copy in components.

## Caching (read before adding or changing a page)
- **Login gate:** `src/proxy.ts` checks the session cookie's signature before every page (no database). Pages that
  show personal data must still call `requireGuest()` / `requireAdmin()`; API routes check auth themselves.
- **Static vs dynamic pages:** pages built only from `content/` are pre-built and served from the CDN. Reading the
  session (`requireGuest()`) automatically makes a page dynamic. Every page must be declared in
  `src/route-policy.json`; `scripts/check-route-policy.mjs` runs after every build and fails the build/deploy on a
  mismatch. Don't read cookies or the database in `src/app/(app)/layout.tsx` (it would make every page dynamic).
- **Data cache:** per-guest and admin data is cached in memory via `cached()` in `src/server/cache.ts`. Each entry
  stores the `data_versions` stamps of the tables it depends on plus a max age (`CACHE_POLICY`); every read does one
  tiny stamp query and reloads if anything it depends on changed. Stamps are maintained by Postgres triggers on
  `events`, `guests`, `hotels`, `notifications`, `party_rooms` and `push_subscriptions`. A new table whose data is cached needs a trigger
  (new migration) and an entry in `TRACKED_TABLES`. Kill switch: `DATA_CACHE=off`.

## Shipping
- **While working, run only the tests related to the change** (e.g. `npx vitest run <file or pattern>`,
  `npx playwright test <spec>`) plus `npm run typecheck`. Don't run the full suites after every step — it burns the
  owners' usage.
- **Before merging to `main`, run the full suites once:** `npm run typecheck`, `npx vitest run` and
  `npm run test:e2e`. Only merge when all are green.
- Also wait for the PR's GitHub CI to finish green before merging — it runs the iPhone project on real WebKit
  (Safari), which can't run locally. "mergeable_state: unstable" means CI is still running or failing: don't merge.
- Work on a feature branch, open a PR into `main`, and merge it once tests are green (standing instruction from the
  owners). Vercel deploys `main` to production: https://muru-soko-wedsite.vercel.app
