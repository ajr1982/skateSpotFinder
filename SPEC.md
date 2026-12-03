# Skate Spot Finder: SPEC

A map of skate parks and street spots near you, each with a live "should I skate?" score based on current and recent weather. Installable as a PWA.

## Goals

- Answer one question fast: _where can I skate right now, and when is the next good window?_
- Portfolio piece: clean full-stack architecture, real APIs, tests, CI, live deployment.
- Cost: £0. No paid services, no API keys needed for v1.

## Non-goals (v1)

- Social feeds, comments, ratings, or user-uploaded video.
- Native mobile apps.
- Editing OpenStreetMap data from within the app.

## Stack

- **Frontend:** Vite, React, TypeScript, React Router, TanStack Query, Leaflet via react-leaflet.
- **Backend:** Node, TypeScript, Fastify (or Express), SQLite via better-sqlite3.
- **Testing:** Vitest for unit/integration, one Playwright e2e smoke test.
- **Tooling:** ESLint, Prettier, GitHub Actions (lint, typecheck, test on every push).
- **Layout:** monorepo with `/client`, `/server`, `/shared` (shared types and the scoring function).

## External APIs (all free, no key)

| API                          | Used for                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------ |
| Overpass API (OpenStreetMap) | Skate spots: `leisure=skatepark` and `sport=skateboard` within the map bounds  |
| Open-Meteo Forecast          | Hourly temperature, precipitation, wind, humidity; `past_days` for recent rain |
| Open-Meteo Geocoding         | Search for a town or city to centre the map                                    |

Etiquette: the backend sends a descriptive `User-Agent`, caches aggressively, and never lets the browser hit Overpass directly. Cache Overpass results by rounded bounding box for 24h and weather by rounded lat/lon for 30 min.

## Core features

### 1. Map and spots

- Map centred on the user's location (with permission) or a searched place.
- Markers for spots in view, loaded via the backend `/api/spots?bbox=...`.
- Marker colour reflects the skateability score (see below). Indoor spots get a distinct icon and ignore weather.
- Spot detail panel: name, type (park/street), surface if tagged, lit or not, opening hours if tagged, link to the OSM entry, distance from the user.

### 2. Skateability score

A pure function in `/shared`, so it is unit-testable and used by both client and server.

Inputs per spot: hourly weather for the past 24h and next 48h, plus tags (`indoor`, `surface`, `covered`).

Output: score 0-100, a label (**Go**, **Maybe**, **Wait**, **No**) and a short reason, e.g. "Dry for 5h, light wind".

Rules, to be tuned:

- Rain now or in the next 2h: strong penalty.
- Recent rain: penalty that decays with a "drying time". Concrete dries faster than asphalt, which dries faster than wood. Unknown surface uses a middle value.
- Wind above about 35 km/h: penalty. Temperature below 2°C or above 32°C: penalty.
- Indoor or covered spots: weather mostly ignored.

### 3. Best time this week

- For a selected spot, show a 7-day hourly strip coloured by score.
- Highlight the next window of 2+ consecutive "Go" hours.

### 4. Saved spots and notes

- Save a spot, add a private note (e.g. "good ledge, security after 6pm"), and add a custom spot not on OSM by dropping a pin.
- Saved spots appear in a list sorted by current score.

### 5. Accounts

- Simple username + password (argon2), httpOnly session cookie.
- Until then, saved spots live in IndexedDB so the app is useful without signing up.

### 6. PWA

- Installable, app shell cached for offline.
- Last-viewed spots and weather available offline with a "last updated" label.

## API (backend)

- `GET /api/spots?bbox=minLon,minLat,maxLon,maxLat`: cached Overpass results, normalised to our `Spot` type.
- `GET /api/weather?lat=&lon=`: cached Open-Meteo result, trimmed to the fields we use.
- `GET /api/score?spotId=`: score plus reason (optional; scoring may run client-side).
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`
- `GET/POST/PATCH/DELETE /api/saved`: user's saved spots and notes.

## Data model (SQLite)

- `users(id, username, password_hash, created_at)`
- `saved_spots(id, user_id, osm_id nullable, name, lat, lon, note, created_at)`
- `cache(key, payload_json, fetched_at, ttl_seconds)`: simple cache for upstream API responses.

## Quality bar

- TypeScript strict mode, no `any` without a comment.
- Unit tests for the scoring function covering each rule and edge case.
- Integration tests for the API routes with the upstream APIs mocked.
- Handles upstream failure gracefully: stale cache served with a notice, clear error state otherwise.
- Accessible: keyboard-navigable spot list, sufficient contrast, labels on map controls.
- Lighthouse 90+ on performance, accessibility and best practices.
- Mobile-first layout: map full-screen with a bottom sheet for details.

## Milestones

1. **Scaffold:** monorepo, TypeScript, lint, CI, hello-world API and client.
2. **Map and spots:** Leaflet map, geolocation, place search, `/api/spots` with caching.
3. **Weather and scoring:** `/api/weather`, scoring function with tests, coloured markers.
4. **Detail view:** spot panel and the 7-day "best time" strip.
5. **Saved spots:** IndexedDB first, then accounts and the server-side saved list.
6. **PWA and offline:** manifest, service worker, offline states.
7. **Polish and deploy:** accessibility pass, Lighthouse fixes, free hosting, README with screenshots and architecture diagram.

## Deployment

Free tiers only. Options to decide at milestone 7: Cloudflare Pages for the client plus a free Node host (e.g. Render) for the API. Note that free hosts may sleep when idle and may not keep SQLite files between deploys; if so, use a free hosted SQLite (e.g. Turso) or accept that saved data is local-first.

## README must include

- Live demo link and a short GIF or screenshots.
- One-paragraph pitch and the architecture diagram.
- Key decisions and trade-offs (why a backend proxy, why shared scoring code, how caching works).
- How to run it locally and how to run the tests.

## Working agreement with Claude Code

- Build one milestone at a time; each ends with passing tests and a commit.
- Ask me before adding any dependency or any paid service.
- Explain non-obvious decisions in short comments or the README so I can talk through them in an interview.
