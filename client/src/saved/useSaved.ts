import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Credentials, NewSavedSpot, SavedSpot, SavedSpotPatch, User } from '@skate/shared';
import { accountStore, ApiRequestError, fetchAccount, signIn, signOut } from '../api';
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
  // If we can't reach the server to ask, fall back to the device rather than show nothing.
  const mode: SavedMode = account.user ? 'account' : 'device';
  const accountKnown = account.user !== undefined || account.isError;
  const store = storeFor(mode);

  const query = useQuery({
    // The username is part of the key, so one account's spots and notes can never be shown
    // while another account is signed in.
    queryKey: [...SAVED_KEY, mode, account.user?.username ?? ''],
    queryFn: () => withSignOutOn401(queryClient, () => store.list()),
    enabled: accountKnown,
  });

  // Every change refetches the list, so the UI always shows what the store really holds.
  const mutation = useMutation({
    mutationFn: (change: () => Promise<unknown>) => withSignOutOn401(queryClient, change),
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
}
