// Stand-in for vite-plugin-pwa's `virtual:pwa-register/react`, which only exists in a Vite
// build with the plugin. vitest.config.ts aliases the import here; tests override it.
export function useRegisterSW() {
  return {
    needRefresh: [false, () => undefined] as const,
    offlineReady: [false, () => undefined] as const,
    updateServiceWorker: async () => undefined,
  };
}
