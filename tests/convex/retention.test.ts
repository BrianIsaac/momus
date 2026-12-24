import { convexTest, type TestConvex } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { SWEEP_SIZE } from '../../convex/retention';
import schema from '../../convex/schema';
import { SESSION_LIFETIME_MS } from '../../shared/interview/types';
import type { Price, Service } from '../../shared/spend/prices';
import { modules } from './modules';

/** Made-up prices, so that these tests hold whatever the real ones become. */
const { PRICES } = vi.hoisted(() => {
  const source = { page: 'https://example.com/pricing', readOn: '2026-12-24' };
  const text: Price = { rates: { outputToken: { micros: 1, per: 1 } }, source };
  const PRICES: Partial<Record<Service, Price>> = {
    hedra_judge: text,
    firecrawl_scrape: { rates: { credit: { micros: 100, per: 1 } }, source },
  };
  return { PRICES };
});
vi.mock('../../shared/spend/prices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PRICES,
}));

const START = Date.UTC(2026, 11, 24, 9);
const MINUTE = 60 * 1000;

let backend: TestConvex<typeof schema>;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
  backend = convexTest(schema, modules);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/**
 * Starts a session and fills it as a whole interview does: two questions, one with a voice file, and
 * an answer to each.
 *
 * @returns The secret of the session, and its voice file.
 */
async function fillSession(): Promise<{ secret: string; file: Id<'_storage'> }> {
  const secret = await backend.action(api.sessions.start, { microphone: true });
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

describe('what a session had set aside', () => {
  /** The most one call can cost here, in millionths of a dollar. The cap is 10,000 of them. */
  const WORST = 100;

  /**
   * Sets aside three calls for an answer of the newest session.
   *
   * @returns The answer.
   */
  async function setAside(): Promise<Id<'answers'>> {
    const answer = await backend.run(async (ctx) => {
      const newest = await ctx.db.query('answers').order('desc').first();
      if (!newest) {
        throw new Error('No session was filled.');
      }
      return newest._id;
    });
    await backend.mutation(internal.spend.reserve, {
      service: 'hedra_judge',
      answer,
      worst: { outputToken: WORST },
      calls: 3,
    });
    return answer;
  }

  /**
   * Starts one of the calls that were set aside.
   *
   * @param answer - The answer they are for.
   * @returns A function that writes down what the call cost.
   */
  async function startCall(answer: Id<'answers'>): Promise<(cost: number) => Promise<null>> {
    const ticket = await backend.mutation(internal.spend.startHeldCall, {
      service: 'hedra_judge',
      answer,
    });
    return async (cost) =>
      await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: cost } });
  }

  /** Reads the total of each day, and what the holds that are left say of whom they are for. */
  async function readSpend() {
    return await backend.run(async (ctx) => ({
      days: Object.fromEntries(
        (await ctx.db.query('spendDays').collect()).map(({ day, committedMicros }) => [
          day,
          committedMicros,
        ]),
      ),
      holds: (await ctx.db.query('spendHolds').collect()).map(({ session, answer }) =>
        session || answer ? 'names somebody' : 'names nobody',
      ),
    }));
  }

  it('gives the room back when no call was made, and leaves what others set aside', async () => {
    await fillSession();
    await setAside();
    const { secret } = await fillSession();
    await setAside();
    expect((await readSpend()).days).toEqual({ '2026-12-24': 6 * WORST });

    await backend.mutation(api.retention.end, { secret });

    expect(await readSpend()).toEqual({
      days: { '2026-12-24': 3 * WORST },
      holds: ['names somebody'],
    });
  });

  it('counts a dearer call that was under way, on the day it was made', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 24, 23, 59));
    const { secret } = await fillSession();
    const finish = await startCall(await setAside());

    await backend.mutation(api.retention.end, { secret });
    expect(await countKept()).toEqual(NOTHING);
    expect(await readSpend()).toEqual({ days: { '2026-12-24': WORST }, holds: ['names nobody'] });

    vi.setSystemTime(Date.UTC(2026, 11, 25, 0, 1));
    await finish(5000);
    expect(await readSpend()).toEqual({ days: { '2026-12-24': 5000 }, holds: [] });
  });

  it('goes with an abandoned session, and no row is left for a call that never ends', async () => {
    await fillSession();
    const answer = await setAside();
    const { file } = await fillSession();
    await setAside();
    vi.setSystemTime(START + SESSION_LIFETIME_MS - MINUTE);
    await startCall(answer);
    const finish = await startCall(answer);
    vi.setSystemTime(START + SESSION_LIFETIME_MS + MINUTE);

    await backend.mutation(internal.retention.sweep, {});
    expect(await countKept()).toEqual(NOTHING);
    expect(await backend.run((ctx) => ctx.db.system.get(file))).toBeNull();
    expect(await readSpend()).toEqual({
      days: { '2026-12-24': 2 * WORST },
      holds: ['names nobody'],
    });

    await finish(5000);
    vi.advanceTimersByTime(61 * MINUTE);
    await backend.finishInProgressScheduledFunctions();
    expect(await readSpend()).toEqual({ days: { '2026-12-24': WORST + 5000 }, holds: [] });
  });

  it('is given back once when the session is deleted twice', async () => {
    const { secret } = await fillSession();
    const answer = await setAside();
    await (await startCall(answer))(30);
    const finish = await startCall(answer);

    await backend.mutation(api.retention.end, { secret });
    await backend.mutation(api.retention.end, { secret });
    expect(await readSpend()).toEqual({
      days: { '2026-12-24': 30 + WORST },
      holds: ['names nobody'],
    });

    await finish(5000);
    await backend.mutation(api.retention.end, { secret });
    expect(await readSpend()).toEqual({ days: { '2026-12-24': 5030 }, holds: [] });
  });

  it('goes for a call that belongs to no answer as well', async () => {
    const { secret } = await fillSession();
    const session = await backend.run(async (ctx) => (await ctx.db.query('sessions').first())?._id);
    const ticket = await backend.mutation(internal.spend.startCall, {
      service: 'firecrawl_scrape',
      session,
      worst: { credit: 1 },
    });

    await backend.mutation(api.retention.end, { secret });
    expect(await readSpend()).toEqual({ days: { '2026-12-24': 100 }, holds: ['names nobody'] });

    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { credit: 1 } });
    expect(await readSpend()).toEqual({ days: { '2026-12-24': 100 }, holds: [] });
  });
});
