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

## Shipping
- Run `npm run typecheck`, `npx vitest run` and `npm run test:e2e` before merging. Only merge when all are green.
- Work on a feature branch, open a PR into `main`, and merge it once tests are green (standing instruction from the
  owners). Vercel deploys `main` to production: https://muru-soko-wedsite.vercel.app
