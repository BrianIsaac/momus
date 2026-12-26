import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { heldCall, paidCall } from '../../../convex/lib/paidCall';
import schema from '../../../convex/schema';
import { removeHolds } from '../../../convex/spend';
import type { Price, Service } from '../../../shared/spend/prices';
import { modules } from '../modules';

/** Made-up prices, so that these tests hold whatever the real ones become. */
vi.mock('../../../shared/spend/prices', async (importOriginal) => {
  const source = { page: 'https://example.com/pricing', readOn: '2026-12-24' };
  const text: Price = { rates: { outputToken: { micros: 1, per: 1 } }, source };
  const PRICES: Record<Service, Price | null> = {
    hedra_questions: null,
    hedra_judge: text,
    hedra_feedback: text,
    hedra_speech: null,
    assemblyai_transcription: null,
    firecrawl_scrape: null,
    nothing: { rates: {}, source: null },
  };
  return { ...(await importOriginal<object>()), PRICES };
});

type Backend = Awaited<ReturnType<typeof openBackend>>['backend'];

/** Opens a backend that holds one session with one answer. */
async function openBackend() {
  const backend = convexTest(schema, modules);
  const answer = await backend.run(async (ctx) => {
    const session = await ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + 60_000,
    });
    const question = await ctx.db.insert('questions', {
      session,
      order: 0,
      text: 'A question',
      asks: [],
      because: '',
      voice: { state: 'waiting' },
    });
    return await ctx.db.insert('answers', {
      session,
      question,
      transcript: '',
      nudges: [],
      judgeCallsLeft: 15,
    });
  });
  return { backend, answer };
}

/**
 * Orders feedback that costs at most 100 millionths of a dollar.
 *
 * @param answer - The answer it is for.
 */
function orderFeedback(answer: Id<'answers'>) {
  return { service: 'hedra_feedback', answer, worst: { outputToken: 100 } } as const;
}

/**
 * Reads what has been committed, over every day.
 *
 * @param backend - Where to read.
 */
async function readCommitted(backend: Backend): Promise<number> {
  const days = await backend.run((ctx) => ctx.db.query('spendDays').collect());
  return days.reduce((total, day) => total + day.committedMicros, 0);
}

beforeEach(() => {
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** What a person reads when no cap is set. */
const NO_CAP =
  'momus cannot use its paid services, because the most it may spend in a day has not been set.';

describe('paidCall', () => {
  it('holds the worst case, calls, and settles at the true cost', async () => {
    const { backend, answer } = await openBackend();
    const seen: number[] = [];

    const reply = await backend.action((ctx) =>
      paidCall(ctx, orderFeedback(answer), async (spent) => {
        seen.push(await readCommitted(backend));
        spent({ outputToken: 30 });
        return 'the reply';
      }),
    );

    expect(reply).toBe('the reply');
    expect(seen).toEqual([100]);
    expect(await readCommitted(backend)).toBe(30);
  });

  it('makes no call when there is no room', async () => {
    const { backend, answer } = await openBackend();
    const call = vi.fn(async () => 'the reply');
    const order = { ...orderFeedback(answer), worst: { outputToken: 10_001 } };

    await expect(backend.action((ctx) => paidCall(ctx, order, call))).rejects.toThrow(
      'momus has reached what it may spend today.',
    );

    expect(call).not.toHaveBeenCalled();
  });

  it('makes no call when no cap is set', async () => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    const { backend, answer } = await openBackend();
    const call = vi.fn(async () => 'the reply');

    await expect(
      backend.action((ctx) => paidCall(ctx, orderFeedback(answer), call)),
    ).rejects.toThrow(NO_CAP);

    expect(call).not.toHaveBeenCalled();
  });

  it.each([0, 12])('settles a failed call at the %i it cost', async (outputToken) => {
    const { backend, answer } = await openBackend();

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async (spent) => {
          spent({ outputToken });
          throw new Error('The provider said no.');
        }),
      ),
    ).rejects.toThrow('The provider said no.');

    expect(await readCommitted(backend)).toBe(outputToken);
  });

  it('keeps the whole hold when a failed call does not say what it cost', async () => {
    const { backend, answer } = await openBackend();

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async () => {
          throw new Error('The provider went quiet.');
        }),
      ),
    ).rejects.toThrow('The provider went quiet.');

    expect(await readCommitted(backend)).toBe(100);
  });

  it('keeps the whole hold when a call that worked does not say what it cost', async () => {
    const { backend, answer } = await openBackend();

    await backend.action((ctx) => paidCall(ctx, orderFeedback(answer), async () => 'the reply'));

    expect(await readCommitted(backend)).toBe(100);
  });

  it('gives the reply that was paid for even when it cannot be settled', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { backend, answer } = await openBackend();

    const reply = await backend.action((ctx) =>
      paidCall(ctx, orderFeedback(answer), async (spent) => {
        spent({ second: 5 });
        return 'the reply';
      }),
    );

    expect(reply).toBe('the reply');
    expect(await readCommitted(backend)).toBe(100);
    expect(log.mock.calls).toEqual([['A paid call was not settled, so it counts in full.']]);
  });

  it('never passes the cap when many calls are made at once', async () => {
    const { backend } = await openBackend();
    const { answers } = await backend.run(async (ctx) => {
      const [first] = await ctx.db.query('answers').collect();
      const { _id, _creationTime, ...row } = first ?? expect.fail('there is no answer');
      return {
        answers: await Promise.all(Array.from({ length: 30 }, () => ctx.db.insert('answers', row))),
      };
    });
    let underWay = 0;
    let most = 0;

    const calls = await Promise.allSettled(
      answers.map((answer) =>
        backend.action((ctx) =>
          paidCall(ctx, { ...orderFeedback(answer), worst: { outputToken: 900 } }, async () => {
            underWay += 900;
            most = Math.max(most, underWay);
          }),
        ),
      ),
    );

    expect(calls.filter(({ status }) => status === 'fulfilled')).toHaveLength(11);
    expect(most).toBe(9900);
  });

  it('proves a failure with the service that costs nothing', async () => {
    const { backend } = await openBackend();

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, { service: 'nothing', worst: {} }, async () => {
          throw new Error('Bound to fail.');
        }),
      ),
    ).rejects.toThrow('Bound to fail.');

    expect(await readCommitted(backend)).toBe(0);
  });
});

describe('heldCall', () => {
  it('makes the calls of one hold and no more, and leaves the day alone', async () => {
    const { backend, answer } = await openBackend();
    const judge = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.reserve, {
      ...judge,
      worst: { outputToken: 100 },
      calls: 2,
    });
    const call = vi.fn(async () => 'a quote');
    const ask = () => backend.action((ctx) => heldCall(ctx, judge, call));

    await expect(ask()).resolves.toBe('a quote');
    await expect(ask()).resolves.toBe('a quote');
    await expect(ask()).rejects.toThrow('This interview has used all it may');

    expect(call).toHaveBeenCalledTimes(2);
    expect(await readCommitted(backend)).toBe(200);
  });

  it('settles the hold once every call it covers has said what it cost', async () => {
    const { backend, answer } = await openBackend();
    const judge = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.reserve, {
      ...judge,
      worst: { outputToken: 100 },
      calls: 2,
    });

    for (const outputToken of [4, 6]) {
      await backend.action((ctx) => heldCall(ctx, judge, async (spent) => spent({ outputToken })));
    }

    expect(await readCommitted(backend)).toBe(10);
  });

  it('makes no call once the cap is taken away or the session is over', async () => {
    const { backend, answer } = await openBackend();
    const judge = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.reserve, {
      ...judge,
      worst: { outputToken: 100 },
      calls: 15,
    });
    const call = vi.fn(async () => 'a quote');
    const ask = () => backend.action((ctx) => heldCall(ctx, judge, call));

    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    await expect(ask()).rejects.toThrow(NO_CAP);
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '0.1');
    await expect(ask()).rejects.toThrow('momus has reached what it may spend today.');
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
    await backend.run(async (ctx) => {
      const session = await ctx.db.query('sessions').unique();
      await ctx.db.delete(session?._id ?? expect.fail('there is no session'));
    });
    await expect(ask()).rejects.toThrow('This interview has ended or its two hours are up.');

    expect(call).not.toHaveBeenCalled();
  });

  it('counts what a call cost when the interview was ended while it was under way', async () => {
    const { backend, answer } = await openBackend();
    const judge = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.reserve, {
      ...judge,
      worst: { outputToken: 100 },
      calls: 15,
    });

    await backend.action((ctx) =>
      heldCall(ctx, judge, async (spent) => {
        await backend.run(async (inner) => {
          const session = await inner.db.query('sessions').unique();
          const { _id } = session ?? expect.fail('there is no session');
          await removeHolds(inner, _id);
          await inner.db.delete(_id);
        });
        expect(await readCommitted(backend)).toBe(100);
        spent({ outputToken: 5000 });
      }),
    );

    expect(await readCommitted(backend)).toBe(5000);
    expect(await backend.run((ctx) => ctx.db.query('spendHolds').collect())).toEqual([]);
  });

  it('makes no call without a hold', async () => {
    const { backend, answer } = await openBackend();
    const call = vi.fn(async () => 'a quote');

    await expect(
      backend.action((ctx) => heldCall(ctx, { service: 'hedra_judge', answer }, call)),
    ).rejects.toThrow('This interview has used all it may');

    expect(call).not.toHaveBeenCalled();
  });
});

describe('a failed call', () => {
  const WORDS = 'Bronagh Example of 14 Acacia Avenue cut the bill';
  const send = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
    vi.stubGlobal(
      'fetch',
      send.mockReset().mockImplementation(async () => new Response('{}')),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * Reads the holds that are not settled.
   *
   * @param backend - Where to read.
   */
  async function readOpenHolds(backend: Backend) {
    const holds = await backend.run((ctx) => ctx.db.query('spendHolds').collect());
    return holds.filter(({ settledMicros }) => settledMicros === undefined);
  }

  it('is reported once, after it is settled, and fails as it did', async () => {
    const { backend, answer } = await openBackend();
    const failure = new Error(WORDS);
    const committed: number[] = [];
    send.mockImplementation(async () => {
      committed.push(await readCommitted(backend));
      return new Response('{}');
    });

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async (spent) => {
          spent({ outputToken: 12 });
          throw failure;
        }),
      ),
    ).rejects.toBe(failure);

    expect(committed).toEqual([12]);
    const report = String(send.mock.calls[0]?.[1]?.body);
    expect(report).toContain('"transaction":"hedra_feedback"');
    expect(report).not.toMatch(/Bronagh|Acacia|bill/);
  });

  it('is reported once when it is one of several that were held', async () => {
    const { backend, answer } = await openBackend();
    const judge = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.reserve, {
      ...judge,
      worst: { outputToken: 100 },
      calls: 2,
    });

    await backend.action((ctx) => heldCall(ctx, judge, async (spent) => spent({ outputToken: 1 })));
    await expect(
      backend.action((ctx) =>
        heldCall(ctx, judge, async (spent) => {
          spent({ outputToken: 2 });
          throw new Error(WORDS);
        }),
      ),
    ).rejects.toThrow(WORDS);

    expect(send).toHaveBeenCalledOnce();
    expect(String(send.mock.calls[0]?.[1]?.body)).toContain('"transaction":"hedra_judge"');
    expect(await readOpenHolds(backend)).toEqual([]);
    expect(await readCommitted(backend)).toBe(3);
  });

  it.each([
    ['is down', async () => Promise.reject(new TypeError('No network.'))],
    ['refuses the report', async () => new Response('', { status: 500 })],
    [
      'fails at once',
      () => {
        throw new Error('No fetch.');
      },
    ],
  ])('is settled and fails as it did when Sentry %s', async (_what, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { backend, answer } = await openBackend();
    send.mockImplementation(reply);

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async (spent) => {
          spent({ outputToken: 12 });
          throw new Error('The provider said no.');
        }),
      ),
    ).rejects.toThrow('The provider said no.');

    expect(send).toHaveBeenCalledOnce();
    expect(await readOpenHolds(backend)).toEqual([]);
    expect(await readCommitted(backend)).toBe(12);
  });

  it('is settled, reported nowhere and fails as it did when no address is set', async () => {
    vi.stubEnv('SENTRY_DSN', '');
    const { backend, answer } = await openBackend();

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async (spent) => {
          spent({ outputToken: 12 });
          throw new Error('The provider said no.');
        }),
      ),
    ).rejects.toThrow('The provider said no.');

    expect(send).not.toHaveBeenCalled();
    expect(await readOpenHolds(backend)).toEqual([]);
    expect(await readCommitted(backend)).toBe(12);
  });

  it('is settled and reported also when its session was deleted while it was under way', async () => {
    const { backend, answer } = await openBackend();

    await expect(
      backend.action((ctx) =>
        paidCall(ctx, orderFeedback(answer), async (spent) => {
          await backend.run(async (inner) => {
            const session = await inner.db.query('sessions').unique();
            const { _id } = session ?? expect.fail('there is no session');
            await removeHolds(inner, _id);
            await inner.db.delete(_id);
          });
          spent({ outputToken: 500 });
          throw new Error('The provider said no.');
        }),
      ),
    ).rejects.toThrow('The provider said no.');

    expect(send).toHaveBeenCalledOnce();
    expect(await backend.run((ctx) => ctx.db.query('spendHolds').collect())).toEqual([]);
    expect(await readCommitted(backend)).toBe(500);
  });

  it('is not what a call that worked or was refused is taken for', async () => {
    const { backend, answer } = await openBackend();
    const dear = { ...orderFeedback(answer), worst: { outputToken: 10_001 } };

    await backend.action((ctx) => paidCall(ctx, orderFeedback(answer), async () => 'the reply'));
    await expect(backend.action((ctx) => paidCall(ctx, dear, async () => ''))).rejects.toThrow();
    await expect(
      backend.action((ctx) => heldCall(ctx, { service: 'hedra_judge', answer }, async () => '')),
    ).rejects.toThrow();

    expect(send).not.toHaveBeenCalled();
  });
});
