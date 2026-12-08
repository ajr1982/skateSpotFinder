import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NewSavedSpot, SavedSpot } from '@skate/shared';
import { createTestApp, signUp, type TestApp } from '../test-helpers.js';
import { MAX_SAVED_PER_USER } from './saved.js';

const stockwell: NewSavedSpot = {
  osmId: 'way/123',
  name: 'Stockwell Skatepark',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: { surface: 'concrete' },
  note: '',
};
const custom: NewSavedSpot = {
  osmId: null,
  name: 'Car park ledge',
  kind: 'street',
  lat: 51.5,
  lon: -0.1,
  tags: { covered: 'yes' },
  note: 'security after 6pm',
};

describe('saved spots routes', () => {
  let t: TestApp;
  let cookie: string;

  beforeEach(async () => {
    t = createTestApp();
    cookie = await signUp(t.app, 'alex');
  });

  afterEach(async () => {
    await t.app.close();
  });

  const request = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: unknown,
    as = cookie,
  ) =>
    t.app.inject({
      method,
      url,
      ...(payload === undefined ? {} : { payload: payload as object }),
      headers: as ? { cookie: as } : {},
    });
  const save = async (spot: NewSavedSpot, as = cookie) =>
    (await request('POST', '/api/saved', spot, as)).json<SavedSpot>();
  const list = async (as = cookie) =>
    (await request('GET', '/api/saved', undefined, as)).json<{ spots: SavedSpot[] }>().spots;

  it('saves, lists, updates and deletes spots', async () => {
    const created = await request('POST', '/api/saved', stockwell);
    expect(created.statusCode).toBe(201);
    const spot = created.json<SavedSpot>();
    expect(spot).toEqual({
      ...stockwell,
      id: expect.any(String),
      createdAt: '2026-06-01T12:00:00.000Z',
    });

    await save(custom);
    expect((await list()).map((s) => s.name)).toEqual(['Stockwell Skatepark', 'Car park ledge']);

    const patched = await request('PATCH', `/api/saved/${spot.id}`, { note: 'good ledge' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      id: spot.id,
      name: 'Stockwell Skatepark',
      note: 'good ledge',
    });

    expect((await request('DELETE', `/api/saved/${spot.id}`)).statusCode).toBe(204);
    expect((await list()).map((s) => s.name)).toEqual(['Car park ledge']);
  });

  it('returns the existing spot when an OSM spot is saved twice', async () => {
    const first = await save(stockwell);

    const again = await request('POST', '/api/saved', { ...stockwell, note: 'ignored' });

    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first);
    expect(await list()).toHaveLength(1);
  });

  it('keeps custom spots apart even at the same place', async () => {
    await save(custom);
    await save(custom);

    expect(await list()).toHaveLength(2);
  });

  it('needs a signed-in user', async () => {
    for (const [method, url] of [
      ['GET', '/api/saved'],
      ['POST', '/api/saved'],
      ['PATCH', '/api/saved/1'],
      ['DELETE', '/api/saved/1'],
    ] as const) {
      const response = await request(method, url, method === 'GET' ? undefined : {}, '');
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("treats another user's spots as not found", async () => {
    const mine = await save(stockwell);
    const sam = await signUp(t.app, 'sam');

    expect(await list(sam)).toEqual([]);
    expect((await request('PATCH', `/api/saved/${mine.id}`, { note: 'x' }, sam)).statusCode).toBe(
      404,
    );
    expect((await request('DELETE', `/api/saved/${mine.id}`, undefined, sam)).statusCode).toBe(404);
    expect((await list())[0]?.note).toBe('');
  });

  it.each(['abc', '0x1', '-1', '99999'])('gives 404 for the id %j', async (id) => {
    expect((await request('DELETE', `/api/saved/${id}`)).statusCode).toBe(404);
    expect((await request('PATCH', `/api/saved/${id}`, { note: 'x' })).statusCode).toBe(404);
  });

  it('rejects invalid spots and patches', async () => {
    const badSpot = await request('POST', '/api/saved', { ...stockwell, lat: 200 });
    expect(badSpot.statusCode).toBe(400);
    expect(badSpot.json()).toEqual({ error: 'lat (-90..90) and lon (-180..180) are required.' });

    const spot = await save(stockwell);
    expect((await request('PATCH', `/api/saved/${spot.id}`, {})).statusCode).toBe(400);
  });

  it('caps how many spots one account can save', async () => {
    const insert = t.db.prepare(
      `INSERT INTO saved_spots (user_id, osm_id, name, kind, lat, lon, tags_json, note, created_at)
       SELECT id, NULL, 'x', 'street', 0, 0, '{}', '', 0 FROM users`,
    );
    for (let i = 0; i < MAX_SAVED_PER_USER; i++) insert.run();

    const response = await request('POST', '/api/saved', custom);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: `You can save up to ${MAX_SAVED_PER_USER} spots. Remove some first.`,
    });
  });

  it("deletes a user's spots and sessions along with the user", async () => {
    await save(stockwell);

    t.db.prepare('DELETE FROM users').run();

    expect(t.db.prepare('SELECT COUNT(*) AS n FROM saved_spots').get()).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });
});
