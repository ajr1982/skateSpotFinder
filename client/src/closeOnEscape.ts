import type { KeyboardEvent } from 'react';

/**
 * A keydown handler for a panel view: Escape closes it, like a dialog. Not from a text field,
 * where Escape often just dismisses autocomplete, and closing would throw away what's typed.
 */
export function closeOnEscape(close: () => void) {
  return (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape' && !target.matches('input, textarea')) close();
  };
}
