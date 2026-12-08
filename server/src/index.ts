import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { openDb } from './db.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/skate.db', import.meta.url));

const app = buildApp(
  {
    db: openDb(dbPath),
    fetch: globalThis.fetch,
    now: () => new Date(),
    secureCookies: process.env.NODE_ENV === 'production',
  },
  { logger: true },
);

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
