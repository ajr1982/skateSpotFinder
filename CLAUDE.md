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
- `npm test`: Vitest across all packages (projects: `shared`, `server`, `deploy`, `client`)
  - one package: `npx vitest run --project server`
  - one file or test: `npx vitest run server/src/app.test.ts -t "health"`
- `npm run e2e`: Playwright tests in `e2e/` (Chromium; smoke tests on Vite dev :5174, offline tests on a production build served by `vite preview` on :4175; `/api` is mocked with `page.route`, so no server or upstream calls). First run needs `npx playwright install chromium`.
- `node scripts/generate-icons.mjs`: re-render the PWA icons from `client/icon.svg`
- `npm run screenshots`: re-make the README images in `docs/screenshots/` (a Playwright project that only exists when `SCREENSHOTS` is set; sample data, real tiles)
- `npm run build`: production build of the client (Vite)

CI (`.github/workflows/ci.yml`) runs format:check, lint, typecheck (incl. root config files and `e2e/`), test and build, plus a separate e2e job, on pushes to master and on PRs.

## Architecture notes

- `@skate/shared` is imported as TypeScript source (no build step). It holds the API types and the pure helpers that both sides need (e.g. `isWithinSpanLimit`).
- `buildApp({ db, accounts, fetch, now, sleep, proxySecret })` (`server/src/app.ts`) takes its side effects as arguments. `db` is local better-sqlite3 for the upstream cache only; `accounts` is a libSQL client (`server/src/accountsDb.ts`: Turso in production, a file locally, `:memory:` in tests) for users, sessions and saved spots, migrated in an `onReady` hook. Route tests use `createTestApp()` from `server/src/test-helpers.ts`, which gives in-memory DBs, a `vi.fn` fetch, an advanceable clock and an instant `sleep`, plus `app.inject()`. Don't mock modules or the network.
- Deploy: Cloudflare Pages serves `client/dist`; `functions/api/[[path]].ts` forwards `/api` to Render using `deploy/proxy.ts` (pure, tested in the `deploy` Vitest project). With `PROXY_SECRET` set the API refuses requests without it (except `/api/health`) and trusts `X-Client-IP` (`server/src/proxy.ts`). Outbound, with `UPSTREAM_RELAY_URL` set, the API's `fetch` is `relayFetch` (`server/src/upstream/relay.ts`), which sends upstream calls through `functions/relay.ts` → `deploy/relay.ts` (secret plus an exact URL allowlist: add any new upstream URL there). `render.yaml` is the API blueprint; security headers are in `client/public/_headers`. Steps are in the README's Deploying section.
- Upstream calls go through `server/src/upstream/` (`fetchJson` adds the User-Agent and timeout) and are wrapped in `createCache()` (`server/src/cache.ts`): SQLite read-through, stale-on-error, and dedupe of concurrent requests. `OVERPASS_URL` is a comma-separated list; `fetchSpots` tries each instance in order and moves on after any failure (including HTML error pages sent with 200), then waits and tries the list once more. `/api/spots` first looks for any cached area that contains the requested snapped box (`createCacheLookup`), so zooming in doesn't re-query Overpass.
- The cache stores normalised data. Bump `SPOTS_CACHE_VERSION` in `server/src/routes/spots.ts` whenever `normalizeOverpass` output changes.
- Weather: `GET /api/weather` snaps to a 0.1° cell with `weatherCell` (shared, so client and server agree). Bump `WEATHER_CACHE_VERSION` in `server/src/routes/weather.ts` whenever `normalizeOpenMeteo` output changes.
- Scoring: the client scores spots itself (`client/src/scoring.ts`: one weather query per cell, then `scoreSpot` with a ticking `useNow`). `scoreSpots` returns the sorted list that feeds the markers, the list and the status line. Tune rules only through the named constants in `shared/src/score.ts`, and update `score.test.ts` / `score.edge.test.ts` to match.
- Details: `App` holds the selected `Spot`; list rows and markers both open `SpotDetails` (there are no popups). Focus changes that need the next render go through the `focusRequest` state in `App`. The best-time strip uses `scoreTimeline` / `nextGoWindow` / `groupByDay` from `shared/src/timeline.ts`, and times are shown with the forecast's `utcOffsetSeconds` (spot-local), formatted in `client/src/bestTime.ts`.
- Accounts: `server/src/auth/` (argon2id via Node's `crypto.argon2`, sessions table storing SHA-256 of the cookie token, in-memory failed-login throttle). Account SQL is async (`accounts.execute`); check `rowsAffected`, not `lastInsertRowid`, after conditional inserts. `GET /api/auth/me` returns `{ user: null }` when signed out (not 401). Routes in `routes/auth.ts` and `routes/saved.ts`; `signUp()` in `test-helpers.ts` gives a session cookie for route tests. Writes with a `Sec-Fetch-Site` other than `same-origin` are refused (hook in `app.ts`).
- Saved spots: one `SavedStore` interface (`client/src/saved/store.ts`) with an IndexedDB store (signed out) and `accountStore` in `api.ts` (signed in). `useSavedSpots` picks one; sign-in moves device spots into the account (`importLocalSpots`). Validation for both lives in `shared/src/saved.ts`. Saved spots become `Spot`s via `savedToSpot` (custom ones get `custom/<id>` ids) so scoring, list, markers and details work unchanged. Client tests use `fake-indexeddb`.
- Offline: `vite-plugin-pwa` builds the service worker (app shell plus OSM tiles only, never `/api`; off in dev). Data offline comes from the persisted TanStack cache (`client/src/queryCache.ts`): only spots, weather, account and the account's saved spots are persisted. Bump `QUERY_CACHE_BUSTER` whenever a persisted response shape changes. Use `useOnline()` (`client/src/online.ts`) for offline UI. Device saved-spot queries and mutations use `networkMode: 'always'`.
- E2E has two Playwright projects: `chromium` (smoke tests on the Vite dev server) and `offline` (`e2e/offline.spec.ts` on `vite build` + `vite preview`, where the service worker exists). Shared `/api` mocks are in `e2e/fixtures.ts`. Client tests alias `virtual:pwa-register/react` to `client/src/pwa-register.stub.ts`.
- Real OSM tagging is messy: most skateparks are `leisure=pitch` + `sport=skateboard`, and `sport=skateboard` also matches shops. Check changes against real Overpass output, not just fixtures.
- Client: `App.tsx` owns the Leaflet map instance and bounds. `useSpots` (`client/src/spots.ts`) debounces bounds into TanStack Query. Leaflet isn't unit-tested (jsdom), only via e2e, so keep logic in plain functions and components outside `MapView`.
- The spots list is the keyboard and screen-reader equivalent of the markers. Keep both in sync when adding spot features.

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
