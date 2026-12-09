import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  NAME_MAX,
  validateName,
  validateNewSavedSpot,
  type NewSavedSpot,
  type SpotKind,
} from '@skate/shared';
import type { LatLon } from './geo';
import { NoteField } from './NoteField';
import { saveErrorMessage } from './saved/useSaved';
import { closeOnEscape } from './closeOnEscape';

interface AddSpotViewProps {
  /** Where the crosshair is: the centre of the map. */
  getCentre: () => LatLon | null;
  /** The pin's position as text ("51.507, -0.128"), so it isn't only shown by the crosshair. */
  pin: string | null;
  onSave: (spot: NewSavedSpot) => Promise<unknown>;
  onCancel: () => void;
}

/**
 * Adds a spot that isn't in OSM. The pin is the crosshair at the centre of the map, placed by
 * moving the map (drag, arrow keys, place search, or a click): no precise mouse drop needed.
 */
export function AddSpotView({ getCentre, pin, onSave, onCancel }: AddSpotViewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SpotKind>('street');
  const [sheltered, setSheltered] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  // Whether the error is about the name, so only that field is marked invalid.
  const [nameInvalid, setNameInvalid] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    // Cleared first, so the same error twice in a row is announced again.
    flushSync(() => setError(''));
    const nameCheck = validateName(name);
    setNameInvalid(!nameCheck.ok);
    if (!nameCheck.ok) {
      setError(nameCheck.error);
      nameInput.current?.focus();
      return;
    }
    const centre = getCentre();
    const result = validateNewSavedSpot({
      osmId: null,
      name,
      kind,
      lat: centre?.lat,
      lon: centre?.lon,
      tags: sheltered ? { covered: 'yes' } : {},
      note,
    });
    if (!result.ok) {
      // The name is fine, so this is the position: the map hasn't reported its centre yet.
      setError('The map isn’t ready yet. Try again in a moment.');
      return;
    }
    setSaving(true);
    try {
      await onSave(result.value);
    } catch (failure) {
      setError(
        saveErrorMessage(
          failure,
          failure instanceof Error ? failure.message : 'Couldn’t save the spot.',
        ),
      );
      setSaving(false);
    }
  }

  return (
    <form
      className="add-spot"
      onSubmit={(event) => void handleSubmit(event)}
      onKeyDown={closeOnEscape(onCancel)}
      noValidate
    >
      <button type="button" className="details__back" onClick={onCancel}>
        <span aria-hidden="true">← </span>Cancel
      </button>
      <h2 id="add-spot-heading" ref={heading} tabIndex={-1}>
        Add a spot
      </h2>
      <p>
        Move the map so the crosshair is on the spot. You can drag it, click the spot, use the arrow
        keys on the map, or search for a place.
      </p>
      {/* Always mounted and live, so moving the map by keyboard says where the pin is now. */}
      <p className="field-hint" id="add-spot-pin" aria-live="polite">
        {pin ? `Pin at ${pin}.` : ''}
      </p>

      <label htmlFor="add-spot-name">Name</label>
      <input
        id="add-spot-name"
        ref={nameInput}
        required
        maxLength={NAME_MAX}
        value={name}
        onChange={(event) => setName(event.target.value)}
        aria-invalid={nameInvalid || undefined}
        aria-describedby={nameInvalid ? 'add-spot-error' : undefined}
      />

      <fieldset>
        <legend>Type</legend>
        {(
          [
            ['street', 'Street spot'],
            ['park', 'Skate park'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="choice">
            <input
              type="radio"
              name="add-spot-kind"
              value={value}
              checked={kind === value}
              onChange={() => setKind(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <label className="choice">
        <input
          type="checkbox"
          checked={sheltered}
          onChange={(event) => setSheltered(event.target.checked)}
        />
        Indoor or covered (rain doesn&apos;t matter)
      </label>

      <NoteField id="add-spot-note" value={note} onChange={setNote} />

      <p id="add-spot-error" role="alert" className="form-error">
        {error}
      </p>
      {/* aria-disabled, not disabled: disabling the focused button would drop keyboard focus. */}
      <button type="submit" className="button-primary" aria-disabled={saving}>
        {saving ? 'Saving…' : 'Save here'}
      </button>
    </form>
  );
}
