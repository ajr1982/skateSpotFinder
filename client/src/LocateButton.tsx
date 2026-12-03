import { useState } from 'react';

interface LocateButtonProps {
  onLocated: (lat: number, lon: number) => void;
}

// Location is only requested when the user asks: prompting on page load is intrusive
// and is flagged by Lighthouse's best-practices audit.
export function LocateButton({ onLocated }: LocateButtonProps) {
  const [message, setMessage] = useState('');

  function locate() {
    if (!('geolocation' in navigator)) {
      setMessage('Location is not available in this browser. Search for a place instead.');
      return;
    }
    setMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setMessage('Showing spots near you.');
        onLocated(position.coords.latitude, position.coords.longitude);
      },
      (error) => {
        setMessage(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was denied. Search for a place instead.'
            : 'Could not find your location. Search for a place instead.',
        );
      },
      { timeout: 10_000, maximumAge: 60_000 },
    );
  }

  return (
    <div className="locate">
      <button type="button" onClick={locate}>
        Use my location
      </button>
      <p role="status" className="locate__message">
        {message}
      </p>
    </div>
  );
}
