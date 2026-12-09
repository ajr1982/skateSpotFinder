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
import type { InArgs } from '@libsql/client';
import { isUniqueViolation, rowsOf, type AccountsDb } from '../accountsDb.js';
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
  deps: { accounts: AccountsDb; sessions: SessionStore; now: () => Date },
): void {
  const { accounts, sessions, now } = deps;
  const COLUMNS = 'id, osm_id, name, kind, lat, lon, tags_json, note, created_at';

  async function select(where: string, args: InArgs): Promise<Row[]> {
    return rowsOf<Row>(
      await accounts.execute({ sql: `SELECT ${COLUMNS} FROM saved_spots WHERE ${where}`, args }),
    );
  }
  const byId = async (id: number, userId: number) =>
    (await select('id = ? AND user_id = ?', [id, userId]))[0];
  const byOsmId = async (osmId: string, userId: number) =>
    (await select('osm_id = ? AND user_id = ?', [osmId, userId]))[0];

  /**
   * Inserts unless the user is at the cap, in one statement: no separate count-then-insert,
   * so two saves at once can't both slip under the cap, and no transaction is needed.
   * Returns the new id, or null at the cap.
   */
  async function insertUnderCap(userId: number, spot: NewSavedSpot): Promise<number | null> {
    const result = await accounts.execute({
      sql: `INSERT INTO saved_spots
              (user_id, osm_id, name, kind, lat, lon, tags_json, note, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE (SELECT COUNT(*) FROM saved_spots WHERE user_id = ?) < ?`,
      args: [
        userId,
        spot.osmId,
        spot.name,
        spot.kind,
        spot.lat,
        spot.lon,
        JSON.stringify(spot.tags),
        spot.note,
        now().getTime(),
        userId,
        MAX_SAVED_PER_USER,
      ],
    });
    // Check rowsAffected, not lastInsertRowid: a skipped insert can still report an old id.
    return result.rowsAffected === 0 ? null : Number(result.lastInsertRowid);
  }

  /** Every saved-spot route needs a signed-in user; stops the request with 401 otherwise. */
  async function requireUser(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<SessionUser | null> {
    const user = await currentUser(request, sessions);
    if (!user) void reply.code(401).send({ error: 'Sign in to use saved spots.' });
    return user;
  }

  app.get<{ Reply: SavedSpotsResponse | ApiError }>('/api/saved', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const rows = await select('user_id = ? ORDER BY created_at, id', [user.id]);
    return { spots: rows.map(toSavedSpot) };
  });

  app.post<{ Reply: SavedSpot | ApiError }>('/api/saved', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const result = validateNewSavedSpot(request.body);
    if (!result.ok) return reply.code(400).send({ error: result.error });
    const { osmId } = result.value;

    // Saving an OSM spot that's already saved returns the existing one, so importing a
    // device's spots on sign-in can be retried safely.
    const existing = osmId ? await byOsmId(osmId, user.id) : undefined;
    if (existing) return reply.code(200).send(toSavedSpot(existing));

    let id: number | null;
    try {
      id = await insertUnderCap(user.id, result.value);
    } catch (error) {
      // Two saves of the same OSM spot at once: the loser returns the winner's row.
      const winner = osmId && isUniqueViolation(error) ? await byOsmId(osmId, user.id) : undefined;
      if (winner) return reply.code(200).send(toSavedSpot(winner));
      throw error;
    }
    if (id === null) {
      return reply
        .code(409)
        .send({ error: `You can save up to ${MAX_SAVED_PER_USER} spots. Remove some first.` });
    }
    const row = await byId(id, user.id);
    if (!row) throw new Error('Saved spot vanished after insert');
    return reply.code(201).send(toSavedSpot(row));
  });

  app.patch<IdParams & { Reply: SavedSpot | ApiError }>(
    '/api/saved/:id',
    async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      const id = parseId(request.params.id);
      const result = validateSavedSpotPatch(request.body);
      if (!result.ok) return reply.code(400).send({ error: result.error });

      if (id !== null) {
        await accounts.execute({
          sql: `UPDATE saved_spots SET name = COALESCE(?, name), note = COALESCE(?, note)
                WHERE id = ? AND user_id = ?`,
          args: [result.value.name ?? null, result.value.note ?? null, id, user.id],
        });
      }
      // Someone else's spot is "not found" too, so ids don't reveal what exists.
      const row = id === null ? undefined : await byId(id, user.id);
      if (!row) return reply.code(404).send({ error: 'Saved spot not found.' });
      return toSavedSpot(row);
    },
  );

  app.delete<IdParams>('/api/saved/:id', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const id = parseId(request.params.id);
    const removed =
      id === null
        ? 0
        : (
            await accounts.execute({
              sql: 'DELETE FROM saved_spots WHERE id = ? AND user_id = ?',
              args: [id, user.id],
            })
          ).rowsAffected;
    if (removed === 0) return reply.code(404).send({ error: 'Saved spot not found.' });
    return reply.code(204).send();
  });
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
