import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

export function renderWithQuery(ui: ReactElement) {
  // Retries off so failed requests show their error state straight away.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // A wrapper rather than wrapping `ui`, so rerender() keeps the provider.
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return render(ui, { wrapper });
}
