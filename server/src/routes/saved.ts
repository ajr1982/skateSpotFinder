import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  validateNewSavedSpot,
  validateSavedSpotPatch,
  type ApiError,
  type NewSavedSpot,
  type SavedSpot,
  type SavedSpotsResponse,
  type SpotKind,
  type SpotTags,
} from '@skate/shared';
import type { SessionStore, SessionUser } from '../auth/sessions.js';
import type { Db } from '../db.js';
import { currentUser } from './auth.js';

interface Row {
  id: number;
  osm_id: string | null;
  name: string;
  kind: SpotKind;
  lat: number;
  lon: number;
  tags_json: string;
  note: string;
  created_at: number;
}

type IdParams = { Params: { id: string } };

// Far more than anyone needs, but stops one account filling the database (free hosts have
// little disk). Shared with the client in the error message only.
export const MAX_SAVED_PER_USER = 1000;

export function registerSavedRoutes(
  app: FastifyInstance,
  deps: { db: Db; sessions: SessionStore; now: () => Date },
): void {
  const { db, sessions, now } = deps;
  const COLUMNS = 'id, osm_id, name, kind, lat, lon, tags_json, note, created_at';
  const list = db.prepare<[number], Row>(
    `SELECT ${COLUMNS} FROM saved_spots WHERE user_id = ? ORDER BY created_at, id`,
  );
  const byId = db.prepare<[number, number], Row>(
    `SELECT ${COLUMNS} FROM saved_spots WHERE id = ? AND user_id = ?`,
  );
  const byOsmId = db.prepare<[string, number], Row>(
    `SELECT ${COLUMNS} FROM saved_spots WHERE osm_id = ? AND user_id = ?`,
  );
  const insert = db.prepare(`
    INSERT INTO saved_spots (user_id, osm_id, name, kind, lat, lon, tags_json, note, created_at)
    VALUES (@userId, @osmId, @name, @kind, @lat, @lon, @tagsJson, @note, @createdAt)
  `);
  const update = db.prepare<[string | null, string | null, number, number]>(`
    UPDATE saved_spots SET name = COALESCE(?, name), note = COALESCE(?, note)
    WHERE id = ? AND user_id = ?
  `);
  const count = db.prepare<[number], { n: number }>(
    'SELECT COUNT(*) AS n FROM saved_spots WHERE user_id = ?',
  );
  const remove = db.prepare<[number, number]>(
    'DELETE FROM saved_spots WHERE id = ? AND user_id = ?',
  );

  /** Every saved-spot route needs a signed-in user; stops the request with 401 otherwise. */
  function requireUser(request: FastifyRequest, reply: FastifyReply): SessionUser | null {
    const user = currentUser(request, sessions);
    if (!user) void reply.code(401).send({ error: 'Sign in to use saved spots.' });
    return user;
  }

  app.get<{ Reply: SavedSpotsResponse | ApiError }>('/api/saved', async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return reply;
    return { spots: list.all(user.id).map(toSavedSpot) };
  });

  app.post<{ Reply: SavedSpot | ApiError }>('/api/saved', async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return reply;
    const result = validateNewSavedSpot(request.body);
    if (!result.ok) return reply.code(400).send({ error: result.error });

    // Saving an OSM spot that's already saved returns the existing one, so importing a
    // device's spots on sign-in can be retried safely.
    const existing = result.value.osmId ? byOsmId.get(result.value.osmId, user.id) : undefined;
    if (existing) return reply.code(200).send(toSavedSpot(existing));
    if ((count.get(user.id)?.n ?? 0) >= MAX_SAVED_PER_USER) {
      return reply
        .code(409)
        .send({ error: `You can save up to ${MAX_SAVED_PER_USER} spots. Remove some first.` });
    }

    const id = Number(insert.run(toParams(user.id, result.value, now())).lastInsertRowid);
    const row = byId.get(id, user.id);
    if (!row) throw new Error('Saved spot vanished after insert');
    return reply.code(201).send(toSavedSpot(row));
  });

  app.patch<IdParams & { Reply: SavedSpot | ApiError }>(
    '/api/saved/:id',
    async (request, reply) => {
      const user = requireUser(request, reply);
      if (!user) return reply;
      const id = parseId(request.params.id);
      const result = validateSavedSpotPatch(request.body);
      if (!result.ok) return reply.code(400).send({ error: result.error });

      if (id !== null)
        update.run(result.value.name ?? null, result.value.note ?? null, id, user.id);
      // Someone else's spot is "not found" too, so ids don't reveal what exists.
      const row = id === null ? undefined : byId.get(id, user.id);
      if (!row) return reply.code(404).send({ error: 'Saved spot not found.' });
      return toSavedSpot(row);
    },
  );

  app.delete<IdParams>('/api/saved/:id', async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return reply;
    const id = parseId(request.params.id);
    if (id === null || remove.run(id, user.id).changes === 0) {
      return reply.code(404).send({ error: 'Saved spot not found.' });
    }
    return reply.code(204).send();
  });
}

function toParams(userId: number, spot: NewSavedSpot, createdAt: Date) {
  return {
    userId,
    osmId: spot.osmId,
    name: spot.name,
    kind: spot.kind,
    lat: spot.lat,
    lon: spot.lon,
    tagsJson: JSON.stringify(spot.tags),
    note: spot.note,
    createdAt: createdAt.getTime(),
  };
}

function toSavedSpot(row: Row): SavedSpot {
  return {
    id: String(row.id),
    osmId: row.osm_id,
    name: row.name,
    kind: row.kind,
    lat: row.lat,
    lon: row.lon,
    tags: JSON.parse(row.tags_json) as SpotTags,
    note: row.note,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function parseId(raw: string): number | null {
  return /^\d{1,15}$/.test(raw) ? Number(raw) : null;
}
