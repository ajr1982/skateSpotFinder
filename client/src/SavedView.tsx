import type { Spot } from '@skate/shared';
import type { ScoredSpot } from './scoring';
import type { SavedMode } from './saved/useSaved';
import { SpotList } from './SpotList';

interface SavedViewProps {
  /** Saved spots, already scored and sorted best first. */
  spots: ScoredSpot[];
  mode: SavedMode;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  onSelect: (spot: Spot) => void;
  onAddSpot: () => void;
  onAccount: () => void;
}

export function SavedView({
  spots,
  mode,
  isPending,
  isError,
  onRetry,
  onSelect,
  onAddSpot,
  onAccount,
}: SavedViewProps) {
  return (
    <>
      <p className="saved__where">
        {mode === 'account' ? (
          'Saved to your account.'
        ) : (
          <>
            Saved on this device.{' '}
            <button type="button" className="link-button" onClick={onAccount}>
              Sign in
            </button>{' '}
            to keep them across devices.
          </>
        )}
      </p>
      <button type="button" onClick={onAddSpot}>
        <span aria-hidden="true">+ </span>Add a spot
      </button>
      {isError ? (
        <>
          <p>Couldn&apos;t load your saved spots. Check your connection and try again.</p>
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        </>
      ) : !isPending && spots.length === 0 ? (
        <p>
          No saved spots yet. Open a spot and choose Save spot, or add one that isn&apos;t on the
          map.
        </p>
      ) : (
        <SpotList spots={spots} onSelect={onSelect} />
      )}
    </>
  );
}

/** The live status line for the Saved view, like the Nearby one. */
export function savedStatus(spots: ScoredSpot[], isPending: boolean, isError = false): string {
  if (isError) return 'Couldn’t load your saved spots.';
  if (isPending) return 'Loading saved spots…';
  if (spots.length === 0) return 'No saved spots.';
  const count = `${spots.length} saved ${spots.length === 1 ? 'spot' : 'spots'}`;
  const go = spots.filter((scored) => scored.result?.label === 'Go').length;
  if (spots.some((scored) => !scored.result && scored.weather === 'loading')) {
    return `${count}. Checking the weather…`;
  }
  return go > 0 ? `${count}, ${go} good to skate now.` : `${count}, none good to skate right now.`;
}
