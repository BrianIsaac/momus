import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import * as spend from '../../convex/spend';
import type { Amounts, Price, Service } from '../../shared/spend/prices';
import { modules } from './modules';

/** Made-up prices, so that these tests hold whatever the real ones become. */
const { PRICES } = vi.hoisted(() => {
  const source = { page: 'https://example.com/pricing', readOn: '2026-12-24' };
  const text: Price = { rates: { outputToken: { micros: 1, per: 1 } }, source };
  const PRICES: Record<Service, Price | null> = {
    hedra_questions: { ...text, model: 'made-up-model' },
    hedra_judge: text,
    hedra_feedback: text,
    hedra_speech: { rates: { character: { micros: 1, per: 1 } }, source },
    assemblyai_transcription: { rates: { second: { micros: 10, per: 1 } }, source },
    firecrawl_scrape: { rates: { credit: { micros: 100, per: 1 } }, source },
    nothing: { rates: {}, source: null },
  };
  return { PRICES };
});
vi.mock('../../shared/spend/prices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PRICES,
}));

type Backend = ReturnType<typeof openBackend>;

/** One made-up cent, in millionths of a dollar. */
const CENT = 10_000;
const NOON = Date.parse('2026-12-24T12:00:00Z');
const FULL =
  'momus has reached what it may spend today. Try again after 00:00 UTC, which is 08:00 in Singapore.';
const USED_UP = 'This interview has used all it may of one of its services.';
const ENDED = 'This interview has ended or its two hours are up.';
const NO_CAP =
  'momus cannot use its paid services, because the most it may spend in a day has not been set.';
const NO_PRICE = 'momus cannot use one of its services, because it has no price for it.';

/** Opens an empty backend. */
function openBackend() {
  return convexTest(schema, modules);
}

/**
 * Adds a session.
 *
 * @param backend - Where to add it.
 * @param lastsMs - How long it can be opened for.
 */
async function addSession(backend: Backend, lastsMs = 60_000): Promise<Id<'sessions'>> {
  return await backend.run((ctx) =>
    ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + lastsMs,
    }),
  );
}

/**
 * Adds an answer.
 *
 * @param backend - Where to add it.
 * @param given - The session it belongs to, or nothing for a new one.
 */
async function addAnswer(backend: Backend, given?: Id<'sessions'>): Promise<Id<'answers'>> {
  const session = given ?? (await addSession(backend));
  return await backend.run(async (ctx) => {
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
}

/**
 * Holds calls of the nudge engine for a new answer.
 *
 * @param backend - Where to hold them.
 * @param calls - How many.
 * @param outputToken - The most each can use, which is also its worst case in millionths of a dollar.
 * @param session - The session of the answer, or nothing for a new one.
 * @returns The answer.
 */
async function holdJudge(
  backend: Backend,
  calls: number,
  outputToken: number,
  session?: Id<'sessions'>,
) {
  const answer = await addAnswer(backend, session);
  await backend.mutation(internal.spend.reserve, {
    service: 'hedra_judge',
    answer,
    worst: { outputToken },
    calls,
  });
  return answer;
}

/**
 * Reads what a day has committed.
 *
 * @param backend - Where to read.
 * @param day - The day.
 */
async function readCommitted(backend: Backend, day = '2026-12-24'): Promise<number | undefined> {
  const row = await backend.run((ctx) =>
    ctx.db
      .query('spendDays')
      .withIndex('by_day', (q) => q.eq('day', day))
      .unique(),
  );
  return row?.committedMicros;
}

/**
 * Starts the next judge call that was held for an answer.
 *
 * @param backend - Where it was held.
 * @param answer - The answer.
 */
async function startJudge(backend: Backend, answer: Id<'answers'>) {
  return await backend.mutation(internal.spend.startHeldCall, { service: 'hedra_judge', answer });
}

/**
 * Reads every hold there is.
 *
 * @param backend - Where to read.
 */
async function readHolds(backend: Backend) {
  return await backend.run((ctx) => ctx.db.query('spendHolds').collect());
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the cap', () => {
  it('lets the last call that fits pass and refuses the next', async () => {
    const backend = openBackend();
    await holdJudge(backend, 1, CENT - 1);
    await holdJudge(backend, 1, 1);

    await expect(holdJudge(backend, 1, 1)).rejects.toThrow(FULL);
    expect(await readCommitted(backend)).toBe(CENT);
    expect(await readHolds(backend)).toHaveLength(2);
  });

  it('refuses a call that is dearer than the room left, and still takes one that fits', async () => {
    const backend = openBackend();
    await holdJudge(backend, 1, CENT - 10);

    await expect(holdJudge(backend, 1, 11)).rejects.toThrow(FULL);
    await holdJudge(backend, 1, 10);

    expect(await readCommitted(backend)).toBe(CENT);
  });

  it('is not passed by many holds asked for at once', async () => {
    const backend = openBackend();
    const answers = await Promise.all(Array.from({ length: 40 }, () => addAnswer(backend)));

    const asked = await Promise.allSettled(
      answers.map((answer) =>
        backend.mutation(internal.spend.startCall, {
          service: 'hedra_judge',
          answer,
          worst: { outputToken: 700 },
        }),
      ),
    );

    expect(asked.filter(({ status }) => status === 'fulfilled')).toHaveLength(14);
    expect(await readCommitted(backend)).toBe(9800);
  });

  it.each([undefined, '', '  ', '0', '0.0', '-5', 'lots', '5 cents', '1e3', '0x10', 'Infinity'])(
    'refuses everything when it is set to "%s", even what is free',
    async (value) => {
      vi.stubEnv('DAILY_SPEND_CAP_CENTS', value);
      const backend = openBackend();
      const order = { service: 'nothing', worst: {} } as const;

      await expect(holdJudge(backend, 1, 1)).rejects.toMatchObject({ data: NO_CAP });
      await expect(backend.mutation(internal.spend.startCall, order)).rejects.toThrow(NO_CAP);
      await expect(backend.query(api.spend.hasRoom, { day: '2026-12-24' })).resolves.toBe(false);
      expect(await readHolds(backend)).toEqual([]);
    },
  );

  it.each([
    { value: '1', cap: 10_000 },
    { value: ' 12 ', cap: 120_000 },
    { value: '0.5', cap: 5_000 },
    { value: '0.00001', cap: null },
    { value: '9'.repeat(30), cap: null },
  ])('reads "$value" as $cap', ({ value, cap }) => {
    expect(spend.readCap(value)).toBe(cap);
  });

  it('starts every day in UTC empty, and leaves the day before as it was', async () => {
    const backend = openBackend();
    vi.setSystemTime(Date.parse('2026-12-24T23:59:00Z'));
    await holdJudge(backend, 1, CENT);
    await expect(holdJudge(backend, 1, CENT)).rejects.toThrow(FULL);

    vi.setSystemTime(Date.parse('2026-12-25T00:00:00Z'));
    await holdJudge(backend, 1, CENT);

    expect(await readCommitted(backend, '2026-12-24')).toBe(CENT);
    expect(await readCommitted(backend, '2026-12-25')).toBe(CENT);
  });
});

describe('what a hold counts for', () => {
  it('is all of it until it is settled', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 100);

    const { hold, call } = await backend.mutation(internal.spend.startHeldCall, {
      service: 'hedra_judge',
      answer,
    });
    await backend.mutation(internal.spend.finishCall, { hold, call, used: { outputToken: 3 } });

    expect(await readCommitted(backend)).toBe(1500);
    expect((await readHolds(backend))[0]?.settledMicros).toBeUndefined();
  });

  it('is the true cost once its calls are over', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 100);
    for (const outputToken of [3, 40]) {
      const ticket = await backend.mutation(internal.spend.startHeldCall, {
        service: 'hedra_judge',
        answer,
      });
      await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken } });
    }

    await backend.mutation(internal.spend.close, { service: 'hedra_judge', answer });

    expect(await readCommitted(backend)).toBe(43);
    expect(await readHolds(backend)).toMatchObject([
      { calls: 15, callsMade: 2, heldMicros: 1500, settledMicros: 43 },
    ]);
  });

  it('keeps the worst case of a call still under way when it is closed', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 100);
    const key = { service: 'hedra_judge', answer } as const;
    const ticket = await backend.mutation(internal.spend.startHeldCall, key);

    await backend.mutation(internal.spend.close, key);
    expect(await readCommitted(backend)).toBe(100);

    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: 7 } });
    expect(await readCommitted(backend)).toBe(7);
    expect((await readHolds(backend))[0]?.settledMicros).toBe(7);
  });

  it('is the same however often it is settled', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 2, 100);
    const key = { service: 'hedra_judge', answer } as const;
    const first = await backend.mutation(internal.spend.startHeldCall, key);
    await backend.mutation(internal.spend.startHeldCall, key);

    for (let time = 0; time < 3; time += 1) {
      await backend.mutation(internal.spend.finishCall, { ...first, used: { outputToken: 5 } });
      await backend.mutation(internal.spend.close, key);
    }

    expect(await readCommitted(backend)).toBe(105);
  });

  it('is more than was held when the call cost more', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 2, 100);
    const key = { service: 'hedra_judge', answer } as const;
    const ticket = await backend.mutation(internal.spend.startHeldCall, key);

    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: 150 } });
    expect(await readCommitted(backend)).toBe(250);

    await backend.mutation(internal.spend.close, key);
    expect(await readCommitted(backend)).toBe(150);
  });

  it('comes off the day it was held on', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 1, 100);
    const key = { service: 'hedra_judge', answer } as const;
    const ticket = await backend.mutation(internal.spend.startHeldCall, key);

    vi.setSystemTime(NOON + 24 * 60 * 60 * 1000);
    await holdJudge(backend, 1, 350);
    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: 1 } });

    expect(await readCommitted(backend, '2026-12-24')).toBe(1);
    expect(await readCommitted(backend, '2026-12-25')).toBe(350);
  });

  it('stays in full when what was used makes no sense', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 1, 100);
    const ticket = await backend.mutation(internal.spend.startHeldCall, {
      service: 'hedra_judge',
      answer,
    });

    await expect(
      backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: -9 } }),
    ).rejects.toThrow(RangeError);

    expect(await readCommitted(backend)).toBe(100);
  });

  it('gives no room back when the holds of a session are deleted', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 2, 100);
    const key = { service: 'hedra_judge', answer } as const;
    const ticket = await backend.mutation(internal.spend.startHeldCall, key);

    await backend.run(async (ctx) => {
      const session = (await ctx.db.get(answer))?.session;
      const holds = await ctx.db
        .query('spendHolds')
        .withIndex('by_session', (q) => q.eq('session', session))
        .collect();
      expect(holds).toHaveLength(1);
      await Promise.all(holds.map((hold) => ctx.db.delete(hold._id)));
    });
    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken: 1 } });
    await backend.mutation(internal.spend.close, key);

    expect(await readCommitted(backend)).toBe(200);
  });

  it('never lets the day fall below the true cost or rise above the cap, in any order', async () => {
    const backend = openBackend();
    // A small generator with a fixed seed, so that a failure can be seen again.
    let seed = 20261224;
    const pick = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const started: { hold: Id<'spendHolds'>; call: number; worst: number; cost: number }[] = [];
    const answers: { answer: Id<'answers'>; worst: number }[] = [];
    let refused = 0;

    for (let step = 0; step < 400; step += 1) {
      const chosen = answers[pick(Math.max(answers.length, 1))];
      const action = pick(5);
      if (action === 0 || !chosen) {
        const worst = 1 + pick(400);
        await holdJudge(backend, 1 + pick(5), worst).then(
          (answer) => answers.push({ answer, worst }),
          () => {
            refused += 1;
          },
        );
      } else if (action === 1 || action === 2) {
        await backend
          .mutation(internal.spend.startHeldCall, {
            service: 'hedra_judge',
            answer: chosen.answer,
          })
          .then(
            (ticket) => started.push({ ...ticket, worst: chosen.worst, cost: chosen.worst }),
            () => {},
          );
      } else if (action === 3 && started.length > 0) {
        const call = started[pick(started.length)];
        if (call && call.cost === call.worst) {
          call.cost = pick(call.worst + 1);
          await backend.mutation(internal.spend.finishCall, {
            hold: call.hold,
            call: call.call,
            used: { outputToken: call.cost },
          });
        }
      } else if (action === 4) {
        await backend.mutation(internal.spend.close, {
          service: 'hedra_judge',
          answer: chosen.answer,
        });
      }
      const committed = (await readCommitted(backend)) ?? 0;
      const trueCost = started.reduce((total, { cost }) => total + cost, 0);
      expect(committed).toBeGreaterThanOrEqual(trueCost);
      expect(committed).toBeLessThanOrEqual(CENT);
    }

    expect(refused).toBeGreaterThan(5);
    expect(started.length).toBeGreaterThan(50);
  });
});

describe('a hold for several calls', () => {
  it('is found again by its answer and service, beside a feedback hold on the answer', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 10);
    await backend.mutation(internal.spend.reserve, {
      service: 'hedra_feedback',
      answer,
      worst: { outputToken: 1000 },
      calls: 1,
    });

    const ticket = await backend.mutation(internal.spend.startHeldCall, {
      service: 'hedra_judge',
      answer,
    });

    const holds = await readHolds(backend);
    expect(holds.find(({ _id }) => _id === ticket.hold)).toMatchObject({
      service: 'hedra_judge',
      calls: 15,
      callsMade: 1,
      heldMicros: 150,
    });
    expect(holds.find(({ service }) => service === 'hedra_feedback')?.callsMade).toBe(0);
  });

  it('starts no more calls than it covers', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 10);
    const key = { service: 'hedra_judge', answer } as const;
    for (let call = 0; call < 15; call += 1) {
      await expect(backend.mutation(internal.spend.startHeldCall, key)).resolves.toMatchObject({
        call,
      });
    }

    await expect(backend.mutation(internal.spend.startHeldCall, key)).rejects.toThrow(USED_UP);
  });

  it('starts none once it is closed, and none without a hold', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 10);
    const key = { service: 'hedra_judge', answer } as const;
    await backend.mutation(internal.spend.close, key);

    await expect(backend.mutation(internal.spend.startHeldCall, key)).rejects.toThrow(USED_UP);
    await expect(
      backend.mutation(internal.spend.startHeldCall, { ...key, service: 'hedra_feedback' }),
    ).rejects.toThrow(USED_UP);
  });

  it.each([0, -1, 1.5, Number.NaN])('cannot cover %s calls', async (calls) => {
    const backend = openBackend();

    await expect(holdJudge(backend, calls, 10)).rejects.toThrow(RangeError);
  });
});

describe('a held call looks again', () => {
  const HOUR = 60 * 60 * 1000;
  const LATE = Date.parse('2026-12-24T23:59:00Z');
  const MIDNIGHT = Date.parse('2026-12-25T00:00:00Z');

  it.each([undefined, '', '0', 'lots'])(
    'at the cap, and is not made once that is "%s"',
    async (value) => {
      const backend = openBackend();
      const answer = await holdJudge(backend, 15, 10);
      await startJudge(backend, answer);
      vi.stubEnv('DAILY_SPEND_CAP_CENTS', value);

      await expect(startJudge(backend, answer)).rejects.toThrow(NO_CAP);

      expect(await readHolds(backend)).toMatchObject([{ callsMade: 1 }]);
    },
  );

  it('at the total of the day, and waits while that is over a cap that was lowered', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 100);
    const other = await holdJudge(backend, 1, 3500);
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '0.4999');
    await expect(startJudge(backend, answer)).rejects.toThrow(FULL);

    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '0.5');
    await startJudge(backend, answer);

    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '0.15');
    await expect(startJudge(backend, answer)).rejects.toThrow(FULL);
    await backend.mutation(internal.spend.close, { service: 'hedra_judge', answer: other });
    await startJudge(backend, answer);
  });

  it('at the session, and is not made once that has run out', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 15, 10);
    vi.setSystemTime(NOON + 59_999);
    await startJudge(backend, answer);

    vi.setSystemTime(NOON + 60_000);
    await expect(startJudge(backend, answer)).rejects.toThrow(ENDED);
    vi.setSystemTime(NOON + 72 * HOUR);
    await expect(startJudge(backend, answer)).rejects.toThrow(ENDED);
  });

  it('at the session, and is not made once that is finished', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 15, 10, session);
    await backend.run((ctx) => ctx.db.patch(session, { state: { stage: 'finished' } }));

    await expect(startJudge(backend, answer)).rejects.toThrow(ENDED);
  });

  it('at the session, and is not made once that is deleted', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 15, 10, session);
    await backend.run((ctx) => ctx.db.delete(session));

    await expect(startJudge(backend, answer)).rejects.toThrow(ENDED);
  });

  it('at the day, and is not made on a new day that others have filled', async () => {
    const backend = openBackend();
    vi.setSystemTime(LATE);
    const answer = await holdJudge(backend, 15, 600, await addSession(backend, HOUR));
    vi.setSystemTime(MIDNIGHT);
    await holdJudge(backend, 1, CENT - 100);

    await expect(startJudge(backend, answer)).rejects.toThrow(FULL);

    expect(await readCommitted(backend, '2026-12-24')).toBe(9000);
    expect(await readCommitted(backend, '2026-12-25')).toBe(CENT - 100);
    expect(await readHolds(backend)).toMatchObject([
      { day: '2026-12-24', calls: 15, callsMade: 0 },
      { day: '2026-12-25', calls: 1 },
    ]);
  });

  it('at the day, and brings what is left of its hold into the new one', async () => {
    const backend = openBackend();
    vi.setSystemTime(LATE);
    const answer = await holdJudge(backend, 15, 600, await addSession(backend, HOUR));
    const known = await startJudge(backend, answer);
    await backend.mutation(internal.spend.finishCall, { ...known, used: { outputToken: 7 } });
    const underWay = await startJudge(backend, answer);
    vi.setSystemTime(MIDNIGHT);
    await holdJudge(backend, 1, CENT - 13 * 600);

    const ticket = await startJudge(backend, answer);

    expect(ticket).toMatchObject({ call: 0 });
    expect(await readCommitted(backend, '2026-12-24')).toBe(607);
    expect(await readCommitted(backend, '2026-12-25')).toBe(CENT);
    expect(await readHolds(backend)).toMatchObject([
      { day: '2026-12-24', calls: 2, callsMade: 2, heldMicros: 1200, settledMicros: 607 },
      { day: '2026-12-25', calls: 1 },
      { day: '2026-12-25', calls: 13, callsMade: 1, heldMicros: 7800 },
    ]);

    await backend.mutation(internal.spend.finishCall, { ...underWay, used: { outputToken: 5 } });
    expect(await readCommitted(backend, '2026-12-24')).toBe(12);
    for (let call = 1; call < 13; call += 1) {
      await startJudge(backend, answer);
    }
    await expect(startJudge(backend, answer)).rejects.toThrow(USED_UP);
    expect(await readCommitted(backend, '2026-12-25')).toBe(CENT);
  });
});

describe('any sequence of holds and calls', () => {
  it('starts no call past the cap of the moment, the day or the end of a session', async () => {
    const backend = openBackend();
    // A small generator with a fixed seed, so that a failure can be seen again.
    let seed = 20261225;
    const pick = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const caps = ['1', '1', '1', '1', '0.6', '0.3', '', '0', 'lots'];
    let cap = '1';
    const sessions: { id: Id<'sessions'>; endsAt: number }[] = [];
    const held: { answer: Id<'answers'>; session: (typeof sessions)[number]; worst: number }[] = [];
    const calls: { ticket: spend.Ticket; day: string; cost: number; isOver: boolean }[] = [];
    const refused = { cap: 0, room: 0, session: 0 };
    let brought = 0;

    /** Starts a call by either route and checks the three looks by sums of this test's own. */
    const start = async (
      session: (typeof sessions)[number],
      worst: number,
      ask: () => Promise<spend.Ticket>,
    ) => {
      const day = spend.dayOf(Date.now());
      const ticket = await ask().catch((error: Error) => {
        refused.cap += error.message.includes(NO_CAP) ? 1 : 0;
        refused.room += error.message.includes(FULL) ? 1 : 0;
        refused.session += error.message.includes(ENDED) ? 1 : 0;
      });
      if (ticket) {
        calls.push({ ticket, day, cost: worst, isOver: false });
        const spent = calls.filter((call) => call.day === day).reduce((sum, c) => sum + c.cost, 0);
        expect(Number(cap)).toBeGreaterThan(0);
        expect(spent).toBeLessThanOrEqual(Number(cap) * CENT);
        expect(session.endsAt).toBeGreaterThan(Date.now());
      }
    };

    for (let step = 0; step < 2000; step += 1) {
      const session =
        sessions[sessions.length - 1 - pick(Math.min(Math.max(sessions.length, 1), 3))];
      const hold = held[held.length - 1 - pick(Math.min(Math.max(held.length, 1), 6))];
      const action = pick(20);
      if (action < 2 || !session) {
        const lasts = 60 * 60 * 1000 + pick(60 * 60 * 1000);
        sessions.push({ id: await addSession(backend, lasts), endsAt: Date.now() + lasts });
      } else if (action < 6 || !hold) {
        const worst = 1 + pick(500);
        const answer = await addAnswer(backend, session.id);
        const order = { service: 'hedra_judge', answer, worst: { outputToken: worst } } as const;
        await backend.mutation(internal.spend.reserve, { ...order, calls: 1 + pick(10) }).then(
          () => held.push({ answer, session, worst }),
          () => {},
        );
      } else if (action < 13) {
        await start(hold.session, hold.worst, async () => {
          const before = await readHolds(backend);
          const ticket = await startJudge(backend, hold.answer);
          brought += before.some(({ _id }) => _id === ticket.hold) ? 0 : 1;
          return ticket;
        });
      } else if (action < 14) {
        const worst = 1 + pick(500);
        const order = {
          service: 'hedra_feedback',
          answer: hold.answer,
          worst: { outputToken: worst },
        } as const;
        await start(hold.session, worst, () => backend.mutation(internal.spend.startCall, order));
      } else if (action < 16) {
        const call = calls[pick(Math.max(calls.length, 1))];
        if (call && !call.isOver) {
          call.isOver = true;
          call.cost = pick(call.cost + 1);
          const used = { outputToken: call.cost };
          await backend.mutation(internal.spend.finishCall, { ...call.ticket, used });
        }
      } else if (action === 16) {
        const key = { service: 'hedra_judge', answer: hold.answer } as const;
        await backend.mutation(internal.spend.close, key);
      } else if (action === 17) {
        cap = caps[pick(caps.length)] ?? '1';
        vi.stubEnv('DAILY_SPEND_CAP_CENTS', cap);
      } else if (action === 18) {
        const end = pick(12);
        if (end < 2 && session.endsAt > Date.now()) {
          session.endsAt = Date.now();
          await backend.run((ctx) =>
            end === 0
              ? ctx.db.delete(session.id)
              : ctx.db.patch(session.id, { state: { stage: 'finished' } }),
          );
        }
      } else {
        // Most of the time passes round midnight, where one day hands over to the next.
        const later = new Date(Date.now() + pick(40 * 60 * 1000));
        if (later.getUTCHours() >= 2 && later.getUTCHours() < 22) {
          later.setUTCHours(22);
        }
        vi.setSystemTime(later);
      }
    }

    // That it went everywhere it should have.
    expect(calls.length).toBeGreaterThan(100);
    expect(new Set(calls.map(({ day }) => day)).size).toBeGreaterThan(2);
    expect(brought).toBeGreaterThan(3);
    expect(Math.min(refused.cap, refused.room, refused.session)).toBeGreaterThan(5);
  }, 30_000);
});

describe('removeHolds', () => {
  const LATE = Date.parse('2026-12-24T23:59:00Z');
  const MIDNIGHT = Date.parse('2026-12-25T00:00:00Z');
  const HOUR = 60 * 60 * 1000;

  /**
   * Removes the holds of a session.
   *
   * @param backend - Where they are.
   * @param session - The session.
   * @param isDeleted - Whether the session is deleted in the same mutation.
   */
  async function remove(backend: Backend, session: Id<'sessions'>, isDeleted = false) {
    await backend.run(async (ctx) => {
      await spend.removeHolds(ctx, session);
      if (isDeleted) {
        await ctx.db.delete(session);
      }
    });
  }

  /**
   * Writes down what a call cost.
   *
   * @param backend - Where it was started.
   * @param ticket - The call.
   * @param outputToken - What it used, which is also its cost in millionths of a dollar.
   */
  async function finish(backend: Backend, ticket: spend.Ticket, outputToken: number) {
    await backend.mutation(internal.spend.finishCall, { ...ticket, used: { outputToken } });
  }

  /**
   * Starts a call that is for a session as a whole. Its worst case is 100 millionths of a dollar.
   *
   * @param backend - Where to start it.
   * @param service - The service.
   * @param session - The session.
   */
  async function startForSession(
    backend: Backend,
    service: 'hedra_questions' | 'hedra_speech' | 'firecrawl_scrape',
    session: Id<'sessions'>,
  ) {
    const orders = {
      hedra_questions: { model: 'made-up-model', worst: { outputToken: 100 } },
      hedra_speech: { worst: { character: 100 } },
      firecrawl_scrape: { worst: { credit: 1 } },
    };
    return await backend.mutation(internal.spend.startCall, {
      service,
      session,
      ...orders[service],
    });
  }

  it('gives back what was never called, keeps what was, and leaves nothing of the session', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 15, 100, session);
    const known = await startJudge(backend, answer);
    await finish(backend, known, 7);
    const underWay = await startJudge(backend, answer);
    // The three services that are for a session as a whole, so that their holds name no answer.
    const written = await startForSession(backend, 'hedra_questions', session);
    await finish(backend, written, 9);
    const spoken = await startForSession(backend, 'hedra_speech', session);
    const link = await startForSession(backend, 'firecrawl_scrape', session);
    const other = await holdJudge(backend, 1, 50);

    await remove(backend, session, true);

    expect(await readCommitted(backend)).toBe(7 + 100 + 9 + 100 + 100 + 50);
    const holds = await readHolds(backend);
    expect(holds.map(({ service, settledMicros }) => [service, settledMicros])).toEqual([
      ['hedra_judge', 107],
      ['hedra_speech', 100],
      ['firecrawl_scrape', 100],
      ['hedra_judge', undefined],
    ]);
    for (const left of holds.slice(0, 3)) {
      expect(left).not.toHaveProperty('session');
      expect(left).not.toHaveProperty('answer');
    }
    expect(holds[3]).toMatchObject({ answer: other });
    await expect(startJudge(backend, answer)).rejects.toThrow(USED_UP);

    await finish(backend, underWay, 1);
    await backend.mutation(internal.spend.finishCall, { ...spoken, used: { character: 300 } });
    await backend.mutation(internal.spend.finishCall, { ...link, used: { credit: 1 } });
    expect(await readCommitted(backend)).toBe(7 + 1 + 9 + 300 + 100 + 50);
    expect(await readHolds(backend)).toMatchObject([{ answer: other }]);
  });

  it.each([
    { what: 'the holds are', isDeleted: false },
    { what: 'the session itself is', isDeleted: true },
  ])(
    'does not let the wallet pay past the cap for a dearer call that ends after $what gone',
    async ({ isDeleted }) => {
      const backend = openBackend();
      const session = await addSession(backend);
      const ticket = await startJudge(backend, await holdJudge(backend, 1, 100, session));
      await remove(backend, session, isDeleted);
      expect(await readCommitted(backend)).toBe(100);

      await finish(backend, ticket, 5000);

      expect(await readCommitted(backend)).toBe(5000);
      expect(await readHolds(backend)).toEqual([]);
      await expect(holdJudge(backend, 1, CENT - 4999)).rejects.toThrow(FULL);
      await holdJudge(backend, 1, CENT - 5000);
    },
  );

  it('does not keep the next person out for calls that were never started', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 10, CENT / 10, session);
    await expect(holdJudge(backend, 1, 1)).rejects.toThrow(FULL);

    await remove(backend, session);

    expect(await readCommitted(backend)).toBe(0);
    expect(await readHolds(backend)).toEqual([]);
    await expect(startJudge(backend, answer)).rejects.toThrow(USED_UP);
    await holdJudge(backend, 1, CENT);
  });

  it('does not lose what an interview cost once all its calls are paid', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 2, 100, session);
    for (const cost of [30, 250]) {
      await finish(backend, await startJudge(backend, answer), cost);
    }

    await remove(backend, session);

    expect(await readCommitted(backend)).toBe(280);
    expect(await readHolds(backend)).toEqual([]);
    const planned = await backend.run((ctx) =>
      ctx.db.system.query('_scheduled_functions').collect(),
    );
    expect(planned).toEqual([]);
  });

  it('does not count a call twice that is settled twice, or drop the one beside it', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 5, 100, session);
    const first = await startJudge(backend, answer);
    const second = await startJudge(backend, answer);
    await remove(backend, session);

    await finish(backend, first, 5000);
    await finish(backend, first, 5000);
    expect(await readCommitted(backend)).toBe(5100);

    await finish(backend, second, 300);
    await finish(backend, second, 300);
    expect(await readCommitted(backend)).toBe(5300);
    expect(await readHolds(backend)).toEqual([]);
  });

  it('does not give room back twice when it is asked for twice', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 5, 100, session);
    const ticket = await startJudge(backend, answer);
    await holdJudge(backend, 1, 1000);

    await remove(backend, session);
    await remove(backend, session, true);
    expect(await readCommitted(backend)).toBe(1100);

    await finish(backend, ticket, 5000);
    await remove(backend, session);
    expect(await readCommitted(backend)).toBe(6000);
  });

  it('does not take from the new day what a call of the day before cost', async () => {
    const backend = openBackend();
    vi.setSystemTime(LATE);
    const session = await addSession(backend, HOUR);
    const answer = await holdJudge(backend, 5, 100, session);
    const before = await startJudge(backend, answer);
    vi.setSystemTime(MIDNIGHT);
    const after = await startJudge(backend, answer);

    await remove(backend, session, true);
    expect(await readCommitted(backend, '2026-12-24')).toBe(100);
    expect(await readCommitted(backend, '2026-12-25')).toBe(100);

    await finish(backend, before, 5000);
    expect(await readCommitted(backend, '2026-12-24')).toBe(5000);
    expect(await readCommitted(backend, '2026-12-25')).toBe(100);
    await finish(backend, after, 40);
    expect(await readCommitted(backend, '2026-12-24')).toBe(5000);
    expect(await readCommitted(backend, '2026-12-25')).toBe(40);
    expect(await readHolds(backend)).toEqual([]);
  });

  it('does not forget a call that never says what it cost, or keep its row for good', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOON });
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await holdJudge(backend, 5, 100, session);
    const silent = await startJudge(backend, answer);
    const slow = await startJudge(backend, answer);
    await remove(backend, session, true);

    vi.advanceTimersByTime(HOUR - 1000);
    await backend.finishInProgressScheduledFunctions();
    await finish(backend, slow, 5000);
    expect(await readCommitted(backend)).toBe(5100);
    expect(await readHolds(backend)).toMatchObject([{ callsOpen: [silent.call] }]);

    vi.advanceTimersByTime(2000);
    await backend.finishInProgressScheduledFunctions();
    expect(await readCommitted(backend)).toBe(5100);
    expect(await readHolds(backend)).toEqual([]);
  });

  it('does not keep one row for good because another went by itself', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOON });
    const backend = openBackend();
    const session = await addSession(backend);
    const settled = await startJudge(backend, await holdJudge(backend, 1, 100, session));
    await startJudge(backend, await holdJudge(backend, 1, 100, session));
    await remove(backend, session, true);
    await finish(backend, settled, 300);
    expect(await readHolds(backend)).toHaveLength(1);

    vi.advanceTimersByTime(HOUR + 1000);
    await backend.finishInProgressScheduledFunctions();

    expect(await readHolds(backend)).toEqual([]);
    expect(await readCommitted(backend)).toBe(400);
  });

  it('is not needed for the service that is for no session: its row goes when it is settled', async () => {
    const backend = openBackend();
    const order = { service: 'nothing', worst: {} } as const;
    const ticket = await backend.mutation(internal.spend.startCall, order);
    expect(await readHolds(backend)).toHaveLength(1);

    await backend.mutation(internal.spend.finishCall, { ...ticket, used: {} });

    expect(await readHolds(backend)).toEqual([]);
  });

  it('never lets a day end below what its calls cost, in any order', async () => {
    const backend = openBackend();
    // A small generator with a fixed seed, so that a failure can be seen again.
    let seed = 20261226;
    const pick = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '5');
    vi.setSystemTime(Date.parse('2026-12-24T20:00:00Z'));
    const held: { answer: Id<'answers'>; session: Id<'sessions'>; worst: number }[] = [];
    const calls: { ticket: spend.Ticket; day: string; cost: number; isOver: boolean }[] = [];
    const removed = new Set<Id<'sessions'>>();
    let endedLate = 0;

    /** Adds up for itself what the calls of a day cost, as far as that is known. */
    const costOfDay = (day: string) =>
      calls.filter((call) => call.day === day).reduce((sum, { cost }) => sum + cost, 0);
    const readDays = () => backend.run((ctx) => ctx.db.query('spendDays').collect());

    for (let step = 0; step < 900; step += 1) {
      const hold = held[held.length - 1 - pick(Math.min(Math.max(held.length, 1), 5))];
      const action = pick(12);
      if (action < 2 || !hold) {
        const session = await addSession(backend, 2 * HOUR);
        const worst = 1 + pick(300);
        await holdJudge(backend, 1 + pick(6), worst, session).then(
          (answer) => held.push({ answer, session, worst }),
          () => {},
        );
      } else if (action < 6) {
        const day = spend.dayOf(Date.now());
        await startJudge(backend, hold.answer).then(
          (ticket) => calls.push({ ticket, day, cost: hold.worst, isOver: false }),
          () => {},
        );
      } else if (action < 9) {
        const call = calls[calls.length - 1 - pick(Math.min(Math.max(calls.length, 1), 12))];
        if (call && !call.isOver) {
          call.isOver = true;
          // One in three costs more than it was held for.
          call.cost = pick(call.cost * (pick(3) === 0 ? 4 : 1) + 1);
          const row = await backend.run((ctx) => ctx.db.get(call.ticket.hold));
          endedLate += row?.session ? 0 : 1;
          await finish(backend, call.ticket, call.cost);
        }
      } else if (action < 11) {
        removed.add(hold.session);
        await remove(backend, hold.session);
      } else {
        vi.setSystemTime(Date.now() + pick(HOUR));
      }
      for (const { day, committedMicros } of await readDays()) {
        expect(committedMicros).toBeGreaterThanOrEqual(costOfDay(day));
      }
    }
    for (const { session } of held) {
      await remove(backend, session, true);
    }

    const days = await readDays();
    for (const { day, committedMicros } of days) {
      expect(committedMicros).toBe(costOfDay(day));
    }
    for (const call of calls.filter(({ isOver }) => !isOver)) {
      await finish(backend, call.ticket, 0);
    }
    expect(await readHolds(backend)).toEqual([]);

    // That it went everywhere it should have.
    expect(days.length).toBeGreaterThan(1);
    expect(endedLate).toBeGreaterThan(20);
    expect(removed.size).toBeGreaterThan(20);
  });
});

describe('the limits for one session', () => {
  const perAnswer: { service: Service; calls: number; worst: Amounts }[] = [
    { service: 'hedra_judge', calls: 15, worst: { outputToken: 1 } },
    { service: 'hedra_feedback', calls: 1, worst: { outputToken: 1 } },
    { service: 'assemblyai_transcription', calls: 2, worst: { second: 180 } },
  ];

  it.each(perAnswer)('allow $calls of $service an answer', async ({ service, calls, worst }) => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await addAnswer(backend, session);
    const order = { service, worst, answer };
    for (let call = 0; call < calls; call += 1) {
      await backend.mutation(internal.spend.startCall, order);
    }

    await expect(backend.mutation(internal.spend.startCall, order)).rejects.toThrow(USED_UP);
    const other = await addAnswer(backend, session);
    await backend.mutation(internal.spend.startCall, { ...order, answer: other });
  });

  const perSession: { service: Service; calls: number; worst: Amounts; model?: string }[] = [
    { service: 'firecrawl_scrape', calls: 1, worst: { credit: 1 } },
    { service: 'hedra_speech', calls: 6, worst: { character: 1 } },
    {
      service: 'hedra_questions',
      calls: 2,
      worst: { outputToken: 1 },
      model: 'made-up-model',
    },
  ];

  it.each(perSession)('allow $calls of $service', async ({ calls, ...call }) => {
    const backend = openBackend();
    const order = { ...call, session: await addSession(backend) };
    for (let time = 0; time < calls; time += 1) {
      await backend.mutation(internal.spend.startCall, order);
    }

    await expect(backend.mutation(internal.spend.startCall, order)).rejects.toThrow(USED_UP);
    await backend.mutation(internal.spend.startCall, {
      ...order,
      session: await addSession(backend),
    });
  });

  it('count every call a hold covers, not the hold', async () => {
    const backend = openBackend();
    const answer = await holdJudge(backend, 14, 1);
    const order = { service: 'hedra_judge', answer, worst: { outputToken: 1 } } as const;

    await expect(backend.mutation(internal.spend.reserve, { ...order, calls: 2 })).rejects.toThrow(
      USED_UP,
    );
    await backend.mutation(internal.spend.reserve, { ...order, calls: 1 });
  });

  it('refuse more than three minutes of transcription in one go', async () => {
    const backend = openBackend();
    const answer = await addAnswer(backend);
    const order = { service: 'assemblyai_transcription', answer } as const;

    await expect(
      backend.mutation(internal.spend.startCall, { ...order, worst: { second: 181 } }),
    ).rejects.toThrow('assemblyai_transcription may last 180 seconds at most.');
    await backend.mutation(internal.spend.startCall, { ...order, worst: { second: 180 } });
  });

  it('keep a hold for an answer with its session too', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await addAnswer(backend, session);

    await backend.mutation(internal.spend.startCall, {
      service: 'hedra_feedback',
      answer,
      worst: { outputToken: 1 },
    });

    expect(await readHolds(backend)).toMatchObject([{ session, answer }]);
  });

  it('cannot be got round by leaving out the answer or the session', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const worst = { outputToken: 1 };

    await expect(
      backend.mutation(internal.spend.startCall, { service: 'hedra_judge', session, worst }),
    ).rejects.toThrow('hedra_judge needs its answer.');
    await expect(
      backend.mutation(internal.spend.startCall, {
        service: 'firecrawl_scrape',
        worst: { credit: 1 },
      }),
    ).rejects.toThrow('firecrawl_scrape needs its session.');
  });

  it('allow nothing more once the session has been deleted or has run out', async () => {
    const backend = openBackend();
    const answer = await addAnswer(backend);
    const gone = await addSession(backend);
    await backend.run((ctx) => ctx.db.delete(gone));
    const scrape = { service: 'firecrawl_scrape', worst: { credit: 1 } } as const;

    await expect(
      backend.mutation(internal.spend.startCall, { ...scrape, session: gone }),
    ).rejects.toThrow(ENDED);
    vi.setSystemTime(NOON + 60_000);
    await expect(
      backend.mutation(internal.spend.startCall, {
        service: 'hedra_judge',
        answer,
        worst: { outputToken: 1 },
      }),
    ).rejects.toThrow(ENDED);
  });

  it('allow nothing more once the session is finished', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    const answer = await addAnswer(backend, session);
    await backend.run((ctx) => ctx.db.patch(session, { state: { stage: 'finished' } }));
    const order = { service: 'hedra_judge', answer, worst: { outputToken: 1 } } as const;

    await expect(backend.mutation(internal.spend.startCall, order)).rejects.toThrow(ENDED);
    await expect(backend.mutation(internal.spend.reserve, { ...order, calls: 2 })).rejects.toThrow(
      ENDED,
    );
  });

  it('leave no way to name a session for the service that is for none', async () => {
    const backend = openBackend();
    const order = { service: 'nothing', worst: {} } as const;
    await backend.mutation(internal.spend.startCall, order);

    await expect(
      backend.mutation(internal.spend.startCall, { ...order, session: await addSession(backend) }),
    ).rejects.toThrow('nothing is for no session.');
    await expect(
      backend.mutation(internal.spend.startCall, { ...order, answer: await addAnswer(backend) }),
    ).rejects.toThrow('nothing is for no session.');
  });
});

describe('a price', () => {
  it('has to be known before a service is called', async () => {
    const backend = openBackend();
    const session = await addSession(backend);
    vi.spyOn(PRICES, 'hedra_speech', 'get').mockReturnValue(null);

    await expect(
      backend.mutation(internal.spend.startCall, {
        service: 'hedra_speech',
        session,
        worst: { character: 5 },
      }),
    ).rejects.toMatchObject({ data: NO_PRICE });
  });

  it.each([undefined, 'a-dearer-model'])('is for one model, and not for %s', async (model) => {
    const backend = openBackend();
    const session = await addSession(backend);

    await expect(
      backend.mutation(internal.spend.startCall, {
        service: 'hedra_questions',
        session,
        worst: { outputToken: 5 },
        ...(model && { model }),
      }),
    ).rejects.toMatchObject({ data: NO_PRICE });
  });
});

describe('a refusal that only the owner can mend', () => {
  it('names the setting of the cap in the log, and not to the person', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');

    await expect(holdJudge(openBackend(), 1, 1)).rejects.toMatchObject({ data: NO_CAP });

    expect(log.mock.calls).toEqual([
      ['DAILY_SPEND_CAP_CENTS is not set to an amount, so nothing is paid for.'],
    ]);
  });

  it('names a service without a price in the log, and not to the person', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(PRICES, 'hedra_judge', 'get').mockReturnValue(null);

    await expect(holdJudge(openBackend(), 1, 1)).rejects.toMatchObject({ data: NO_PRICE });

    expect(log.mock.calls).toEqual([['hedra_judge has no price, so it cannot be called.']]);
  });
});

describe('spend.hasRoom', () => {
  it('says whether anything is left on a day, and never how much', async () => {
    const backend = openBackend();
    const ask = () => backend.query(api.spend.hasRoom, { day: '2026-12-24' });
    await expect(ask()).resolves.toBe(true);

    await holdJudge(backend, 1, CENT - 1);
    await expect(ask()).resolves.toBe(true);

    await holdJudge(backend, 1, 1);
    await expect(ask()).resolves.toBe(false);
  });

  it('goes by the day it is asked about and never by the clock, which cannot wake a query', async () => {
    const backend = openBackend();
    await holdJudge(backend, 1, CENT);

    for (const now of [NOON, NOON + 24 * 60 * 60 * 1000]) {
      vi.setSystemTime(now);
      await expect(backend.query(api.spend.hasRoom, { day: '2026-12-24' })).resolves.toBe(false);
      await expect(backend.query(api.spend.hasRoom, { day: '2026-12-25' })).resolves.toBe(true);
    }
  });

  it('is the only part of the cap a page can reach', () => {
    const open = Object.entries(spend).filter(([, value]) => 'isPublic' in Object(value));

    expect(open.map(([name]) => name)).toEqual(['hasRoom']);
  });
});
