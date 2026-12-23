import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import schema from '../../convex/schema';
import { modules } from './modules';

/** The least a session holds. */
const SESSION = {
  secretHash: 'a hash',
  state: { stage: 'preparing' },
  sample: false,
  expiresAt: 100,
} as const;

/** Every field a person's words or a session's details may be kept in, table by table. */
const FIELDS = {
  sessions: ['company', 'expiresAt', 'facts', 'jobPost', 'round', 'sample', 'secretHash', 'state'],
  questions: ['asks', 'because', 'order', 'session', 'text', 'voice'],
  answers: ['feedback', 'judgeCallsLeft', 'nudges', 'question', 'session', 'transcript'],
  spendDays: ['committedMicros', 'day', 'recentStarts'],
  spendHolds: ['answer', 'calls', 'day', 'heldMicros', 'service', 'session', 'settledMicros'],
};

describe('the tables', () => {
  it('hold these fields and no others', () => {
    const tables = Object.entries(schema.tables).map(([table, definition]) => [
      table,
      Object.keys(definition.validator.fields).sort(),
    ]);

    expect(Object.fromEntries(tables)).toEqual(FIELDS);
  });
});

describe('the sessions table', () => {
  it('finds the sessions that have run out', async () => {
    const backend = convexTest(schema, modules);

    const expired = await backend.run(async (ctx) => {
      await ctx.db.insert('sessions', SESSION);
      await ctx.db.insert('sessions', { ...SESSION, expiresAt: 300 });
      return await ctx.db
        .query('sessions')
        .withIndex('by_expires_at', (q) => q.lt('expiresAt', 200))
        .collect();
    });

    expect(expired.map((session) => session.expiresAt)).toEqual([100]);
  });

  it.each([
    { stage: 'paused' },
    { stage: 'live' },
    { stage: 'live', question: 0, step: 'thinking' },
    { stage: 'finished', question: 0, step: 'done' },
  ])('refuses the state %o', async (state) => {
    const backend = convexTest(schema, modules);

    await expect(
      backend.run(async (ctx) => {
        // @ts-expect-error the state is wrong on purpose
        await ctx.db.insert('sessions', { ...SESSION, state });
      }),
    ).rejects.toThrow();
  });
});

describe('the spending tables', () => {
  it('find a day, and the holds of a session and of an answer', async () => {
    const backend = convexTest(schema, modules);

    const found = await backend.run(async (ctx) => {
      const session = await ctx.db.insert('sessions', SESSION);
      const question = await ctx.db.insert('questions', {
        session,
        order: 0,
        text: 'A question',
        asks: [],
        because: '',
        voice: { state: 'waiting' },
      });
      const answer = await ctx.db.insert('answers', {
        session,
        question,
        transcript: '',
        nudges: [],
        judgeCallsLeft: 15,
      });
      const day = '2026-12-24';
      await ctx.db.insert('spendDays', { day, committedMicros: 30, recentStarts: [] });
      const hold = { day, service: 'text', calls: 1, heldMicros: 10 };
      await ctx.db.insert('spendHolds', hold);
      await ctx.db.insert('spendHolds', { ...hold, session });
      await ctx.db.insert('spendHolds', { ...hold, session, answer, settledMicros: 5 });
      return {
        day: await ctx.db
          .query('spendDays')
          .withIndex('by_day', (q) => q.eq('day', day))
          .unique(),
        ofSession: await ctx.db
          .query('spendHolds')
          .withIndex('by_session', (q) => q.eq('session', session).eq('service', 'text'))
          .collect(),
        ofAnswer: await ctx.db
          .query('spendHolds')
          .withIndex('by_answer', (q) => q.eq('answer', answer).eq('service', 'text'))
          .collect(),
      };
    });

    expect(found.day?.committedMicros).toBe(30);
    expect(found.ofSession).toHaveLength(2);
    expect(found.ofAnswer.map((hold) => hold.settledMicros)).toEqual([5]);
  });
});
