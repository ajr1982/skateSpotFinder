# Skate Spot Finder

Full spec: @SPEC.md. Read it before starting any milestone.

## Layout

- `/client`: Vite + React + TypeScript (react-leaflet, TanStack Query)
- `/server`: Node + TypeScript + Fastify + SQLite (better-sqlite3)
- `/shared`: shared types and the pure skateability scoring function

## Commands

All run from the repo root (npm workspaces).

- `npm run dev`: server on :3000 (`tsx watch`) and client on :5173 (Vite, proxies `/api` to the server)
- `npm run lint` / `npm run typecheck` / `npm run format:check` (`npm run format` to fix)
- `npm test`: Vitest across all packages (projects: `shared`, `server`, `client`)
  - one package: `npx vitest run --project server`
  - one file or test: `npx vitest run server/src/app.test.ts -t "health"`
- `npm run e2e`: Playwright smoke test (not added yet; planned for milestone 2)
- `npm run build`: production build of the client (Vite)

CI (`.github/workflows/ci.yml`) runs format:check, lint, typecheck (incl. root `vitest.config.ts`), test and build on pushes to master and on PRs.

`@skate/shared` is imported as TypeScript source (no build step). Server routes are built in `buildApp()` (`server/src/app.ts`) and tested with `app.inject()`.

## Conventions

- TypeScript strict. No `any` without a comment saying why.
- The browser never calls Overpass or Open-Meteo directly. All upstream calls go through the server, with caching and a descriptive User-Agent.
- Scoring logic lives only in `/shared` and must stay pure (no I/O, no Date.now(); pass time in).
- Small functions, descriptive names, comments only for the "why".
- Mobile-first UI. Keyboard-accessible controls with labels.

## Working agreement

- Work on one milestone at a time. Start in plan mode and show me the plan first.
- Each milestone ends with: lint, typecheck and tests passing, then a commit.
- Ask before adding any dependency, and never add a paid service or one that needs a credit card.
- Explain non-obvious decisions briefly, in code comments or the README, so I can talk through them in an interview.
- Prefer boring, well-known solutions over clever ones.

## Before finishing a milestone

Run the `milestone-check` skill, and ask the `code-reviewer` subagent to review the diff.
