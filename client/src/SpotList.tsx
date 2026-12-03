import type { Spot } from '@skate/shared';

const KIND_LABEL = { park: 'Skate park', street: 'Street spot' } as const;

interface SpotListProps {
  spots: Spot[];
  onSelect: (spot: Spot) => void;
}

// The keyboard and screen-reader equivalent of the map markers.
export function SpotList({ spots, onSelect }: SpotListProps) {
  if (spots.length === 0) return null;

  return (
    <ul className="spot-list">
      {spots.map((spot) => (
        <li key={spot.id}>
          <button
            type="button"
            className="spot-list__item"
            // Explicit name: otherwise the two spans can be read run together ("SouthbankStreet spot").
            aria-label={`${spot.name}, ${KIND_LABEL[spot.kind]}`}
            onClick={() => onSelect(spot)}
          >
            <span className="spot-list__name">{spot.name}</span>
            <span className="spot-list__kind">{KIND_LABEL[spot.kind]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function kindLabel(spot: Spot): string {
  return KIND_LABEL[spot.kind];
}
