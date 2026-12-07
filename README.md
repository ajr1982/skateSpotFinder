# Skate Spot Finder

A map of skate parks and street spots near you, each with a live "should I skate?" score based on current and recent weather. Installable as a PWA. Built with free, keyless APIs (OpenStreetMap Overpass, Open-Meteo).

> Status: milestone 4 (detail view) complete. Search for a town or use your location to see skate spots from OpenStreetMap. Each spot gets a **Go / Maybe / Wait / No** score with a short reason (e.g. "Dry for 5h, light wind"), on the map and in a keyboard-friendly list sorted best first. Choose a spot for its details (surface, lighting, opening hours, distance, OSM link) and a 7-day hourly "best time" strip with the next good window. Saved spots come next (see `SPEC.md`).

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
- `shared/`: API types, small pure helpers used by both, and the scoring function
- `e2e/`: Playwright smoke test

## How spot data flows

1. The map reports its bounds when it stops moving. The client waits 300 ms, then calls `GET /api/spots?bbox=…`.
2. The server snaps the bbox outward to a 0.1° grid and looks up `spots:<snapped bbox>` in the SQLite `cache` table.
3. On a cache miss, it queries Overpass for `leisure=skatepark` and `sport` containing `skateboard` (it is often a list such as `skateboard;bmx`) in the snapped area. It then normalises the results to our `Spot` type, stores them for 24 h, and returns them.
4. If Overpass fails, the server serves the expired copy with `stale: true` (the UI says so), or a 502 with a readable message if it has nothing cached.

Place search works the same way through `GET /api/geocode?q=…` (Open-Meteo geocoding, cached for 7 days).

## How a spot is scored

`scoreSpot` (`shared/src/score.ts`) starts at 100 and subtracts a penalty per rule. Every threshold is a named constant at the top of the file.

| Rule                                 | Penalty                                     |
| ------------------------------------ | ------------------------------------------- |
| Raining now (≥ 0.1 mm this hour)     | −70                                         |
| Rain in the next 2 h (≥ 0.1 mm)      | −40                                         |
| Still wet from rain in the past 24 h | up to −60, fading to 0 over the drying time |
| Wind over 25 / 35 / 50 km/h          | −10 / −30 / −50                             |
| Below 5 °C / below 2 °C (ice risk)   | −10 / −40                                   |
| Above 28 °C / above 32 °C            | −10 / −30                                   |

- **Drying time** depends on surface: concrete and paving 2 h, asphalt 3 h, wood 6 h, unknown 3 h. It is ×1.5 when humidity is over 85% and ×2 after 5 mm or more of rain.
- **Indoor** spots always score 100. **Covered** spots skip the rain and wet rules, but wind and temperature still count.
- **Labels:** 75+ Go, 50+ Maybe, 25+ Wait, otherwise No.
- **The reason** is the biggest penalty's text, or "Dry for Nh" plus a wind word when nothing applies.

Weather comes from `GET /api/weather?lat=&lon=`. The server snaps coordinates to a 0.1° cell, fetches the past day and next 7 days of hourly data from Open-Meteo, and caches it for 30 minutes in the same SQLite cache as spots. The client makes one request per cell in view (nearby spots share one), and re-scores every 5 minutes so scores move on as the hours pass.

## Best time this week

For the selected spot, `scoreTimeline` (`shared/src/timeline.ts`) runs the same `scoreSpot` for every forecast hour, treating each hour as "now". So rain on Tuesday morning makes Tuesday afternoon a drying hour, just as it would in real time. `nextGoWindow` finds the first run of two or more Go hours, and `groupByDay` splits the hours into the spot's local days for the 7 rows of the strip. Each row has a text summary ("Go 10:00–16:00"), so the coloured cells are only a visual aid.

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
- **Scoring lives in `shared/` and is pure.** `scoreSpot` takes the hours, the current time and the spot's tags, and does no I/O and never reads the clock. That makes every rule testable with plain inputs, including edge cases like gaps, duplicates and unsorted hours. The client scores locally, so moving the clock forward needs no new request, and the server could score with the same code later (e.g. for notifications).
- **One threshold for "rain".** Raining now, rain soon and "still wet" all start at 0.1 mm. With separate thresholds, drizzle scored "Raining now" while it fell but a perfect 100 the moment the hour ended, and all-day drizzle scored "Wait" as if it would clear. Real London weather showed the second problem.
- **Rain is shifted back an hour on the server.** Open-Meteo's precipitation at 14:00 is the rain that fell from 13:00 to 14:00, while temperature and wind are readings at 14:00. `normalizeOpenMeteo` moves rain onto the hour it fell in, so every `WeatherHour` means "the hour starting at `time`" and the scorer never has to know. Without this, "Raining now" lagged by an hour.
- **The list doesn't move under your focus.** Rows are sorted best first, but while focus is inside the list they keep their order, so weather arriving can't make Tab skip spots. The status message also waits until all weather has loaded before saying how many spots are good, so a screen reader doesn't announce a partial count.
- **The scorer cleans its input.** It sorts the hours, drops duplicates, and treats non-finite values as missing, so a gap in the data can't turn rain 3 h away into "rain soon". It also never claims "Dry for 24h+" unless the data actually covers 24 h.
- **Weather cells of 0.1° (about 11 km).** This is close to the forecast model's own resolution, so nearby spots share one request and one cache entry with no loss of accuracy.
- **Markers show a symbol as well as a colour** (✓ ~ ‖ ✕, ⌂ for indoor), so the score isn't conveyed by colour alone. They are HTML badges (`divIcon`), so there are no image files to bundle.
- **One detail view instead of popups.** Clicking a marker or a list row opens the same panel, which has more room, works with a keyboard and screen reader, and is one thing to keep in sync. Focus moves to the spot's name, and Back (or Escape) returns it to the row you came from.
- **Times are local to the spot.** The server asks Open-Meteo for `timezone=auto`, which keeps unix timestamps and adds the cell's UTC offset. Day rows and hours use that offset, so a London user looking at Lisbon sees Lisbon's days. The trade-off is that a DST change inside the week shifts labels by an hour.
- **Facts are shown as tagged.** Opening hours appear as OSM has them, because parsing the `opening_hours` syntax properly needs a library, and untagged facts are left out rather than guessed. Distance uses the haversine formula and only appears after "Use my location", since location is never requested automatically.
