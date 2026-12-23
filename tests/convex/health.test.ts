import { convexTest } from 'convex-test';
import { expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { modules } from './modules';

it('replies that the backend is ready', async () => {
  const backend = convexTest(schema, modules);

  await expect(backend.query(api.health.check)).resolves.toEqual({ service: 'momus', ready: true });
});
