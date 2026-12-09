// Account rules live here so the sign-in form and the server reject the same input with the
// same message.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PASSWORD_MIN = 8;
// Long enough for any passphrase or password manager, short enough that hashing stays cheap.
export const PASSWORD_MAX = 128;

const USERNAME_PATTERN = /^[a-z0-9_-]+$/;

export interface User {
  username: string;
}

export interface AccountResponse {
  user: User;
}

/** GET /api/auth/me. Signed out is a normal answer (user: null), not an error. */
export interface MeResponse {
  user: User | null;
}

export interface Credentials {
  username: string;
  password: string;
}

/** Usernames are case-insensitive: "Alex" and "alex" are the same account. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

/** An error message, or null if the (normalised) username is acceptable. */
export function validateUsername(username: string): string | null {
  const name = normalizeUsername(username);
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) {
    return `Username must be ${USERNAME_MIN} to ${USERNAME_MAX} characters.`;
  }
  if (!USERNAME_PATTERN.test(name)) {
    return 'Username can only use letters, numbers, hyphens and underscores.';
  }
  return null;
}

/** An error message, or null if the password is acceptable. Not trimmed: spaces count. */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN) {
    return `Password must be at least ${PASSWORD_MIN} characters.`;
  }
  if (password.length > PASSWORD_MAX) {
    return `Password must be at most ${PASSWORD_MAX} characters.`;
  }
  return null;
}

/** Type guard for an untrusted request body. */
export function isCredentials(body: unknown): body is Credentials {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as Record<string, unknown>).username === 'string' &&
    typeof (body as Record<string, unknown>).password === 'string'
  );
}
