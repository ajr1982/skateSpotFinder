import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IDBFactory } from 'fake-indexeddb';
import type { NewSavedSpot, SavedSpot } from '@skate/shared';
import { ApiRequestError } from '../api';
import { createLocalStore } from './localStore';
import { saveErrorMessage, useSavedSpots } from './useSaved';

// One fake IndexedDB for the file: the app's device store is a module-level singleton that
// keeps its connection, so a fresh factory per test would leave it reading the old one.
const indexedDb = new IDBFactory();

describe('useSavedSpots offline', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', indexedDb);
    // Nobody is signed in, and the network is down.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    onlineManager.setOnline(false);
  });
  afterEach(() => {
    onlineManager.setOnline(true);
    vi.unstubAllGlobals();
  });

  it("still saves to this device: IndexedDB doesn't need a network", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSavedSpots(), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.mode).toBe('device');
    await act(() =>
      result.current.add({
        osmId: 'node/1',
        name: 'Plaza',
        kind: 'street',
        lat: 0,
        lon: 0,
        tags: {},
        note: '',
      }),
    );

    await waitFor(() => expect(result.current.spots.map((s) => s.name)).toEqual(['Plaza']));
  });
});

describe('saveErrorMessage', () => {
  it('explains a failed account save offline, and leaves other errors alone', () => {
    expect(saveErrorMessage(new ApiRequestError("Can't reach the server.", 0), 'fallback')).toBe(
      "You're offline. Saving needs a connection while you're signed in.",
    );
    expect(saveErrorMessage(new ApiRequestError('Too many saved spots.', 400), 'fallback')).toBe(
      'fallback',
    );
  });
});

describe('useSavedSpots for someone already signed in', () => {
  beforeEach(() => vi.stubGlobal('indexedDB', indexedDb));
  afterEach(() => vi.unstubAllGlobals());

  it('moves spots saved on the device (e.g. while offline) into the account', async () => {
    const account: SavedSpot[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/auth/me') return Response.json({ user: { username: 'alex' } });
        if (url === '/api/saved' && init?.method === 'POST') {
          const spot = {
            ...(JSON.parse(String(init.body)) as NewSavedSpot),
            id: 'a1',
            createdAt: '2026-06-01T00:00:00.000Z',
          };
          account.push(spot);
          return Response.json(spot, { status: 201 });
        }
        return Response.json({ spots: account });
      }),
    );
    const device = createLocalStore();
    for (const spot of await device.list()) await device.remove(spot.id);
    await device.add({
      osmId: null,
      name: 'Offline ledge',
      kind: 'street',
      lat: 0,
      lon: 0,
      tags: {},
      note: '',
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useSavedSpots(), { wrapper });

    await waitFor(() => expect(result.current.spots.map((s) => s.name)).toEqual(['Offline ledge']));
    expect(result.current.mode).toBe('account');
    expect(await createLocalStore().list()).toEqual([]);
  });
});
