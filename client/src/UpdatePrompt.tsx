import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useOnline } from './online';

interface UpdatePromptProps {
  /** Called after "Not now" removes the bar, so focus can go somewhere sensible. */
  onDismiss: () => void;
}

/**
 * Registers the service worker and reports on it: once, when the app is ready to work offline,
 * and when a new version is waiting. A new version is only switched to when the user chooses
 * Reload, so a page never reloads while someone is typing a note. Also announces going offline
 * and back online. Focus is never moved here.
 *
 * The bar sits in the page flow under the toolbar, not floating over it, so it never covers
 * the list or a focused control, and its place in the tab order matches what's on screen.
 */
export function UpdatePrompt({ onDismiss }: UpdatePromptProps) {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();
  const online = useOnline();
  // One event at a time, replacing the last, so old news isn't read out again.
  const [announcement, setAnnouncement] = useState('');
  const [wasOnline, setWasOnline] = useState(online);
  const [hadRefresh, setHadRefresh] = useState(needRefresh);

  // Announce changes only, not the state on load. (Setting state while rendering is React's
  // pattern for "adjust state when something changes", without an extra effect pass.)
  if (online !== wasOnline) {
    setWasOnline(online);
    setAnnouncement(online ? 'Back online.' : "You're offline.");
  }
  if (needRefresh !== hadRefresh) {
    setHadRefresh(needRefresh);
    if (needRefresh) setAnnouncement('A new version is available. Reload is under the toolbar.');
  }
  if (offlineReady) {
    // A one-off: say it, then forget it, so it isn't repeated with later messages.
    setOfflineReady(false);
    setAnnouncement('Ready to work offline.');
  }

  return (
    <>
      {/* Always mounted, so changes are announced; the bar below is the visible part. */}
      <p role="status" className="visually-hidden">
        {announcement}
      </p>
      {needRefresh && (
        <section className="update-bar" aria-label="App update">
          {/* Hidden from screen readers: the status above has already said it. */}
          <span aria-hidden="true">A new version is available.</span>
          <button type="button" onClick={() => void updateServiceWorker(true)}>
            Reload to update
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setNeedRefresh(false);
              onDismiss();
            }}
          >
            Not now
          </button>
        </section>
      )}
    </>
  );
}
