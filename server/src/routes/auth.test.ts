import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_TTL_MS } from '../auth/sessions.js';
import { createTestApp, sessionCookie, signUp, type TestApp } from '../test-helpers.js';

describe('auth routes', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp();
  });

  afterEach(async () => {
    await t.app.close();
  });

  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    t.app.inject({ method: 'POST', url, payload: payload as object, headers });
  const me = (cookie?: string) =>
    t.app.inject({ method: 'GET', url: '/api/auth/me', headers: cookie ? { cookie } : {} });
  const login = (username: string, password: string) =>
    post('/api/auth/login', { username, password });

  it('registers a user and signs them in with an httpOnly session cookie', async () => {
    const response = await post('/api/auth/register', {
      username: 'Alex',
      password: 'correct horse',
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ user: { username: 'alex' } });
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toMatch(/^session=[\w-]{43};/);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/api');
    expect(setCookie).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`);

    const whoami = await me(sessionCookie(response.headers['set-cookie']));
    expect(whoami.json()).toEqual({ user: { username: 'alex' } });
  });

  it('stores an argon2id hash and only a hash of the session token', async () => {
    const cookie = await signUp(t.app);
    const token = cookie.split('=')[1] ?? '';

    const user = (await t.accounts.execute('SELECT password_hash FROM users')).rows[0];
    expect(user?.password_hash).toMatch(/^\$argon2id\$/);
    const session = (await t.accounts.execute('SELECT token_hash FROM sessions')).rows[0];
    expect(session?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(session?.token_hash).not.toContain(token);
  });

  it('refuses a username that is taken, whatever its case', async () => {
    await signUp(t.app, 'alex');

    const response = await post('/api/auth/register', {
      username: 'ALEX',
      password: 'another password',
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'That username is taken.' });
  });

  it.each([
    ['no body', undefined],
    ['a short password', { username: 'alex', password: 'short' }],
    ['a bad username', { username: 'a b', password: 'correct horse' }],
  ])('rejects registration with %s', async (_case, payload) => {
    const response = await post('/api/auth/register', payload);
    expect(response.statusCode).toBe(400);
  });

  it('logs in with the right password, case-insensitively by username', async () => {
    await signUp(t.app, 'alex', 'correct horse');

    const response = await login('Alex', 'correct horse');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user: { username: 'alex' } });
    expect(String(response.headers['set-cookie'])).toMatch(/^session=/);
  });

  it('gives the same error for a wrong password and an unknown user', async () => {
    await signUp(t.app, 'alex', 'correct horse');

    const wrongPassword = await login('alex', 'wrong horse');
    const unknownUser = await login('nobody', 'correct horse');

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownUser.json());
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  it('blocks a username after 10 failed sign-ins for 15 minutes', async () => {
    await signUp(t.app, 'alex', 'correct horse');
    for (let i = 0; i < 10; i++) await login('alex', 'wrong horse');

    expect((await login('alex', 'correct horse')).statusCode).toBe(429);

    t.advance(15 * 60 * 1000);
    expect((await login('alex', 'correct horse')).statusCode).toBe(200);
  });

  it('refuses impossible usernames and passwords without remembering them', async () => {
    const huge = await login('x'.repeat(100_000), 'correct horse');
    const longPassword = await login('alex', 'x'.repeat(129));

    expect(huge.statusCode).toBe(401);
    expect(longPassword.statusCode).toBe(401);
    expect(huge.json()).toEqual({ error: 'Wrong username or password.' });
  });

  it('counts parallel guesses, so a burst cannot skip the limit', async () => {
    await signUp(t.app, 'alex', 'correct horse');

    const burst = await Promise.all(Array.from({ length: 15 }, () => login('alex', 'wrong horse')));

    expect(burst.filter((r) => r.statusCode === 401)).toHaveLength(10);
    expect(burst.filter((r) => r.statusCode === 429)).toHaveLength(5);
  });

  it('limits sign-in and sign-up attempts per client, across usernames', async () => {
    for (let i = 0; i < 29; i++) await login(`user${i}`, 'wrong horse');
    const thirtieth = await post('/api/auth/register', {
      username: 'last',
      password: 'correct horse',
    });
    expect(thirtieth.statusCode).toBe(201);

    expect((await login('someone', 'wrong horse')).statusCode).toBe(429);
    expect(
      (await post('/api/auth/register', { username: 'another', password: 'correct horse' }))
        .statusCode,
    ).toBe(429);

    t.advance(15 * 60 * 1000);
    expect((await login('last', 'correct horse')).statusCode).toBe(200);
  });

  it('replaces the old session when signing in again', async () => {
    const first = await signUp(t.app, 'alex', 'correct horse');

    const again = await post(
      '/api/auth/login',
      { username: 'alex', password: 'correct horse' },
      { cookie: first },
    );

    expect(again.statusCode).toBe(200);
    expect((await me(first)).json()).toEqual({ user: null });
    expect((await me(sessionCookie(again.headers['set-cookie']))).statusCode).toBe(200);
  });

  it('signs out: the session stops working and the cookie is cleared', async () => {
    const cookie = await signUp(t.app);

    const response = await post('/api/auth/logout', undefined, { cookie });

    expect(response.statusCode).toBe(204);
    expect(String(response.headers['set-cookie'])).toMatch(/^session=;.*Expires=Thu, 01 Jan 1970/);
    expect((await me(cookie)).json()).toEqual({ user: null });
  });

  it('expires sessions after 30 days', async () => {
    const cookie = await signUp(t.app);

    t.advance(SESSION_TTL_MS - 1000);
    expect((await me(cookie)).statusCode).toBe(200);
    t.advance(1000);
    expect((await me(cookie)).json()).toEqual({ user: null });
  });

  it('says when nobody is signed in, or the cookie is unknown', async () => {
    expect((await me()).json()).toEqual({ user: null });
    expect((await me('session=made-up')).json()).toEqual({ user: null });
  });

  it.each(['cross-site', 'same-site', 'none'])(
    'refuses writes the browser labels %s',
    async (site) => {
      const response = await post(
        '/api/auth/register',
        { username: 'alex', password: 'correct horse' },
        { 'sec-fetch-site': site },
      );

      expect(response.statusCode).toBe(403);
    },
  );

  it('allows writes from its own pages', async () => {
    const response = await post(
      '/api/auth/register',
      { username: 'alex', password: 'correct horse' },
      { 'sec-fetch-site': 'same-origin' },
    );

    expect(response.statusCode).toBe(201);
  });

  it('allows reads from anywhere', async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'sec-fetch-site': 'cross-site' },
    });

    expect(response.statusCode).toBe(200);
  });
});
