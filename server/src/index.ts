import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { openAccountsDb } from './accountsDb.js';
import { openDb } from './db.js';
import { parseRelayUrl, relayFetch } from './upstream/relay.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/skate.db', import.meta.url));
// A Turso URL in production; locally a file next to the cache (openDb creates the folder).
const accountsUrl =
  process.env.TURSO_DATABASE_URL ?? new URL('../data/accounts.db', import.meta.url).href;
const production = process.env.NODE_ENV === 'production';
const proxySecret = process.env.PROXY_SECRET || undefined;
// Fail loudly at start rather than misbehave quietly later.
if (production && (!proxySecret || proxySecret.length < 32)) {
  // Without it, anyone could call the API directly and fake their IP.
  throw new Error('PROXY_SECRET must be set in production (at least 32 characters).');
}
// In production, upstream requests leave through the Cloudflare relay (deploy/relay.ts) because
// the free host's shared addresses are rate-limited or refused by Open-Meteo and Overpass.
const relayUrl = process.env.UPSTREAM_RELAY_URL
  ? parseRelayUrl(process.env.UPSTREAM_RELAY_URL, production)
  : undefined;
if (relayUrl && !proxySecret) {
  throw new Error('UPSTREAM_RELAY_URL needs PROXY_SECRET, which the relay checks.');
}
if (production && !process.env.TURSO_DATABASE_URL) {
  // Without it, accounts would go to the local disk, which the free host wipes on restart.
  throw new Error('TURSO_DATABASE_URL must be set in production.');
}

const app = buildApp(
  {
    db: openDb(dbPath),
    accounts: openAccountsDb(accountsUrl, process.env.TURSO_AUTH_TOKEN),
    // `&& proxySecret` repeats the check above so TypeScript knows it's a string.
    fetch: relayUrl && proxySecret ? relayFetch(relayUrl, proxySecret) : globalThis.fetch,
    now: () => new Date(),
    secureCookies: production,
    proxySecret,
  },
  { logger: true },
);

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
