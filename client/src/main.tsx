import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { onlineManager } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import { App } from './App';
import { afterRestore, browserStorage, createQueryClient, persistOptions } from './queryCache';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');

// TanStack Query assumes it starts online and only listens for online/offline events, so a page
// opened with no connection would never know. Start from the browser's own answer.
onlineManager.setOnline(navigator.onLine);

const queryClient = createQueryClient();

createRoot(rootElement).render(
  <StrictMode>
    {/* Restores spots and weather saved from earlier visits, so the app works offline. */}
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions(browserStorage())}
      onSuccess={() => void afterRestore(queryClient)}
    >
      <App />
    </PersistQueryClientProvider>
  </StrictMode>,
);
