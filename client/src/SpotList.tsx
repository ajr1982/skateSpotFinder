import { useState, type FocusEvent } from 'react';
import { isCustomSpot, type Spot } from '@skate/shared';
import { scoreDisplay, type ScoredSpot } from './scoring';

const KIND_LABEL = { park: 'Skate park', street: 'Street spot' } as const;

interface SpotListProps {
  spots: ScoredSpot[];
  onSelect: (spot: Spot) => void;
  /** Ids of saved spots, marked "Saved" in their rows. Leave out where every row is saved. */
  savedIds?: ReadonlySet<string>;
}

// The keyboard and screen-reader equivalent of the map markers.
export function SpotList({ spots, onSelect, savedIds }: SpotListProps) {
  // While focus is in the list, keep rows where they are: re-sorting as weather arrives would
  // move the focused row and make Tab skip spots. The best-first order returns on leaving.
  const [frozenOrder, setFrozenOrder] = useState<string[] | null>(null);

  if (spots.length === 0) return null;

  function handleFocus() {
    if (!frozenOrder) setFrozenOrder(spots.map((scored) => scored.spot.id));
  }

  function handleBlur(event: FocusEvent<HTMLUListElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFrozenOrder(null);
  }

  return (
    <ul className="spot-list" onFocus={handleFocus} onBlur={handleBlur}>
      {keepOrder(spots, frozenOrder).map((scored) => {
        const { spot } = scored;
        const display = scoreDisplay(scored);
        const saved = savedIds?.has(spot.id) ?? false;
        const kind = isCustomSpot(spot)
          ? `${KIND_LABEL[spot.kind]}, added by you`
          : KIND_LABEL[spot.kind];
        return (
          <li key={spot.id}>
            <button
              type="button"
              className="spot-list__item"
              data-spot-id={spot.id}
              // Explicit name, so the separate spans aren't read run together. It follows the
              // visible order (badge, name, detail) so voice-control users can say what they see.
              aria-label={`${display.label}: ${spot.name}, ${kind}${saved ? ', saved' : ''}. ${display.reason}`}
              onClick={() => onSelect(spot)}
            >
              <span className={`score-badge score-badge--${display.tone}`} aria-hidden="true">
                <span className="score-badge__symbol">{display.symbol}</span> {display.label}
              </span>
              <span className="spot-list__text">
                <span className="spot-list__name">{spot.name}</span>
                <span className="spot-list__detail">
                  {kind}
                  {saved && ' · ★ Saved'} · {display.reason}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** `spots` in the order given by `ids` (when set); spots not in `ids` go last, in their own order. */
export function keepOrder(spots: ScoredSpot[], ids: string[] | null): ScoredSpot[] {
  if (!ids) return spots;
  const position = new Map(ids.map((id, i) => [id, i]));
  const rank = (scored: ScoredSpot) => position.get(scored.spot.id) ?? ids.length;
  return [...spots].sort((a, b) => rank(a) - rank(b));
}

export function kindLabel(spot: Spot): string {
  return KIND_LABEL[spot.kind];
}
