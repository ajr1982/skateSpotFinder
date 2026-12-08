import {
  validateNewSavedSpot,
  validateSavedSpotPatch,
  type NewSavedSpot,
  type SavedSpot,
  type SavedSpotPatch,
} from '@skate/shared';
import type { SavedStore } from './store';

const DB_NAME = 'skate-spot-finder';
const DB_VERSION = 1;
const STORE = 'saved';
const OSM_INDEX = 'osmId';

/**
 * Saved spots on this device, in IndexedDB, so the app is useful without an account. A tiny
 * promise wrapper around the raw API instead of a library: four operations don't need one.
 * It runs the same validation as the server, so a spot that saves here also imports later.
 */
export function createLocalStore(now: () => Date = () => new Date()): SavedStore {
  let db: Promise<IDBDatabase> | undefined;
  const open = () =>
    (db ??= openDb().catch((error: unknown) => {
      db = undefined; // let the next call try again rather than fail until a reload
      throw error;
    }));

  async function getAll(): Promise<SavedSpot[]> {
    const spots = await request<SavedSpot[]>(await open(), 'readonly', (s) => s.getAll());
    return spots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async function get(id: string): Promise<SavedSpot> {
    const spot = await request<SavedSpot | undefined>(await open(), 'readonly', (s) => s.get(id));
    if (!spot) throw new Error('Saved spot not found.');
    return spot;
  }

  return {
    list: getAll,

    async add(input: NewSavedSpot) {
      const result = validateNewSavedSpot(input);
      if (!result.ok) throw new Error(result.error);
      const existing = result.value.osmId
        ? (await getAll()).find((spot) => spot.osmId === result.value.osmId)
        : undefined;
      if (existing) return existing;

      const spot: SavedSpot = {
        ...result.value,
        id: crypto.randomUUID(),
        createdAt: now().toISOString(),
      };
      try {
        await request(await open(), 'readwrite', (s) => s.add(spot));
      } catch (error) {
        // Two quick saves of the same OSM spot: the unique index stops the second one.
        const winner = result.value.osmId
          ? (await getAll()).find((saved) => saved.osmId === result.value.osmId)
          : undefined;
        if (winner) return winner;
        throw error;
      }
      return spot;
    },

    async update(id: string, patch: SavedSpotPatch) {
      const result = validateSavedSpotPatch(patch);
      if (!result.ok) throw new Error(result.error);
      const updated = { ...(await get(id)), ...result.value };
      await request(await open(), 'readwrite', (s) => s.put(updated));
      return updated;
    },

    async remove(id: string) {
      await request(await open(), 'readwrite', (s) => s.delete(id));
    },
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, DB_VERSION);
    // Runs on first use (and on future version bumps): create the store, keyed by spot id.
    opening.onupgradeneeded = () => {
      const store = opening.result.createObjectStore(STORE, { keyPath: 'id' });
      // Unique, so one OSM spot can't be saved twice. Custom spots have a null osmId, which
      // isn't a valid key, so IndexedDB leaves them out of the index.
      store.createIndex(OSM_INDEX, 'osmId', { unique: true });
    };
    opening.onblocked = () => reject(new Error('Close other tabs of this app and try again.'));
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error('Could not open IndexedDB'));
  });
}

/** Runs one request in its own transaction and resolves once the transaction has committed. */
function request<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const req = run(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(req.result as T);
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB request failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB request aborted'));
  });
}
