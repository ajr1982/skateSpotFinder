import type { NewSavedSpot, SavedSpot, SavedSpotPatch } from '@skate/shared';

/**
 * Where saved spots live: this device (IndexedDB) when signed out, the account (the API) when
 * signed in. The UI only talks to this interface, so it doesn't care which one it has.
 */
export interface SavedStore {
  list(): Promise<SavedSpot[]>;
  /** Saving an OSM spot that's already saved returns the existing entry. */
  add(spot: NewSavedSpot): Promise<SavedSpot>;
  update(id: string, patch: SavedSpotPatch): Promise<SavedSpot>;
  remove(id: string): Promise<void>;
}

export interface ImportResult {
  moved: number;
  failed: number;
  /** The device's spots couldn't be read at all (they stay there for next time). */
  deviceUnreadable?: boolean;
}

/**
 * Moves this device's saved spots into the account after signing in. Each spot is removed from
 * the device only once the account has it, so a failure part-way loses nothing: the rest stay
 * on the device and are tried again at the next sign-in. The server ignores OSM spots the
 * account already has, so retrying those is safe. Known gap: if the server saves a custom
 * spot but the device copy can't then be removed, the next sign-in imports it again (custom
 * spots have no id the server could dedupe on). An idempotency key would close it.
 */
export async function importLocalSpots(
  device: SavedStore,
  account: SavedStore,
): Promise<ImportResult> {
  const result: ImportResult = { moved: 0, failed: 0 };
  for (const spot of await device.list()) {
    try {
      await account.add(toNewSavedSpot(spot));
      await device.remove(spot.id);
      result.moved += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

export function toNewSavedSpot(spot: SavedSpot): NewSavedSpot {
  const { osmId, name, kind, lat, lon, tags, note } = spot;
  return { osmId, name, kind, lat, lon, tags, note };
}
