import { convexTest, type TestConvex } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { SWEEP_SIZE } from '../../convex/retention';
import schema from '../../convex/schema';
import { SESSION_LIFETIME_MS } from '../../shared/interview/types';
import { modules } from './modules';

const START = Date.UTC(2026, 11, 24, 9);

let backend: TestConvex<typeof schema>;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  backend = convexTest(schema, modules);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Starts a session and fills it as a whole interview does: two questions, one with a voice file, and
 * an answer to each.
 *
 * @returns The secret of the session, and its voice file.
 */
async function fillSession(): Promise<{ secret: string; file: Id<'_storage'> }> {
  const secret = await backend.action(api.sessions.start, {});
  await backend.mutation(api.questions.writePlaceholders, { secret });
  const file = await backend.run(async (ctx) => {
    const session = await ctx.db.query('sessions').order('desc').first();
    if (!session) {
      throw new Error('No session was started.');
    }
    const questions = await ctx.db
      .query('questions')
      .withIndex('by_session', (q) => q.eq('session', session._id))
      .collect();
    for (const question of questions) {
      await ctx.db.insert('answers', {
        session: session._id,
        question: question._id,
        transcript: 'I led it.',
        nudges: [],
        judgeCallsLeft: 0,
      });
    }
    const voice = await ctx.storage.store(new Blob(['a voice']));
    if (questions[0]) {
      await ctx.db.patch(questions[0]._id, { voice: { state: 'ready', file: voice } });
    }
    return voice;
  });
  return { secret, file };
}

/** Counts everything the backend keeps about interviews. */
async function countKept() {
  return await backend.run(async (ctx) => ({
    sessions: (await ctx.db.query('sessions').collect()).length,
    questions: (await ctx.db.query('questions').collect()).length,
    answers: (await ctx.db.query('answers').collect()).length,
    files: (await ctx.db.system.query('_storage').collect()).length,
  }));
}

const NOTHING = { sessions: 0, questions: 0, answers: 0, files: 0 };
const ONE = { sessions: 1, questions: 2, answers: 2, files: 1 };

describe('end', () => {
  it('removes every row and file of the session, and nothing of another', async () => {
    const { secret } = await fillSession();
    const other = await fillSession();

    await backend.mutation(api.retention.end, { secret });

    expect(await countKept()).toEqual(ONE);
    expect(await backend.query(api.sessions.get, { secret })).toBeNull();
    expect(await backend.query(api.sessions.get, { secret: other.secret })).not.toBeNull();
  });

  it('can be asked twice, and removes nothing for a secret that opens nothing', async () => {
    const { secret } = await fillSession();

    await backend.mutation(api.retention.end, { secret: '0'.repeat(64) });
    await backend.mutation(api.retention.end, { secret: '' });
    expect(await countKept()).toEqual(ONE);

    await backend.mutation(api.retention.end, { secret });
    await backend.mutation(api.retention.end, { secret });
    expect(await countKept()).toEqual(NOTHING);
  });

  it('still removes a session whose two hours are up', async () => {
    const { secret } = await fillSession();
    vi.setSystemTime(START + SESSION_LIFETIME_MS + 1);

    await backend.mutation(api.retention.end, { secret });

    expect(await countKept()).toEqual(NOTHING);
  });

  it('removes the rest when a voice file is already gone', async () => {
    const { secret, file } = await fillSession();
    await backend.run((ctx) => ctx.storage.delete(file));

    await backend.mutation(api.retention.end, { secret });

    expect(await countKept()).toEqual(NOTHING);
  });
});

describe('sweep', () => {
  it('removes an abandoned session once its two hours are up, and not before', async () => {
    await fillSession();

    vi.setSystemTime(START + SESSION_LIFETIME_MS - 1);
    await backend.mutation(internal.retention.sweep, {});
    expect(await countKept()).toEqual(ONE);

    vi.setSystemTime(START + SESSION_LIFETIME_MS);
    await backend.mutation(internal.retention.sweep, {});
    expect(await countKept()).toEqual(NOTHING);
  });

  it('leaves a session that is still going', async () => {
    await fillSession();
    vi.setSystemTime(START + SESSION_LIFETIME_MS);
    const { secret } = await fillSession();

    await backend.mutation(internal.retention.sweep, {});

    expect(await countKept()).toEqual(ONE);
    expect(await backend.query(api.sessions.get, { secret })).not.toBeNull();
  });

  it('goes on by itself when there are more than it removes at a time', async () => {
    // Written as rows, because only so many sessions may be started in an hour.
    await backend.run(async (ctx) => {
      for (let count = 0; count <= SWEEP_SIZE; count += 1) {
        await ctx.db.insert('sessions', {
          secretHash: `made up ${count}`,
          state: { stage: 'preparing' },
          sample: false,
          expiresAt: START + SESSION_LIFETIME_MS,
        });
      }
    });
    vi.setSystemTime(START + SESSION_LIFETIME_MS);

    await backend.mutation(internal.retention.sweep, {});
    expect((await countKept()).sessions).toBe(1);

    await backend.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await countKept()).toEqual(NOTHING);
  });
});
