import { useEffect, useRef, type KeyboardEvent } from 'react';
import { isYes, type Spot } from '@skate/shared';
import { BestTimeStrip } from './BestTimeStrip';
import { distanceKm, formatDistance, type LatLon } from './geo';
import { scoreDisplay, scoreOne, useSpotWeather } from './scoring';
import { kindLabel } from './SpotList';

interface SpotDetailsProps {
  spot: Spot;
  now: number;
  userPosition: LatLon | null;
  onBack: () => void;
}

export function SpotDetails({ spot, now, userPosition, onBack }: SpotDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const weather = useSpotWeather(spot);
  const display = scoreDisplay(scoreOne(spot, weather, now));

  // Move focus to the new content so keyboard and screen-reader users know it opened.
  useEffect(() => {
    heading.current?.focus();
  }, [spot.id]);

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') onBack();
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
      <p>
        <a href={osmUrl(spot)} target="_blank" rel="noreferrer">
          View on OpenStreetMap<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </p>

      {/* Always mounted, so screen readers hear when the forecast arrives or fails. */}
      <p role="status" className="visually-hidden">
        {forecastStatus(weather)}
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
          {weather.isError
            ? 'Weather is unavailable right now, so there is no forecast for this spot.'
            : 'Loading the forecast…'}
        </p>
      )}
      {weather.data?.stale && <p>Weather may be out of date.</p>}
    </div>
  );
}

function forecastStatus(weather: { data?: unknown; isPending: boolean; isError: boolean }) {
  if (weather.data) return 'Forecast loaded.';
  if (weather.isError) return 'The forecast is unavailable right now.';
  return weather.isPending ? 'Loading the forecast…' : '';
}

/** Term and value pairs for the facts list; untagged facts are left out rather than guessed. */
export function spotFacts(spot: Spot, userPosition: LatLon | null): Array<[string, string]> {
  const { tags } = spot;
  const facts: Array<[string, string]> = [['Type', kindLabel(spot)]];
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
