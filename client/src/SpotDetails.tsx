import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { isCustomSpot, isYes, type SavedSpot, type Spot } from '@skate/shared';
import { BestTimeStrip } from './BestTimeStrip';
import { distanceKm, formatDistance, type LatLon } from './geo';
import { NoteField } from './NoteField';
import { formatUpdatedAt, useOnline } from './online';
import { scoreDisplay, scoreOne, useSpotWeather } from './scoring';
import { kindLabel } from './SpotList';
import { saveErrorMessage } from './saved/useSaved';

interface SpotDetailsProps {
  spot: Spot;
  now: number;
  userPosition: LatLon | null;
  /** The saved entry for this spot, if it's saved. */
  saved: SavedSpot | undefined;
  onSave: () => Promise<unknown>;
  onRemove: () => Promise<unknown>;
  onSaveNote: (note: string) => Promise<unknown>;
  onBack: () => void;
}

const NO_FORECAST_OFFLINE =
  "You're offline, and this spot's forecast isn't stored on this device. Reconnect to load it.";

export function SpotDetails({
  spot,
  now,
  userPosition,
  saved,
  onSave,
  onRemove,
  onSaveNote,
  onBack,
}: SpotDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const weather = useSpotWeather(spot);
  const online = useOnline();
  const display = scoreDisplay(scoreOne(spot, weather, now));

  // Move focus to the new content so keyboard and screen-reader users know it opened.
  useEffect(() => {
    heading.current?.focus();
  }, [spot.id]);

  function handleKeyDown(event: KeyboardEvent) {
    // Not from a text field: Escape there often just dismisses autocomplete, and closing the
    // details would throw away a note being typed.
    const target = event.target as HTMLElement;
    if (event.key === 'Escape' && !target.matches('input, textarea')) onBack();
  }

  return (
    <div className="details" onKeyDown={handleKeyDown}>
      <button type="button" className="details__back" onClick={onBack}>
        <span aria-hidden="true">← </span>Back to spots
      </button>
      <h2 id="details-heading" ref={heading} tabIndex={-1} className="details__name">
        {spot.name}
      </h2>
      <p className="details__score">
        <span className={`score-badge score-badge--${display.tone}`}>
          <span aria-hidden="true">{display.symbol} </span>
          {display.label}
        </span>{' '}
        {display.reason}
      </p>

      <dl className="details__facts">
        {spotFacts(spot, userPosition).map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!isCustomSpot(spot) && (
        <p>
          <a href={osmUrl(spot)} target="_blank" rel="noreferrer">
            View on OpenStreetMap<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      <SaveControls
        spot={spot}
        saved={saved}
        onSave={onSave}
        onRemove={onRemove}
        onSaveNote={onSaveNote}
      />

      {/* Always mounted, so screen readers hear when the forecast arrives or fails. */}
      <p role="status" className="visually-hidden">
        {forecastStatus(weather, online)}
      </p>
      {isYes(spot.tags.indoor) ? (
        // Every hour would be Go; the strip would only suggest skating at 3am when it's closed.
        <p className="best-time__headline">
          Indoor, so the weather doesn&apos;t matter. Check the opening hours before you go.
        </p>
      ) : weather.data ? (
        <BestTimeStrip weather={weather.data} tags={spot.tags} now={now} />
      ) : (
        <p className="best-time__headline">
          {!online
            ? NO_FORECAST_OFFLINE
            : weather.isError
              ? 'Weather is unavailable right now, so there is no forecast for this spot.'
              : 'Loading the forecast…'}
        </p>
      )}
      {/* Offline (or served stale by the server), say how old the forecast is. Scores are still
          worked out for the current time from the saved hourly forecast. */}
      {weather.data && (!online || weather.data.stale) && (
        <p className="details__updated">
          Forecast last updated{' '}
          <time dateTime={weather.data.fetchedAt}>{formatUpdatedAt(weather.data.fetchedAt)}</time>.
        </p>
      )}
    </div>
  );
}

function SaveControls({
  spot,
  saved,
  onSave,
  onRemove,
  onSaveNote,
}: Pick<SpotDetailsProps, 'spot' | 'saved' | 'onSave' | 'onRemove' | 'onSaveNote'>) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mainButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const custom = isCustomSpot(spot);

  useEffect(() => {
    // The safe choice gets focus, so a quick double Enter doesn't delete anything.
    if (confirming) keepButton.current?.focus();
  }, [confirming]);

  async function run(action: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await action();
      setMessage(done);
    } catch (error) {
      setMessage(saveErrorMessage(error, 'That didn’t work. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  function handleMainClick() {
    if (!saved) {
      void run(onSave, 'Saved.');
      return;
    }
    // Removing loses the note (and a custom spot entirely), so ask first when there's
    // something to lose. A saved OSM spot without a note can just be saved again.
    if (custom || saved.note) setConfirming(true);
    else void run(onRemove, 'Removed from saved spots.');
  }

  function handleConfirm() {
    setConfirming(false);
    mainButton.current?.focus();
    void run(onRemove, custom ? 'Spot deleted.' : 'Removed from saved spots.');
  }

  function handleKeep() {
    setConfirming(false);
    mainButton.current?.focus();
  }

  return (
    <div className="details__saved">
      {/* One button in both states, so React keeps the same element and focus stays on it.
          aria-disabled, not disabled, while busy: disabling it would drop keyboard focus. */}
      <button
        ref={mainButton}
        type="button"
        aria-disabled={busy || confirming}
        onClick={() => !confirming && handleMainClick()}
      >
        {saved ? (
          custom ? (
            'Delete this spot'
          ) : (
            'Remove from saved'
          )
        ) : (
          <>
            <span aria-hidden="true">☆ </span>Save spot
          </>
        )}
      </button>
      {confirming && (
        <div className="details__confirm" role="group" aria-labelledby="details-confirm-text">
          <p id="details-confirm-text">
            {custom
              ? `Delete ${spot.name} and its note? This can't be undone.`
              : `Remove ${spot.name} from your saved spots? Its note will be deleted.`}
          </p>
          <button type="button" onClick={handleConfirm}>
            {custom ? 'Yes, delete' : 'Yes, remove'}
          </button>
          <button ref={keepButton} type="button" className="button-secondary" onClick={handleKeep}>
            Keep it
          </button>
        </div>
      )}
      <p role="status" className="details__save-status">
        {message}
      </p>
      {saved && (
        // Keyed by the saved id so the field starts from the stored note for each spot.
        <NoteForm key={saved.id} initial={saved.note} onSave={onSaveNote} />
      )}
    </div>
  );
}

function NoteForm({
  initial,
  onSave,
}: {
  initial: string;
  onSave: (note: string) => Promise<unknown>;
}) {
  const [note, setNote] = useState(initial);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    // Cleared first, so saving twice still announces "Note saved." the second time.
    flushSync(() => setMessage(''));
    try {
      await onSave(note);
      setMessage('Note saved.');
    } catch (error) {
      setMessage(
        saveErrorMessage(error, error instanceof Error ? error.message : 'Couldn’t save the note.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="details__note" onSubmit={(event) => void handleSubmit(event)}>
      <NoteField id="details-note" value={note} onChange={setNote} />
      <button type="submit" aria-disabled={busy}>
        {busy ? 'Saving…' : 'Save note'}
      </button>
      <p role="status">{message}</p>
    </form>
  );
}

function forecastStatus(
  weather: { data?: unknown; isPending: boolean; isError: boolean },
  online: boolean,
) {
  if (weather.data) return 'Forecast loaded.';
  if (!online) return NO_FORECAST_OFFLINE;
  if (weather.isError) return 'The forecast is unavailable right now.';
  return weather.isPending ? 'Loading the forecast…' : '';
}

/** Term and value pairs for the facts list; untagged facts are left out rather than guessed. */
export function spotFacts(spot: Spot, userPosition: LatLon | null): Array<[string, string]> {
  const { tags } = spot;
  const type = isCustomSpot(spot) ? `${kindLabel(spot)}, added by you` : kindLabel(spot);
  const facts: Array<[string, string]> = [['Type', type]];
  if (tags.surface) facts.push(['Surface', readableTagValue(tags.surface)]);
  if (tags.lit) {
    facts.push(['Lighting', isYes(tags.lit) ? 'Lit at night' : 'Not lit']);
  }
  if (isYes(tags.indoor)) facts.push(['Shelter', 'Indoor']);
  else if (isYes(tags.covered)) facts.push(['Shelter', 'Covered']);
  // Shown as tagged: parsing OSM's opening_hours syntax properly needs a library.
  if (tags.opening_hours) facts.push(['Opening hours', tags.opening_hours]);
  facts.push([
    'Distance',
    userPosition
      ? formatDistance(distanceKm(userPosition, spot))
      : 'Use my location to see the distance',
  ]);
  return facts;
}

/** OSM values are lowercase codes: "paving_stones" → "Paving stones". */
export function readableTagValue(value: string): string {
  // ";" separates several values in OSM ("concrete;asphalt"), so keep them as a list.
  const words = value
    .split(';')
    .map((part) => part.replace(/[_:]+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Spot ids are "node/123", "way/456" or "relation/789", the same paths openstreetmap.org uses. */
export function osmUrl(spot: Spot): string {
  return `https://www.openstreetmap.org/${spot.id}`;
}
