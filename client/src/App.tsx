import { useQuery } from '@tanstack/react-query';
import { fetchHealth } from './api';

export function App() {
  const health = useQuery({ queryKey: ['health'], queryFn: fetchHealth });

  return (
    <main>
      <h1>Skate Spot Finder</h1>
      <p role="status">
        {health.isPending && 'Checking API…'}
        {health.isError && 'API unreachable'}
        {health.isSuccess && `API: ${health.data.status}`}
      </p>
    </main>
  );
}
