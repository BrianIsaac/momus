import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import schema from '../../convex/schema';
import { modules } from './modules';

describe('the sessions table', () => {
  it('finds the sessions that have expired', async () => {
    const backend = convexTest(schema, modules);

    const expired = await backend.run(async (ctx) => {
      await ctx.db.insert('sessions', { phase: 'live', expiresAt: 100 });
      await ctx.db.insert('sessions', { phase: 'preparing', expiresAt: 300 });
      return await ctx.db
        .query('sessions')
        .withIndex('by_expires_at', (q) => q.lt('expiresAt', 200))
        .collect();
    });

    expect(expired.map((session) => session.phase)).toEqual(['live']);
  });

  it('refuses a phase it does not know', async () => {
    const backend = convexTest(schema, modules);

    await expect(
      backend.run(async (ctx) => {
        // @ts-expect-error the phase is wrong on purpose
        await ctx.db.insert('sessions', { phase: 'paused', expiresAt: 100 });
      }),
    ).rejects.toThrow();
  });
});
