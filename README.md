# Skate Spot Finder

A map of skate parks and street spots near you, each with a live "should I skate?" score based on current and recent weather. Installable as a PWA. Built with free, keyless APIs (OpenStreetMap Overpass, Open-Meteo).

> Status: milestone 2 (map and spots) complete. You can search for a town or use your location, and see skate spots from OpenStreetMap on the map and in a keyboard-friendly list. Weather scoring comes next (see `SPEC.md`).

## Run it locally

Requires Node 22+.

```sh
npm install
npm run dev        # API on http://localhost:3000, app on http://localhost:5173
```

Optional server environment variables:

| Variable       | Default                                   | Purpose                                                  |
| -------------- | ----------------------------------------- | -------------------------------------------------------- |
| `PORT`, `HOST` | `3000`, `127.0.0.1`                       | Where the API listens                                    |
| `DB_PATH`      | `server/data/skate.db`                    | SQLite file (the upstream cache)                         |
| `OVERPASS_URL` | `https://overpass-api.de/api/interpreter` | Point at an Overpass mirror if the main instance is busy |

## Tests and checks

```sh
npm test                                  # unit and integration tests, all packages
npx vitest run --project server           # one package
npm run e2e                               # Playwright smoke test (first run: npx playwright install chromium)
npm run lint && npm run typecheck && npm run format:check
```

CI runs all of these on every push to `master` and on pull requests (GitHub Actions).

## Project layout

- `client/`: Vite + React + TypeScript, TanStack Query, Leaflet via react-leaflet
- `server/`: Fastify + TypeScript, SQLite via better-sqlite3
- `shared/`: API types and small pure helpers used by both (and later the scoring function)
- `e2e/`: Playwright smoke test

## How spot data flows

1. The map reports its bounds when it stops moving. The client waits 300 ms, then calls `GET /api/spots?bbox=…`.
2. The server snaps the bbox outward to a 0.1° grid and looks up `spots:<snapped bbox>` in the SQLite `cache` table.
3. On a cache miss, it queries Overpass for `leisure=skatepark` and `sport` containing `skateboard` (it is often a list such as `skateboard;bmx`) in the snapped area. It then normalises the results to our `Spot` type, stores them for 24 h, and returns them.
4. If Overpass fails, the server serves the expired copy with `stale: true` (the UI says so), or a 502 with a readable message if it has nothing cached.

Place search works the same way through `GET /api/geocode?q=…` (Open-Meteo geocoding, cached for 7 days).

## Decisions and trade-offs

- **npm workspaces monorepo.** Using one repo and one lockfile means shared types can't drift between client and server. I picked npm over pnpm because it ships with Node, so there's nothing extra to install.
- **The shared package is consumed as TypeScript source.** Vite (client) and tsx (server) compile it on the fly, so there's no build step to forget during development. A production build is set up at deployment time.
- **Every upstream call goes through our server.** The browser only talks to `/api` (proxied by Vite in dev). That lets the server cache aggressively, send a descriptive User-Agent, and protect Overpass, a shared volunteer-run service, from one request per visitor. It also avoids CORS setup. Map tiles are the exception: they load straight from OpenStreetMap, as their usage policy expects.
- **Cache keyed by a snapped bbox.** Rounding the view outward to a 0.1° grid means small pans and zooms reuse the same entry. The trade-off is that panning into the next grid cell refetches a whole area. A per-tile cache would hit more often but needs several Overpass queries per view.
- **The cache serves stale data rather than an error.** Spots rarely change, so yesterday's list is far more useful than an error screen. The response's `stale` flag lets the UI be honest about it.
- **Concurrent requests for the same area share one upstream call.** A burst of map moves can't send duplicate queries to Overpass.
- **Being a polite Overpass client.** At most two Overpass queries run at once (a small promise queue), because Overpass allows about two per IP address. After a failure, that area isn't retried for 60 s: requests get the stale copy (or the error) straight away instead of each waiting out a 45 s timeout. A busy Overpass can also answer HTTP 200 with an empty list and a "runtime error" remark. That counts as a failure, because caching it would show "no spots" for a day.
- **Area cap.** Views wider than 0.5° are rejected (400) and the client shows "Zoom in" instead of asking. The limit lives in `shared`, so client and server agree.
- **Overpass timeouts.** The query gets 25 s on Overpass's side, and our HTTP request waits 45 s. When Overpass is busy the queue adds time, and a slow answer that still arrives gets cached instead of thrown away.
- **Classifying spots.** Most skateparks in OSM are tagged `leisure=pitch` + `sport=skateboard`, not `leisure=skatepark`. So any `leisure` facility counts as a park, and anything else tagged `sport=skateboard` is a street spot. Skate shops also match `sport=skateboard` and are dropped. The cache key is versioned, so changing these rules doesn't serve old-format data.
- **Dependency injection instead of HTTP mocking.** `buildApp({ db, fetch, now })` takes its side effects as arguments. Tests pass an in-memory SQLite database, a fake `fetch` and a controllable clock, so no mocking library is needed.
- **Reduced motion.** Leaflet doesn't honour `prefers-reduced-motion`, so the app checks it itself. The map jumps instead of flying, and zoom and fade animations are turned off.
- **Location only on request.** The "Use my location" button asks for permission when pressed, never on page load, which is less intrusive and passes Lighthouse's best-practices audit.
- **A list as well as the map.** Map markers can't be reached with a keyboard, so the "Spots in view" list offers the same spots and actions. After a place search, focus moves to that list.
- **E2E with a mocked `/api`.** The Playwright smoke test runs the real client in Chromium but serves fixture JSON for `/api`, so it never depends on (or loads) Overpass and Open-Meteo. The server side is covered by its own route tests.
