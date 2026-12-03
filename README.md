# Skate Spot Finder

A map of skate parks and street spots near you, each with a live "should I skate?" score based on current and recent weather. Installable as a PWA. Built with free, keyless APIs (OpenStreetMap Overpass, Open-Meteo).

> Status: milestone 1 (scaffold) complete. A hello-world API and client are wired together. The map, scoring and saved spots come next (see `SPEC.md`).

## Run it locally

Requires Node 22+.

```sh
npm install
npm run dev        # API on http://localhost:3000, app on http://localhost:5173
```

## Tests and checks

```sh
npm test                                  # all packages
npx vitest run --project server           # one package
npm run lint && npm run typecheck && npm run format:check
```

CI runs the same checks on every push (GitHub Actions).

## Project layout

- `client/`: Vite + React + TypeScript, TanStack Query
- `server/`: Fastify + TypeScript
- `shared/`: types (and later the scoring function) used by both

## Decisions and trade-offs

- **npm workspaces monorepo.** Using one repo and one lockfile means shared types can't drift between client and server. I picked npm over pnpm because it ships with Node, so there's nothing extra to install.
- **The shared package is consumed as TypeScript source.** Vite (client) and tsx (server) compile it on the fly, so there's no build step to forget during development. A production build is set up at deployment time.
- **Vite dev proxy for `/api`.** The browser only ever talks to our own origin. All upstream API calls will go through the server, which caches them and identifies itself to the providers. This also avoids CORS setup.
- **`buildApp()` is separate from `listen()`.** Route tests use Fastify's `inject()` to send fake requests in-process: they're fast and don't need a real port.
