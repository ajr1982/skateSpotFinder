import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Credentials, NewSavedSpot, SavedSpot, SavedSpotPatch, User } from '@skate/shared';
import { accountStore, ApiRequestError, fetchAccount, signIn, signOut } from '../api';
import { useOnline } from '../online';
import { browserStorage, forgetStoredQueries } from '../queryCache';
import { createLocalStore } from './localStore';
import { importLocalSpots, type ImportResult, type SavedStore } from './store';

export type SavedMode = 'device' | 'account';

const ACCOUNT_KEY = ['account'] as const;
const SAVED_KEY = ['saved'] as const;
const deviceStore = createLocalStore();

/** Which store each mode uses. */
function storeFor(mode: SavedMode): SavedStore {
  return mode === 'account' ? accountStore : deviceStore;
}

/** The signed-in user (null when signed out); undefined while we're still asking the server. */
export function useAccount(): { user: User | null | undefined; isError: boolean } {
  const query = useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: ({ signal }) => fetchAccount(signal),
    staleTime: Infinity, // only changes when this app signs in or out
    retry: false,
  });
  return { user: query.data, isError: query.isError };
}

export interface SavedSpots {
  mode: SavedMode;
  spots: SavedSpot[];
  isPending: boolean;
  isError: boolean;
  retry: () => void;
  add: (spot: NewSavedSpot) => Promise<SavedSpot>;
  update: (id: string, patch: SavedSpotPatch) => Promise<SavedSpot>;
  remove: (id: string) => Promise<void>;
}

/** Saved spots from the right store for the current account state. */
export function useSavedSpots(): SavedSpots {
  const queryClient = useQueryClient();
  const account = useAccount();
  const online = useOnline();
  // If we can't reach the server to ask (an error, or offline with nothing saved from last
  // time), fall back to the device rather than show nothing.
  const mode: SavedMode = account.user ? 'account' : 'device';
  const accountKnown = account.user !== undefined || account.isError || !online;
  const store = storeFor(mode);

  const query = useQuery({
    // The username is part of the key, so one account's spots and notes can never be shown
    // while another account is signed in.
    queryKey: [...SAVED_KEY, mode, account.user?.username ?? ''],
    queryFn: () => withSignOutOn401(queryClient, () => store.list()),
    enabled: accountKnown,
    // TanStack pauses queries while offline, but the device's spots are in IndexedDB and
    // don't need a network.
    networkMode: mode === 'device' ? 'always' : 'online',
  });

  // A signed-in user who opened the app offline (before we could ask the server who they are)
  // saved to the device. Once we know, move those into the account, as sign-in does, so they
  // don't sit hidden on the device until the next sign-in.
  const username = account.user?.username;
  useEffect(() => {
    if (!username || !online) return;
    let cancelled = false;
    void deviceStore
      .list()
      .then(async (spots) => {
        if (cancelled || spots.length === 0) return;
        await importLocalSpots(deviceStore, accountStore);
        await queryClient.invalidateQueries({ queryKey: SAVED_KEY });
      })
      .catch(() => undefined); // IndexedDB unavailable: nothing to move
    return () => {
      cancelled = true;
    };
  }, [username, online, queryClient]);

  // Every change refetches the list, so the UI always shows what the store really holds.
  const mutation = useMutation({
    mutationFn: (change: () => Promise<unknown>) => withSignOutOn401(queryClient, change),
    // Run even offline: device changes work without a network, and account changes fail
    // straight away with a clear error instead of waiting (paused) with a busy button.
    networkMode: 'always',
    onSettled: () => queryClient.invalidateQueries({ queryKey: SAVED_KEY }),
  });

  return {
    mode,
    spots: query.data ?? [],
    isPending: query.isPending,
    isError: query.isError,
    retry: () => void query.refetch(),
    add: (spot) => mutation.mutateAsync(() => store.add(spot)) as Promise<SavedSpot>,
    update: (id, patch) =>
      mutation.mutateAsync(() => store.update(id, patch)) as Promise<SavedSpot>,
    remove: async (id) => {
      await mutation.mutateAsync(() => store.remove(id));
    },
  };
}

/** Sign in or create an account, then move this device's saved spots into it. */
export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      mode,
      credentials,
    }: {
      mode: 'login' | 'register';
      credentials: Credentials;
    }): Promise<{ user: User; imported: ImportResult }> => {
      const user = await signIn(mode, credentials);
      // Signed in by now, whatever happens next: a failed import mustn't look like a failed
      // sign-in (e.g. IndexedDB is blocked in some private browsing modes).
      let imported: ImportResult;
      try {
        imported = await importLocalSpots(deviceStore, accountStore);
      } catch {
        imported = { moved: 0, failed: 0, deviceUnreadable: true };
      }
      return { user, imported };
    },
    // Fail fast with "Can't reach the server" rather than pause offline with a busy button
    // (a paused mutation would also keep the password in memory, waiting).
    networkMode: 'always',
    onSuccess: async ({ user }) => {
      clearAccountSpots(queryClient);
      queryClient.setQueryData(ACCOUNT_KEY, user);
      await queryClient.invalidateQueries({ queryKey: SAVED_KEY });
    },
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOut,
    networkMode: 'always',
    onSuccess: async () => {
      queryClient.setQueryData(ACCOUNT_KEY, null);
      clearAccountSpots(queryClient);
      await queryClient.invalidateQueries({ queryKey: SAVED_KEY });
    },
  });
}

/** A 401 means the session ended (expired, or signed out elsewhere): show the signed-out state. */
async function withSignOutOn401<T>(queryClient: QueryClient, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) {
      queryClient.setQueryData(ACCOUNT_KEY, null);
      clearAccountSpots(queryClient);
    }
    throw error;
  }
}

/** Don't keep an account's spots and private notes in memory once it's signed out. */
function clearAccountSpots(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: [...SAVED_KEY, 'account'] });
  // Also drop the stored copy now, not after the persister's next (throttled) write, so
  // private notes don't stay on disk if the tab is closed straight after signing out.
  forgetStoredQueries(browserStorage());
}

/** The message for a failed save: offline in account mode gets a clear reason. */
export function saveErrorMessage(error: unknown, fallback: string): string {
  // Status 0 is a network failure, which only the account store can have.
  if (error instanceof ApiRequestError && error.status === 0) {
    return "You're offline. Saving needs a connection while you're signed in.";
  }
  return fallback;
}
