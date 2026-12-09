import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// One `npm test` at the root runs every package, each in the right environment.
export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'shared', include: ['shared/src/**/*.test.ts'], environment: 'node' },
      },
      {
        test: { name: 'server', include: ['server/src/**/*.test.ts'], environment: 'node' },
      },
      {
        // The Cloudflare Pages Function that forwards /api to the server.
        test: { name: 'deploy', include: ['deploy/**/*.test.ts'], environment: 'node' },
      },
      {
        plugins: [react()],
        resolve: {
          alias: {
            'virtual:pwa-register/react': fileURLToPath(
              new URL('./client/src/pwa-register.stub.ts', import.meta.url),
            ),
          },
        },
        test: {
          name: 'client',
          include: ['client/src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['client/src/test-setup.ts'],
        },
      },
    ],
  },
});
