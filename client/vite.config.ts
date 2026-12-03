import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // The browser only ever talks to our own origin; the server proxies upstream APIs.
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
