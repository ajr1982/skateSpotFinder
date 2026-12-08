import { NOTE_MAX } from '@skate/shared';

/** A labelled note textarea with a visible character count. Used when adding a spot and in the details. */
export function NoteField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <label htmlFor={id}>Private note</label>
      <textarea
        id={id}
        rows={3}
        maxLength={NOTE_MAX}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="field-hint">
        Only you can see this. {value.length} of {NOTE_MAX} characters.
      </p>
    </>
  );
}
