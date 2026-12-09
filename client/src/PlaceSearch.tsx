import {
  useId,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import type { Place } from '@skate/shared';
import { fetchPlaces } from './api';
import { useOnline } from './online';

const LABEL = 'Search for a town or city';

interface PlaceSearchProps {
  onSelect: (place: Place) => void;
}

export function PlaceSearch({ onSelect }: PlaceSearchProps) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  // Only search on submit, not on every keystroke, to keep upstream traffic low.
  const [submitted, setSubmitted] = useState('');
  const [hint, setHint] = useState('');
  const online = useOnline();

  const places = useQuery({
    queryKey: ['geocode', submitted],
    queryFn: submitted ? ({ signal }) => fetchPlaces(submitted, signal) : skipToken,
    staleTime: Infinity,
  });
  const results = submitted ? places.data?.results : undefined;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const query = text.trim();
    // Offline, a search would just wait; say why instead (searched places aren't saved).
    if (query && !online) {
      setHint('Search needs a connection. You can still move the map to areas you’ve viewed.');
      return;
    }
    setHint(query ? '' : 'Type a town or city to search.');
    // Same text again (e.g. after an error): the query key doesn't change, so refetch explicitly.
    if (query && query === submitted) void places.refetch();
    else setSubmitted(query);
  }

  function handleSelect(place: Place) {
    setText(place.name);
    close();
    onSelect(place);
  }

  function close() {
    setSubmitted('');
    setHint('');
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && submitted) {
      // Otherwise the search input's own Escape also clears what was typed.
      event.preventDefault();
      close();
      input.current?.focus();
    }
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    // Close only when focus leaves the whole search (not when moving from the input to a result).
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }

  return (
    <div className="place-search" onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <form role="search" onSubmit={handleSubmit} className="place-search__form">
        <label htmlFor={inputId} className="visually-hidden">
          {LABEL}
        </label>
        <input
          ref={input}
          id={inputId}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={LABEL}
          autoComplete="off"
          maxLength={100}
        />
        <button type="submit">Search</button>
      </form>

      <p aria-live="polite" className="place-search__message">
        {searchMessage({
          hint,
          submitted,
          isFetching: places.isFetching,
          error: places.error,
          results,
        })}
      </p>

      {results && results.length > 0 && (
        <ul className="place-search__results" aria-label="Search results">
          {results.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                // Safari doesn't focus buttons on click, so the input's blur would close the
                // list before the click lands. Keeping focus in the input avoids that.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(place)}
              >
                {describePlace(place)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function searchMessage({
  hint,
  submitted,
  isFetching,
  error,
  results,
}: {
  hint: string;
  submitted: string;
  isFetching: boolean;
  error: Error | null;
  results?: Place[];
}): string {
  if (hint) return hint;
  if (!submitted) return '';
  if (isFetching) return 'Searching…';
  if (error) return error.message;
  if (!results) return '';
  if (results.length === 0) return `No places found for “${submitted}”.`;
  const count = results.length === 1 ? '1 place found' : `${results.length} places found`;
  return `${count}. Press Tab to choose one, or Escape to close.`;
}

function describePlace(place: Place): string {
  return [place.name, place.admin1, place.country].filter(Boolean).join(', ');
}
