import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const SEVEN_DAYS = 7 * 24 * 60 * 60;

// The production Content-Security-Policy, read from the same _headers file Cloudflare uses,
// so `vite preview` (and the offline and screenshot e2e runs on it) work under the real policy.
const productionCsp = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(
  readFileSync(new URL('./public/_headers', import.meta.url), 'utf8'),
)?.[1];

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Ask before switching to a new version (UpdatePrompt), never reload under the user.
      registerType: 'prompt',
      // UpdatePrompt registers the worker itself, through virtual:pwa-register/react.
      injectRegister: false,
      // No service worker in `npm run dev`, so development always runs the latest code.
      devOptions: { enabled: false },
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Skate Spot Finder',
        short_name: 'Skate Spots',
        description: 'Skate spots near you, with a live "should I skate?" score from the weather.',
        start_url: '/',
        display: 'standalone',
        theme_color: '#1d3557',
        background_color: '#ffffff',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // The app shell: everything Vite builds, with hashed names, so updates are exact.
        globPatterns: ['**/*.{html,js,css,svg,png}'],
        // On the very first install, take control of the open page straight away, so tiles seen
        // on the first visit are cached. Updates still wait for Reload (no skipWaiting).
        clientsClaim: true,
        navigateFallback: '/index.html',
        // API data is never cached here: it comes from the persisted query cache instead
        // (client/src/queryCache.ts), so there's one place data lives offline.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Map tiles you've already seen, so the map still shows offline. Only viewed tiles
            // are cached (no prefetching), which OSM's tile usage policy allows.
            urlPattern: ({ url }) => url.origin === 'https://tile.openstreetmap.org',
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: SEVEN_DAYS },
              // Only real (CORS) responses: see crossOrigin on the TileLayer in MapView.
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    // The browser only ever talks to our own origin; the server proxies upstream APIs.
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
  preview: {
    headers: productionCsp ? { 'Content-Security-Policy': productionCsp } : {},
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
