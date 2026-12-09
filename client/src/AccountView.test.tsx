import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { IDBFactory } from 'fake-indexeddb';
import { AccountView, signedInMessage } from './AccountView';
import { renderWithQuery } from './test-utils';

/** A fake API: signed out until a sign-in or register call succeeds. */
function stubApi({ loginStatus = 200 } = {}) {
  let user: { username: string } | null = null;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') {
      return Response.json({ user });
    }
    if (url === '/api/auth/login' || url === '/api/auth/register') {
      if (loginStatus !== 200) {
        return Response.json({ error: 'Wrong username or password.' }, { status: loginStatus });
      }
      const body = JSON.parse(String(init?.body)) as { username: string };
      user = { username: body.username.toLowerCase() };
      return Response.json({ user });
    }
    if (url === '/api/auth/logout') {
      user = null;
      return new Response(null, { status: 204 });
    }
    return Response.json({ spots: [] });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('AccountView', () => {
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
  afterEach(() => vi.unstubAllGlobals());

  const fill = (username: string, password: string) => {
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  };

  it('asks for a missing username or password instead of sending the sign-in', () => {
    const fetch = stubApi();
    renderWithQuery(<AccountView onClose={vi.fn()} />);

    fill('', 'correct horse');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your username.');
    expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'true');

    fill('alex', '');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your password.');
    expect(fetch).not.toHaveBeenCalledWith('/api/auth/login', expect.anything());
  });

  it('signs in, then shows who is signed in', async () => {
    stubApi();
    renderWithQuery(<AccountView onClose={vi.fn()} />);

    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    fill('Alex', 'correct horse');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Signed in.')).toBeInTheDocument();
    expect(screen.getByText('alex')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your account' })).toHaveFocus();
  });

  it('shows a failed sign-in as an alert and keeps the form', async () => {
    stubApi({ loginStatus: 401 });
    renderWithQuery(<AccountView onClose={vi.fn()} />);

    fill('alex', 'wrong horse');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.');
    expect(screen.getByLabelText('Username')).toHaveFocus();
  });

  it("says signing in needs a connection when offline, and doesn't try", async () => {
    const fetch = stubApi();
    renderWithQuery(<AccountView onClose={vi.fn()} />);
    act(() => onlineManager.setOnline(false));

    fill('alex', 'correct horse');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Signing in needs a connection.');
    expect(fetch).not.toHaveBeenCalledWith('/api/auth/login', expect.anything());
    act(() => onlineManager.setOnline(true));
  });

  it('checks the rules before creating an account', () => {
    const fetch = stubApi();
    renderWithQuery(<AccountView onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('At least 8 characters.');
    fill('alex', 'short');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Password must be at least 8 characters.');
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'At least 8 characters. Password must be at least 8 characters.',
    );
    expect(screen.getByLabelText('Username')).not.toHaveAttribute('aria-invalid');
    expect(fetch).not.toHaveBeenCalledWith('/api/auth/register', expect.anything());
  });
});

describe('signedInMessage', () => {
  it("says when this device's spots couldn't be read", () => {
    expect(signedInMessage({ moved: 0, failed: 0, deviceUnreadable: true })).toMatch(
      /Couldn't read the spots saved on this device/,
    );
  });

  it('says how many spots moved, and how many will be retried', () => {
    expect(signedInMessage({ moved: 0, failed: 0 })).toBe('Signed in.');
    expect(signedInMessage({ moved: 1, failed: 0 })).toBe(
      'Signed in. Moved 1 saved spot from this device.',
    );
    expect(signedInMessage({ moved: 2, failed: 1 })).toBe(
      "Signed in. Moved 2 saved spots from this device. 1 spot couldn't be moved yet and will be tried again next time you sign in.",
    );
  });
});
