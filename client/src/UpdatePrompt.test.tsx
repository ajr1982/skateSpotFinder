import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { UpdatePrompt } from './UpdatePrompt';

// The real hook comes from vite-plugin-pwa's virtual module, which only exists in a Vite build.
// This one keeps real React state, like the real one, starting from `sw`.
const sw = vi.hoisted(() => ({
  needRefresh: false,
  offlineReady: false,
  updateServiceWorker: vi.fn(),
  showUpdate: undefined as undefined | (() => void),
}));
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => {
    const needRefresh = useState(sw.needRefresh);
    const offlineReady = useState(sw.offlineReady);
    sw.showUpdate = () => needRefresh[1](true);
    return { needRefresh, offlineReady, updateServiceWorker: sw.updateServiceWorker };
  },
}));

describe('UpdatePrompt', () => {
  afterEach(() => {
    sw.needRefresh = false;
    sw.offlineReady = false;
    sw.updateServiceWorker.mockClear();
    onlineManager.setOnline(true);
  });

  it('offers a new version, and only reloads when asked', () => {
    sw.needRefresh = true;
    render(<UpdatePrompt onDismiss={vi.fn()} />);

    expect(screen.getByRole('region', { name: 'App update' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
  });

  it('hides the bar on "Not now" and lets the app move focus', () => {
    sw.needRefresh = true;
    const onDismiss = vi.fn();
    render(<UpdatePrompt onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(screen.queryByRole('region', { name: 'App update' })).not.toBeInTheDocument();
    expect(onDismiss).toHaveBeenCalled();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
  });

  it('announces one thing at a time, without repeating old news', () => {
    sw.offlineReady = true;
    render(<UpdatePrompt onDismiss={vi.fn()} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/^Ready to work offline\.$/);

    act(() => onlineManager.setOnline(false));
    expect(status).toHaveTextContent(/^You're offline\.$/);

    act(() => onlineManager.setOnline(true));
    expect(status).toHaveTextContent(/^Back online\.$/);

    act(() => sw.showUpdate?.());
    expect(status).toHaveTextContent(
      /^A new version is available\. Reload is under the toolbar\.$/,
    );
  });

  it("doesn't announce the connection on load", () => {
    render(<UpdatePrompt onDismiss={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
