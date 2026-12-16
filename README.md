# muru-soko-wedsite

Website for Murugan (Muru) & Amanda (Soko)'s wedding: Chennai, December 9–10, 2026, at Fortune Beach Resort, ECR
(the Mehendi is on December 8 at the groom's family home). Guests log in with their **last name + the last 4 digits of
their phone**, and see their own schedule, room, transport, travel details and notifications.

- **Production:** https://muru-soko-wedsite.vercel.app (Vercel deploys `main` automatically)
- **Stack:** Next.js 16 (App Router, React 19, TypeScript), Tailwind v4, Drizzle ORM on Postgres (Supabase in
  production, embedded PGlite locally and in tests), Web Push, Vitest + Playwright.

---

## Handoff: start here (humans and AI agents)

Read these before changing anything. They are the source of truth; this README is the map.

| File | What it is |
| --- | --- |
| [`CLAUDE.md`](CLAUDE.md) | **Working rules** (look and feel is fixed, content vs code, caching, shipping). Binding for every agent. |
| [`AGENTS.md`](AGENTS.md) | Next.js 16 is newer than most models' training data: read `node_modules/next/dist/docs/` before writing Next code. |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | The contract: stack, HTTP API (every route, auth, request/response), domain rules (invitations, roles, view as guest, rooms, notifications), caching, env vars. |
| [`docs/FRONTEND.md`](docs/FRONTEND.md) | Every page, component and `data-testid`; accessibility conventions. |
| [`docs/TESTING.md`](docs/TESTING.md) | The four test layers, how e2e is isolated, how to run one test. |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Vercel + Supabase setup, secrets, cron reminders, entering guests, API tokens, local dev, editing content. |

### Rules that bite (summary of `CLAUDE.md`; read the full file)

1. **Don't change the guest-facing look and feel** (layout, styling, what appears on guest pages) unless the owners
   explicitly ask. Admin-only features go inside `/admin`. The one owner-approved exception is the admins-only
   "View as guest" panel below the footer of every page.
2. **Copy lives in `content/`** (`site.json`, `ui.json`, `invitations.json`, `pages/*.md`). Never hard-code wording the
   couple might edit. Events and guests live in the database and are managed in `/admin`.
3. **Caching:** pages built only from `content/` are static (CDN). Don't read cookies or the database in
   `src/app/(app)/layout.tsx`. Every page must be listed in `src/route-policy.json` (the build fails otherwise).
   Cached tables need a `data_versions` trigger (migration) and a `TRACKED_TABLES` entry.
4. **Live data is never edited directly in the database.** Changes go through the admin UI or the admin API, always
   as a dry run / preview first, and only after the owners say "send".
5. **Never commit real guest data** (names, phones) to the repo. Delete local copies of production data after use.

### Owner preferences (standing instructions)

- Work on a feature branch, open a PR into `main`, merge once everything is green. Vercel then deploys production.
- **Merge only when all of these are green with 0 flaky tests:** `npm run typecheck`, `npx vitest run`,
  `npm run test:e2e` (locally), **and** the PR's GitHub CI (it runs the iPhone project on real WebKit/Safari, which
  can't run locally). GitHub `mergeable_state: unstable` = CI still running or failing: don't merge.
- **GitHub Actions minutes are limited** (private repo, 2,000 min/month; one CI run ≈ 20 min). CI runs only on pull
  requests (not on pushes, not for `*.md` / `docs/**`-only changes). Batch work into **one PR = one CI run**: run the
  full suites locally first, push once, and don't push follow-ups while CI is running unless needed. Use `[skip ci]`
  in the commit message for docs-only commits.
- Explain changes in plain language; for live-data changes show the exact request and a current-vs-new preview first.

---

## Run it locally

```bash
npm install
npm run db:seed     # embedded Postgres in .data/pglite + test accounts + the seeded events
npm run dev         # http://localhost:3000
```

No Docker or Postgres needed: without `DATABASE_URL` the app uses PGlite in `.data/pglite` and applies migrations on
first use. Delete `.data/` to start over. `.env.example` lists every variable; all have local defaults.

**Test accounts** (seeded everywhere unless `DISABLE_TEST_ACCOUNTS` is `true` (none) or `admin` (Guest only; production)): `Admin` / `0000` (admin) and `Guest` /
`0000` (guest). Both hold every invitation.

## Tests

| Command | What | Time |
| --- | --- | --- |
| `npm run typecheck` | `tsc --noEmit` over app, tests and e2e | ~10 s |
| `npx vitest run` (= `npm test`) | unit (jsdom + node) and integration (route handlers + UI forms against in-memory PGlite) | ~1–2 min |
| `npm run test:e2e` | Playwright on a real production build: `iphone`, `android`, `desktop` projects, one shared server on port 3400 | ~5 min |

```bash
npx vitest run tests/unit/backend/audience.test.ts        # one file
npx playwright test e2e/admin.spec.ts -g "visibility"     # one e2e test
npx playwright test --project desktop                     # one device
E2E_SKIP_BUILD=1 npx playwright test                      # reuse the last e2e build
```

Everything runs offline (PGlite, mocked push). See [`docs/TESTING.md`](docs/TESTING.md) for isolation rules
(`makeGuest`, per-test IP, the e2e Guest's fixed invitations).

## Repository map

| Path | What |
| --- | --- |
| `src/app/(app)/` | Logged-in pages: home/schedule, menu pages (`[slug]`), accommodation, travel, notifications, `/admin` |
| `src/app/api/` | HTTP API (guest routes, `admin/*`, `cron/reminders`, `auth/*`, `push/*`) |
| `src/app/login`, `src/proxy.ts` | Login page; the proxy checks the session cookie signature before every page |
| `src/components/` (`admin/`) | UI components; admin tabs live in `components/admin` |
| `src/lib/` | Pure, shared logic (invitations, events, dates, forms, rooms, party logic). Safe in browser and server |
| `src/server/` | Server-only: auth, services, cache, push, reminders, guest upsert, validation (zod), `db/` (schema, pool + limiter, seed) |
| `drizzle/` | SQL migrations + `meta/` journal and snapshots (applied on deploy by `vercel-build`) |
| `content/` | All editable copy and the invitation list; `content/seed/` = initial events + sample guest TSV |
| `tests/unit`, `tests/integration`, `e2e/` | Vitest and Playwright suites |
| `scripts/` | `migrate.ts`, `seed.ts`, `check-route-policy.mjs` |

## Architecture in one page

- **Auth:** last name + phone last 4 → signed JWT in the httpOnly `ms_session` cookie. Login is rate limited (10
  failures per IP + last name, 50 per IP). Roles: `guest`, `manager` (sees `/admin` read-only, guests without phone
  numbers; can remind guests about arrival details and answer support requests), `admin`. Guests ask for help on `/support`; admins and managers reply and
  resolve in Admin → Support. Admins can "view as guest" (read-only, `ms_view_as` cookie).
- **Invitations** (`content/invitations.json`): `marriage`, `reception`, `resort-events`, `social-mixer`, `mehendi`.
  A guest sees an event if they share a key with its audience; no invitation means reception only. The old `all`
  ("Everything") is retired; a leftover `all` reads as every invitation.
- **Data access:** pages call `src/server/services.ts` directly; client components change data via the HTTP API.
  Reads are cached in memory per table version (`src/server/cache.ts`): repeat visits cost one tiny query.
- **Database:** Supabase through the transaction pooler (`DATABASE_POSTGRES_URL`, pool of 10). Queries go through a
  limiter (`src/server/db/limit.ts`) so postgres.js never pipelines through the pooler (that caused mixed-up results
  and hangs). Migrations use the direct URL (`DATABASE_POSTGRES_URL_NON_POOLING`).
  Every table has row-level security on and no policies (`0028_enable_rls`), so Supabase's public Data API
  (the `anon` and `authenticated` roles) can read nothing; the app connects as the table owner and is not limited.
  New tables: add `.enableRLS()` in `schema.ts`.
- **Schema changes:** edit `src/server/db/schema.ts` → `npm run db:generate`, or hand-write a data migration in
  `drizzle/` with a journal entry whose `when` is greater than the previous one and a snapshot chained to the previous
  one (see `0014_retire_all_invitation`). Add an upgrade-path test in `tests/integration/api/migrations-upgrade.test.ts`.
- **Push and reminders:** Web Push (VAPID) via `public/sw.js`. Event reminders: `GET /api/cron/reminders` with
  `Bearer CRON_SECRET`, called every 5 minutes by **cron-job.org** (the GitHub Actions schedule is off to save
  minutes; `.github/workflows/reminders.yml` is manual-only).

## Operating the live site

- **Admin UI:** `/admin`: Events, Notify, Guests (admins only), Directory, Rooms, Hotels, Test (test tools, API
  tokens).
- **Admin API for scripts/agents:** create a token in **Admin → Test → API access**, send it as
  `Authorization: Bearer <token>`. Use `dryRun: true` first where supported (guest upsert, party rooms, rooms). Wrong
  tokens count toward the login rate limit, so don't retry in a loop. Examples: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
  For Claude Code cloud sessions, the token is stored as an environment network secret for
  `muru-soko-wedsite.vercel.app` and injected by the proxy. Never paste it in chat or commit it.
- **Logs:** Vercel Hobby keeps runtime logs for about 1 hour. Check soon after an incident.
- **Test accounts in production:** `DISABLE_TEST_ACCOUNTS=admin` (since Dec 4 2026): the `Admin / 0000` test account is
  off and deleted; `Guest / 0000` stays for checking the guest view. Set `true` to turn off both.
