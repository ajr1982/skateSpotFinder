# Skate Spot Finder

A map of skate parks and street spots near you, each with a live "should I skate?" score based on current and recent weather. Installable as a PWA. Built with free, keyless APIs (OpenStreetMap Overpass, Open-Meteo).

**Live demo:** [skatespotfinder.pages.dev](https://skatespotfinder.pages.dev) (free plans: the first load after a quiet spell can take up to a minute while the API wakes)

Search for a town or use your location to see skate spots from OpenStreetMap. Each spot gets a **Go / Maybe / Wait / No** score with a short reason (e.g. "Dry for 5h, light wind"), on the map and in a keyboard-friendly list sorted best first. Choose a spot for its details (surface, lighting, opening hours, distance, OSM link) and a 7-day hourly "best time" strip with the next good window. Save spots with a private note, or add your own spot that isn't on OSM. Saved spots work without an account (stored on the device), and signing in keeps them across devices. It installs as an app, and works offline with the spots, forecasts and map you last viewed.

<p>
  <img src="docs/screenshots/mobile-list.png" alt="Phone: map of London with coloured score markers, and a list of spots sorted best first" width="200" />
  <img src="docs/screenshots/mobile-details.png" alt="Phone: a spot's details with its score and the 7-day best-time strip" width="200" />
  <img src="docs/screenshots/mobile-offline.png" alt="Phone: offline, showing stored spots with a Last updated note and an Offline badge" width="200" />
</p>
<img src="docs/screenshots/desktop-details.png" alt="Desktop: the map beside a spot's details and best-time strip" width="820" />

_Screenshots use sample spots and weather (`npm run screenshots`), so they're repeatable._

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React app<br/>(scores spots itself)"]
    SW["Service worker<br/>(app shell, map tiles)"]
    QC[("Query cache<br/>localStorage")]
    IDB[("Saved spots<br/>IndexedDB")]
  end
  subgraph CF["Cloudflare Pages"]
    Static["Static app"]
    Fn["Function: /api/* proxy"]
    Relay["Function: /relay<br/>(outbound)"]
  end
  subgraph Render["Render (free)"]
    API["Fastify API"]
    Cache[("SQLite cache<br/>(disposable)")]
  end
  Turso[("Turso<br/>accounts, sessions,<br/>saved spots")]
  OSM["Overpass (OSM)"]
  Meteo["Open-Meteo<br/>forecast, geocoding"]
  Tiles["OSM tiles"]

  UI --> Static
  UI -- "/api (same origin)" --> Fn
  Fn -- "secret header + client IP" --> API
  API --> Cache
  API --> Turso
  API -- "secret header" --> Relay
  Relay --> OSM
  Relay --> Meteo
  UI -.-> SW
  SW --> Tiles
  UI --- QC
  UI --- IDB
```

- **The browser never calls the upstream APIs.** Everything goes through our server, which caches and sends a descriptive User-Agent.
- **Scoring runs in the browser** from the hourly forecast, using pure code in `shared/` that the server's tests use too. So scores update every minute, and offline.
- **One origin.** Cloudflare serves the app and forwards `/api` to the API, so the session cookie is first-party.
- **Where data lives:**
  - Accounts are in Turso.
  - The upstream cache is a local SQLite file on the API host. Losing it only means fetching again.

## Run it locally

Requires Node 24+ (for the built-in argon2 password hashing).

```sh
npm install
npm run dev        # API on http://localhost:3000, app on http://localhost:5173
```

Optional server environment variables:

| Variable             | Default                                   | Purpose                                                                            |
| -------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `PORT`, `HOST`       | `3000`, `127.0.0.1`                       | Where the API listens                                                              |
| `DB_PATH`            | `server/data/skate.db`                    | SQLite file for the upstream cache                                                 |
| `TURSO_DATABASE_URL` | `server/data/accounts.db` (a local file)  | Accounts, sessions and saved spots (libSQL/Turso)                                  |
| `TURSO_AUTH_TOKEN`   |                                           | Turso token (production only)                                                      |
| `PROXY_SECRET`       |                                           | Required in production: only requests carrying it are served (see Deploying)       |
| `NODE_ENV`           |                                           | `production` marks the session cookie `Secure` (HTTPS) and requires `PROXY_SECRET` |
| `OVERPASS_URL`       | `https://overpass-api.de/api/interpreter` | Overpass instance, or a comma-separated list tried in order (see Deploying)        |
| `UPSTREAM_RELAY_URL` |                                           | Send upstream requests through the site's `/relay` Function (see Deploying)        |

## Tests and checks

```sh
npm test                                  # unit and integration tests, all packages
npx vitest run --project server           # one package
npm run e2e                               # Playwright: smoke tests on the dev server, offline tests on a production build (first run: npx playwright install chromium)
npm run lint && npm run typecheck && npm run format:check
npm run screenshots                       # re-make the README images (production build, sample data)
```

CI runs all of these on every push to `master` and on pull requests (GitHub Actions).

## Project layout

- `client/`: Vite + React + TypeScript, TanStack Query, Leaflet via react-leaflet
- `server/`: Fastify + TypeScript, SQLite via better-sqlite3
- `shared/`: API types, small pure helpers used by both, and the scoring function
- `e2e/`: Playwright tests (smoke, keyboard-only, offline) and the screenshot script
- `functions/` and `deploy/`: the Cloudflare Pages Function that forwards `/api` to the server
- `render.yaml`: the Render blueprint for the API
- `docs/screenshots/`: README images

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

## Install and offline

- **Installing:** the app has a web app manifest and a service worker, so browsers offer to install it ("Add to Home Screen" or the install icon).
- **What the service worker caches:** the built app shell, and map tiles you've already viewed (up to 500, for 7 days).
- **Data offline:** spots, forecasts and your account's saved spots come from the TanStack Query cache, which is saved to localStorage and restored on load. Device saved spots are in IndexedDB.
- **Scores offline:** scores still update offline, because scoring runs in the browser from the saved hourly forecast.
- **Labels:** offline, the toolbar shows "Offline", the spots line says when the data was last updated, and details say "Forecast last updated …".
- **Features that need a connection:** search and sign-in say so.
- **Updates:** a new version shows "A new version is available" with a Reload button, so a page never reloads by itself.
- **The service worker is off in `npm run dev`.** Use `npm run build && npm run preview -w client` to try offline mode.
- **Icons:** they come from `client/icon.svg`. After editing it, run `node scripts/generate-icons.mjs`, which renders the PNGs with Playwright's Chromium.

## Saved spots and accounts

- **Signed out**, saved spots live in the browser's IndexedDB (`client/src/saved/localStore.ts`), so the app is useful without signing up.
- **Signed in**, they live in SQLite behind `GET/POST/PATCH/DELETE /api/saved`.
- **One interface:** both stores implement the same `SavedStore` interface, and `useSavedSpots` picks one from the account state, so the UI doesn't know which it has.
- **Signing in or registering** moves the device's spots into the account. Each spot is deleted from the device only after the server has it, so a failure part-way loses nothing.
- **Auth endpoints:** `POST /api/auth/register`, `/login` and `/logout`, plus `GET /api/auth/me`.
- **Passwords** are hashed with argon2id. The session is an httpOnly cookie holding a random token, and the database stores only the token's SHA-256.

## Lighthouse

Measured with Lighthouse 12 against the live site (median of three runs each; the range is in brackets):

| Preset  | Performance | Accessibility | Best practices | SEO |
| ------- | ----------- | ------------- | -------------- | --- |
| Mobile  | 85 (82–86)  | 100           | 96             | 100 |
| Desktop | 91 (90–98)  | 100           | 100            | 100 |

Against the local production build (`vite preview`) mobile performance was 89 and desktop 99.

- **Mobile performance is under the SPEC's 90 target.** Lighthouse's mobile preset simulates a slow 4G phone. On mobile, first paint is 2.1 s and the largest paint (the first map tiles) is about 3.7 s. Desktop varies run to run with network timing.
- **The remaining mobile cost is the framework.** React DOM, Leaflet and TanStack Query make up most of the 140 KB (gzipped) bundle, and the first map tiles (the largest paint) can only load once it has run. The app's own views are under 10% of it, so lazy-loading them wasn't worth the focus-handling complexity. A `preconnect` to the tile server starts that connection early.
- **Best practices can lose points to upstream outages.** A spots request that fails upstream (a 502) is logged by the browser as a console error, which Lighthouse counts. That happened before the relay; with it, desktop scores 100.
- **One best-practices audit is accepted.** "Serves images with appropriate resolution" flags the map tiles on high-density screens. OSM has no high-resolution tiles, and Leaflet's `detectRetina` would load four times as many, which is against the spirit of OSM's tile usage policy.

## Deploying

Everything is on free plans. As far as I know none of them needs a card, but check when signing up. You need three accounts: [Turso](https://turso.tech), [Render](https://render.com) and [Cloudflare](https://dash.cloudflare.com).

1. **Generate the proxy secret.** Run `openssl rand -base64 32 | pbcopy` in your own terminal (the API needs at least 32 characters), and paste it in steps 3 and 4.
2. **Turso (accounts database):**
   - Create a database (a region near your Render region).
   - Copy its URL (`libsql://…`) and create an auth token.
   - The tables are created on the API's first start.
3. **Render (API):**
   - Choose New → Blueprint, then pick this repo. It reads `render.yaml`.
   - When asked, enter `PROXY_SECRET`, `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.
   - Check `https://<service>.onrender.com/api/health` returns `{"status":"ok"}`.
   - Other paths should return 403 (only the proxy may call them).
   - Once the site is up (step 4), set `UPSTREAM_RELAY_URL` = `https://<site>.pages.dev/relay` and restart. The API then reaches Overpass and Open-Meteo through Cloudflare (see the decisions below).
   - `render.yaml` also sets `OVERPASS_URL` to a list of public Overpass instances, so one being down doesn't stop the map. The main one (`overpass-api.de`) is last because it refused Render's own addresses; it may answer through the relay. A value set by hand in Render's dashboard wins over `render.yaml`, so keep the two the same. Any new instance must also be added to the relay's allowlist in `deploy/relay.ts` (a test checks this).
4. **Cloudflare Pages (site):** choose Workers & Pages → Create → Pages → Connect to Git, then pick this repo.
   - **Build settings:** framework preset None, build command `npm run build`, output directory `client/dist`, root directory empty.
   - **Environment variables:**
     - `NODE_VERSION` = `24`
     - `API_ORIGIN` = `https://<service>.onrender.com`
     - `PROXY_SECRET`, as a secret
   - `functions/api/[[path]].ts` is deployed automatically and forwards `/api/*` to Render.
   - Set the two variables for **Production** only. Preview deployments (other branches) then answer `/api` with "not configured" rather than reaching the live API.
5. **Pushes to `master` redeploy both.** Render waits for CI to pass first (`autoDeployTrigger: checksPass`).

**Free-plan behaviour:**

- **Cold starts:** Render's free service sleeps after 15 minutes without traffic and takes up to a minute to wake. The page itself loads straight away from Cloudflare (or the service worker), and after 8 seconds the status line says the server is waking up.
- **The cache disk is wiped:** Render's free disk is wiped on every restart, which only empties the upstream cache.
- **The daily cap:** Cloudflare counts each `/api` and `/relay` request against Workers' free 100,000 requests a day (so does a refused one: a flood of junk requests could use it up). Past that, the Function is skipped (fail open), `/api` stops working, and `/api` gets the site's `index.html` instead. The app reports that as "The server is unavailable right now" rather than a parse error, until the limit resets at midnight UTC.

## Decisions and trade-offs

- **npm workspaces monorepo.** Using one repo and one lockfile means shared types can't drift between client and server. I picked npm over pnpm because it ships with Node, so there's nothing extra to install.
- **The shared package is consumed as TypeScript source.** Vite (client) and tsx (server) compile it on the fly, so there's no build step to forget during development. A production build is set up at deployment time.
- **Every upstream call goes through our server.** The browser only talks to `/api` (proxied by Vite in dev). That lets the server cache aggressively, send a descriptive User-Agent, and protect Overpass, a shared volunteer-run service, from one request per visitor. It also avoids CORS setup. Map tiles are the exception: they load straight from OpenStreetMap, as their usage policy expects.
- **Cache keyed by a snapped bbox.** Rounding the view outward to a 0.1° grid means small pans and zooms reuse the same entry. The trade-off is that panning into the next grid cell refetches a whole area. A per-tile cache would hit more often but needs several Overpass queries per view.
- **A view is answered from any cached area that contains it.** Snapped boxes don't nest: zooming into a view that straddles a grid line snaps to a smaller box with a different key. The live site showed this on opening a spot, which zooms in and triggered a new (failing) Overpass query for data the server already had. So before going upstream, the server looks for a cached area containing the snapped box and filters it down; an expired one is still used, marked stale, if Overpass then fails. It scans the spots keys (a primary-key range, reading only the key and timestamps) and loads one payload, which is fine at this scale; a busy service would index the box columns instead. A zoomed-in request that arrives while the wider area is still being fetched starts its own query.
- **The cache serves stale data rather than an error.** Spots rarely change, so yesterday's list is far more useful than an error screen. The response's `stale` flag lets the UI be honest about it.
- **Concurrent requests for the same area share one upstream call.** A burst of map moves can't send duplicate queries to Overpass.
- **Being a polite Overpass client.** At most two Overpass queries run at once (a small promise queue), because Overpass allows about two per IP address. After a failure, that area isn't retried for 60 s: requests get the stale copy (or the error) straight away instead of each waiting out a 45 s timeout. A busy Overpass can also answer HTTP 200 with an empty list and a "runtime error" remark. That counts as a failure, because caching it would show "no spots" for a day.
- **Area cap.** Views wider than 0.5° are rejected (400) and the client shows "Zoom in" instead of asking. The limit lives in `shared`, so client and server agree.
- **Upstream requests leave through Cloudflare, not Render.** Free Render services share outgoing addresses with every other free app on them. In practice Open-Meteo answered those addresses with 429 (its free quota is counted per address, and other apps had used it up) and the main Overpass instance refused connections from them. A second Pages Function, `/relay` (`deploy/relay.ts`), makes those requests from Cloudflare's much larger network instead. The API keeps all the logic (cache, retries, normalising) and only swaps its `fetch` for one that goes through the relay (`server/src/upstream/relay.ts`). The relay is not an open proxy: it needs the same shared secret as the API, only forwards to an exact list of upstream URLs, only relays GET and POST, drops all other headers, and doesn't follow redirects. Its own refusals carry an `x-relay-error` header, so the API's logs say "relay refused …" rather than blaming the upstream. Each relayed call counts against Cloudflare's 100,000 free requests a day, which the server cache keeps small. Moving to another free host wouldn't avoid the shared-address problem, and the ones that don't sleep need a card.
- **One retry after a pause.** If every Overpass instance fails quickly, the server waits 5 s and goes through the list once more, because overloaded instances often recover within seconds. It doesn't retry after a timeout, which has already cost 45 s, and the pause doesn't hold one of the two Overpass slots. The pause is injected like the clock (`sleep` in `buildApp`), so tests don't wait.
- **A list of Overpass instances, tried in order.** Public Overpass instances are volunteer-run, and on deploy day every one tried was down, overloaded or refusing Render: the main instance refused the connection, two others sent an HTML error page with status 200, and another timed out. So `OVERPASS_URL` takes a list, and anything other than valid JSON without an error remark moves on to the next instance. The cost is a slower worst case: if every instance times out, a request can wait 45 s per instance before the cached or error answer.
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
- **Server sessions, not JWTs.** A session is a row in SQLite, so signing out really ends it (delete the row) and there's no signing key to manage or rotate. The cookie holds 256 random bits. Only their SHA-256 is stored, so a leaked database can't be used to sign in. Sessions last 30 days.
- **argon2id from Node itself.** Node 24's `crypto.argon2` avoids a native dependency. The settings are OWASP's minimum (19 MiB, 2 passes), stored in a standard PHC string with each hash so they can be raised later. Node still marks the API experimental, so it's used in one small file (`server/src/auth/password.ts`).
- **No hints about which usernames exist.** A wrong password and an unknown user get the same message, and an unknown user is still checked against a dummy hash so the response takes as long.
- **Limits on guessing and abuse.** Every argon2 hash costs 19 MiB of memory and real CPU, so the limits are counted before hashing:
  - **Per username:** at most 10 failed sign-ins in 15 minutes. The trade-off is that anyone can lock a known username out for 15 minutes; for a hobby app that's better than unlimited guessing.
  - **Per client IP:** at most 30 sign-in and sign-up attempts in 15 minutes.
  - **Implausible input:** a username or password that no account could have is refused before it's hashed or remembered.
  - **Storage:** the counters live in memory, with a cap on how many they keep. Each account can save up to 1,000 spots.
  - **Behind the proxy:** the client IP comes from the `X-Client-IP` header the Cloudflare Function sets from `CF-Connecting-IP`. It's only trusted because the API refuses any request without the proxy secret, so nobody can send it directly.
- **CSRF: SameSite cookies plus Fetch Metadata.** `SameSite=Lax` stops browsers sending the cookie on other sites' POSTs. Behind that, any write whose `Sec-Fetch-Site` header isn't `same-origin` is refused. I first compared `Origin` with `Host`, but the Vite proxy rewrites `Host`, and production proxies may too. `Sec-Fetch-Site` is set by the browser and doesn't depend on proxies. One consequence for deployment: the API must be served from the same site as the app (e.g. a `/api` proxy or rewrite on the static host), not from a separate domain.
- **Saved spots keep a copy of their tags and type.** The SPEC's `saved_spots` table has no tags, but scoring needs surface, indoor and covered. With a copy, a saved spot on the other side of the country (or one not in OSM at all) scores correctly without loading that area's OSM data.
- **Local first.** Saved spots work in IndexedDB before any account exists. The IndexedDB code is a small promise wrapper around the raw API rather than a library, and it runs the same validation as the server, so anything saved locally can be imported later. Saving an OSM spot twice returns the existing entry, on the device and on the server, which makes the sign-in import safe to retry.
- **Custom spots are placed with a crosshair, not a dragged pin.** The pin is always the map centre. You move the map by dragging, clicking, arrow keys or place search, so adding a spot works by keyboard too.
- **Busy buttons use `aria-disabled`.** Disabling the focused button while a save runs makes the browser drop keyboard focus, so the button stays enabled, ignores repeat presses, and looks disabled.
- **Removing asks first when something would be lost.** Deleting a custom spot, or removing a saved spot that has a note, shows "Yes, delete" / "Keep it", with focus on "Keep it", so a double press can't delete anything.
- **The service worker handles the shell and tiles; the query cache holds data.** The service worker never caches `/api`. Spots and weather are saved by persisting TanStack Query's cache, so offline the app runs the same code paths with the same data, and there's one place data lives. Caching `/api` in the worker would have keyed spots by exact map view, so a reload at a slightly different view would find nothing.
- **Offline spots come from every saved area.** When the current view has no data and you're offline, the list uses all cached spots responses filtered to the view. The map also reopens at your last view (kept in localStorage). The "last updated" time is the oldest of the responses shown, to be on the safe side.
- **Keeping the cache small.** localStorage holds about 5 MB, so only the 20 newest spots areas and 40 weather cells are kept, and anything fetched over 7 days ago is dropped. Tiles are kept for 7 days too, so they don't go too long without a refresh. Searches, errors and half-loaded queries are never saved. A version string discards the saved cache when its format changes.
- **The account's saved spots are kept offline too.** That includes private notes, so saved spots work offline when signed in. On sign-out or when the session ends, they're removed from the cache and the stored copy is deleted straight away (not at the next throttled write). If a write fails (storage full), the old copy is deleted too, since no stored cache is better than a stale one. Mutations are never stored, so a sign-in waiting for a connection can't put a password on disk.
- **The stored account is checked again on load.** After a restore the app asks the server who's signed in, since another tab may have signed in or out. Offline that request waits and the stored account is used. If a signed-in user opened the app offline before the account was known, spots they saved went to the device; once the account is known, they're moved into it, as at sign-in.
- **Weak signal counts as offline.** When the phone says it's online but requests fail, the list falls back to stored areas and says "Can't reach the server." rather than only showing an error.
- **The last map view is stored on the device.** After "Use my location" that's roughly where you are. It isn't sent anywhere, and isn't cleared on sign-out.
- **Tiles are requested with CORS.** Without `crossOrigin`, tile responses are "opaque", and Chrome counts every cached opaque response as about 7 MB of quota. With it, the 500 cached tiles take their real size. Only tiles you've viewed are cached, which OSM's tile policy allows; nothing is downloaded in advance.
- **Telling queries the truth about being offline.** TanStack Query assumes it starts online and pauses queries offline instead of failing them. So the app seeds its online state from `navigator.onLine`, treats paused weather as "not saved" rather than "loading", and lets device saved-spot changes run offline (IndexedDB needs no network).
- **Tiles from the very first visit aren't cached.** They load before the service worker is running; it caches every tile from the next load or map move onwards.
- **Updates are offered, not forced.** The new service worker waits until you press Reload. It only takes control straight away on the very first install (`clientsClaim`), so tiles from the first visit are cached.
- **Cloudflare Pages in front, Render behind, one origin.** The site is static, so Cloudflare serves it from the edge, always awake. A small Pages Function forwards `/api` to the API on Render.
  - **Why one origin:** the session cookie is first-party, `SameSite=Lax` works, and the `Sec-Fetch-Site` check sees `same-origin`.
  - **Why not two sites:** the API on its own domain would need CORS, and a third-party cookie, which browsers increasingly block.
  - **Tested like the rest:** the forwarding logic (`deploy/proxy.ts`) only uses `Request` and `fetch`, so it runs in Vitest.
- **A shared secret between the proxy and the API.**
  - **Without it:** anyone could call the Render URL directly, skipping our edge and faking their IP for the sign-in throttle.
  - **With it:** every request but the health check must carry it, compared in constant time. The API refuses to start in production without it.
- **Turso only for accounts.** Render's free disk is wiped on every restart and sleep, which would delete every account. Turso is hosted SQLite (libSQL), so the same SQL and schema work. The upstream cache stays in a local SQLite file, where losing it only means fetching again.
  - **What changed:** the account code became async.
  - **Where the cap is enforced:** the saved-spot cap is checked inside the `INSERT` itself, so two saves at once can't both slip under it, with no transaction needed.
  - **Locally and in tests:** the same client uses a file, or memory in tests.
- **Signed out is not an error.** `GET /api/auth/me` answers `{ "user": null }` rather than 401. The app asks on every load, and a 401 would put an error in every visitor's console (and cost a Lighthouse point).
- **Security headers** (`client/public/_headers`):
  - **CSP:** our own scripts only. Inline styles are allowed because Leaflet positions tiles with them, and images come from OSM tiles.
  - **Clickjacking:** framing is blocked.
  - **Caching:** hashed assets are cached forever, and `sw.js` never, so updates are found.
- **Slow first load explained.** A sleeping free server looks broken, so if loading takes more than 8 s the status line says the server is waking up.
