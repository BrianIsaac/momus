import { useQuery } from 'convex/react';
import type { ReactElement } from 'react';
import { api } from '../convex/_generated/api';

/** Says whether the backend has replied. Needs a Convex provider above it. */
export function BackendStatus(): ReactElement {
  const health = useQuery(api.health.check);

  return <p>{health?.ready ? 'The backend is ready.' : 'Connecting to the backend.'}</p>;
}
