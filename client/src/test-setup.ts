import '@testing-library/jest-dom/vitest';
import { onlineManager } from '@tanstack/react-query';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
  // onlineManager is global: a test that goes offline (even one that fails) mustn't leave the
  // next test offline.
  onlineManager.setOnline(true);
});
