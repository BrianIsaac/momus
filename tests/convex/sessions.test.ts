import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { hashSecret } from '../../convex/lib/owner';
import schema from '../../convex/schema';
import { writeDay } from '../../convex/spend';
import type { InterviewState, QuestionStep } from '../../shared/interview/types';
import { SESSION_LIFETIME_MS } from '../../shared/interview/types';
import { modules } from './modules';

const STEPS: readonly QuestionStep[] = ['asking', 'answering', 'reviewing', 'done'];

/** Every state an interview with two questions can be in, in the order it passes through them. */
const WALK: readonly InterviewState[] = [
  { stage: 'preparing' },
  { stage: 'ready' },
  ...[0, 1].flatMap((question) =>
    STEPS.map((step) => ({ stage: 'live', question, step }) as const),
  ),
  { stage: 'finished' },
];

/** The states a page may ask for. The other two are reached in the backend alone. */
type Target = Extract<InterviewState, { stage: 'live' }> | { readonly stage: 'finished' };

/**
 * Picks out the states a page may ask for.
 *
 * @param state - Any state.
 */
function isTarget(state: InterviewState): state is Target {
  return state.stage === 'live' || state.stage === 'finished';
}

/** Every move a page could ask for that is neither the next of the walk nor an early stop. */
const REFUSED = WALK.flatMap((from, index) =>
  WALK.flatMap((to, target) => {
    const stopsEarly = from.stage === 'live' && from.step === 'done' && to.stage === 'finished';
    if (!isTarget(to) || target === index + 1 || stopsEarly) {
      return [];
    }
    return [{ from, to, title: `${JSON.stringify(from)} -> ${JSON.stringify(to)}` }];
  }),
);

/**
 * Starts a session on a backend of its own.
 *
 * @returns The backend and the secret of the session.
 */
async function startSession() {
  const backend = convexTest(schema, modules);
  const secret = await backend.action(api.sessions.start, { microphone: true });
  return { backend, secret };
}

/**
 * Starts a session and puts it straight into a state, with two questions written.
 *
 * @param state - The state to put it in.
 * @returns The backend and the secret of the session.
 */
async function startIn(state: InterviewState) {
  const { backend, secret } = await startSession();
  await backend.mutation(api.questions.writePlaceholders, { secret });
  await backend.run(async (ctx) => {
    const session = await ctx.db.query('sessions').unique();
    if (session) {
      await ctx.db.patch(session._id, { state });
    }
  });
  return { backend, secret };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('sessions.start', () => {
  it('keeps the hash of the secret and nothing about the person', async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const { backend, secret } = await startSession();

    const rows = await backend.run((ctx) => ctx.db.query('sessions').collect());

    expect(rows).toEqual([
      {
        _id: expect.any(String),
        _creationTime: expect.any(Number),
        secretHash: await hashSecret(secret),
        state: { stage: 'preparing' },
        sample: false,
        expiresAt: 1_000_000 + SESSION_LIFETIME_MS,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain(secret);
  });

  it.each([
    ['nothing stated', {}, 'Missing required field `microphone`'],
    ['a no', { microphone: false }, 'Expected `true`, got `false`'],
    ['a yes in a word', { microphone: 'true' }, 'Expected `true`, got '],
    ['a yes as a number', { microphone: 1 }, 'Expected `true`, got '],
    ['null', { microphone: null }, 'Expected `true`, got '],
    ['a yes to the camera alone', { camera: true }, '`microphone`'],
    ['a field more than the yes', { microphone: true, camera: true }, 'Unexpected field `camera`'],
  ])('refuses %s, and writes no row', async (_title, args, why) => {
    const backend = convexTest(schema, modules);

    await expect(backend.action(api.sessions.start, args as never)).rejects.toThrow(why);

    expect(
      await backend.run(async (ctx) => [
        ...(await ctx.db.query('sessions').collect()),
        ...(await ctx.db.query('spendDays').collect()),
      ]),
    ).toEqual([]);
  });
});

describe('sessions.start, asked again with the secret of the page', () => {
  const SECRET = '0123456789abcdef'.repeat(4);
  const start = { microphone: true, secret: SECRET } as const;

  /**
   * Reads what the backend holds of the sessions and of the starts it has counted.
   *
   * @param backend - Where to look.
   */
  async function readKept(backend: Awaited<ReturnType<typeof startSession>>['backend']) {
    return await backend.run(async (ctx) => ({
      sessions: await ctx.db.query('sessions').collect(),
      starts: (await ctx.db.query('spendDays').collect()).flatMap((day) => day.recentStarts),
    }));
  }

  it('makes one session, counts one start and leaves the first as it was', async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const backend = convexTest(schema, modules);
    await expect(backend.action(api.sessions.start, start)).resolves.toBe(SECRET);
    const first = await readKept(backend);
    expect(first).toMatchObject({
      sessions: [{ secretHash: await hashSecret(SECRET) }],
      starts: [1_000_000],
    });
    vi.setSystemTime(1_060_000);

    await expect(backend.action(api.sessions.start, start)).resolves.toBe(SECRET);

    expect(await readKept(backend)).toEqual(first);
  });

  it('makes one session when the first is still being made', async () => {
    const backend = convexTest(schema, modules);

    await Promise.all([
      backend.action(api.sessions.start, start),
      backend.action(api.sessions.start, start),
    ]);

    const { sessions, starts } = await readKept(backend);
    expect(sessions).toHaveLength(1);
    expect(starts).toHaveLength(1);
  });

  it('is not refused when the first took the last place of the hour', async () => {
    const { backend } = await startSession();
    for (let started = 1; started < 19; started += 1) {
      await backend.action(api.sessions.start, { microphone: true });
    }
    await backend.action(api.sessions.start, start);

    await expect(backend.action(api.sessions.start, start)).resolves.toBe(SECRET);

    expect((await readKept(backend)).sessions).toHaveLength(20);
  });

  it('opens nothing more once the two hours of the first are up', async () => {
    const backend = convexTest(schema, modules);
    await backend.action(api.sessions.start, start);
    vi.useFakeTimers({ now: Date.now() + SESSION_LIFETIME_MS, toFake: ['Date'] });

    await backend.action(api.sessions.start, start);

    await expect(backend.query(api.sessions.get, { secret: SECRET })).resolves.toBeNull();
    expect((await readKept(backend)).sessions).toHaveLength(1);
  });

  it.each(['', 'short', SECRET.slice(1), `${SECRET}0`, SECRET.toUpperCase()])(
    'refuses "%s", which is no secret, and writes nothing',
    async (secret) => {
      const backend = convexTest(schema, modules);

      await expect(
        backend.action(api.sessions.start, { microphone: true, secret }),
      ).rejects.toThrow('That is not a secret of a session.');

      expect(await readKept(backend)).toEqual({ sessions: [], starts: [] });
    },
  );
});

describe('the sessions started in an hour', () => {
  const TOO_MANY = 'Many interviews have been started in the last hour. Try again a little later.';
  const MINUTE = 60_000;

  /**
   * Starts sessions one after the other.
   *
   * @param backend - Where to start them.
   * @param count - How many.
   */
  async function startMany(
    backend: Awaited<ReturnType<typeof startSession>>['backend'],
    count: number,
  ) {
    for (let started = 0; started < count; started += 1) {
      await backend.action(api.sessions.start, { microphone: true });
    }
  }

  it('are 20, and the next is refused until the first is an hour old', async () => {
    const noon = Date.parse('2026-12-24T12:00:00Z');
    vi.useFakeTimers({ now: noon, toFake: ['Date'] });
    const { backend } = await startSession();
    vi.setSystemTime(noon + 30 * MINUTE);
    await startMany(backend, 19);

    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
    vi.setSystemTime(noon + 59 * MINUTE);
    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
    expect(await backend.run((ctx) => ctx.db.query('sessions').collect())).toHaveLength(20);

    vi.setSystemTime(noon + 61 * MINUTE);
    await backend.action(api.sessions.start, { microphone: true });
    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
  });

  it('are counted across midnight', async () => {
    const midnight = Date.parse('2026-12-25T00:00:00Z');
    vi.useFakeTimers({ now: midnight - 10 * MINUTE, toFake: ['Date'] });
    const { backend } = await startSession();
    await startMany(backend, 11);
    vi.setSystemTime(midnight + 10 * MINUTE);
    await startMany(backend, 8);

    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
    vi.setSystemTime(midnight + 51 * MINUTE);
    await startMany(backend, 12);
    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
  });

  it('are still counted once their rows are deleted', async () => {
    const { backend } = await startSession();
    await startMany(backend, 19);
    await backend.run(async (ctx) => {
      for (const session of await ctx.db.query('sessions').collect()) {
        await ctx.db.delete(session._id);
      }
    });

    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
  });

  describe('leave their times', () => {
    const noon = Date.parse('2026-12-24T12:00:00Z');
    const midnight = Date.parse('2026-12-25T00:00:00Z');

    /**
     * Lists the times of starting that are kept, by day.
     *
     * @param backend - Where to look.
     */
    async function readStarts(backend: Awaited<ReturnType<typeof startSession>>['backend']) {
      const days = await backend.run((ctx) => ctx.db.query('spendDays').collect());
      return Object.fromEntries(days.map(({ day, recentStarts }) => [day, recentStarts]));
    }

    it('until they are an hour old and something else is written for the day', async () => {
      vi.useFakeTimers({ now: noon, toFake: ['Date'] });
      const { backend } = await startSession();
      vi.setSystemTime(noon + 30 * MINUTE);
      await startMany(backend, 1);
      vi.setSystemTime(noon + 60 * MINUTE);

      await backend.run((ctx) => writeDay(ctx, '2026-12-24', { committedMicros: 5 }));

      expect(await readStarts(backend)).toEqual({ '2026-12-24': [noon + 30 * MINUTE] });
    });

    it('on the newest day alone', async () => {
      vi.useFakeTimers({ now: midnight - 90 * MINUTE, toFake: ['Date'] });
      const { backend } = await startSession();
      vi.setSystemTime(midnight - 10 * MINUTE);
      await startMany(backend, 1);
      vi.setSystemTime(midnight + 10 * MINUTE);

      await backend.run((ctx) => writeDay(ctx, '2026-12-25', { committedMicros: 5 }));

      expect(await readStarts(backend)).toEqual({
        '2026-12-24': [],
        '2026-12-25': [midnight - 10 * MINUTE],
      });
    });
  });

  it('are not passed when many ask at once', async () => {
    const { backend } = await startSession();

    const asked = await Promise.allSettled(
      Array.from({ length: 30 }, () => backend.action(api.sessions.start, { microphone: true })),
    );

    expect(asked.filter(({ status }) => status === 'fulfilled')).toHaveLength(19);
  });

  it('are counted after the yes is asked for, so a refused one takes no place', async () => {
    const backend = convexTest(schema, modules);
    const startWithoutYes = () => backend.action(api.sessions.start, {} as never);
    const missing = 'Missing required field `microphone`';
    for (let refused = 0; refused < 21; refused += 1) {
      await expect(startWithoutYes()).rejects.toThrow(missing);
    }

    await startMany(backend, 20);

    await expect(backend.action(api.sessions.start, { microphone: true })).rejects.toThrow(
      TOO_MANY,
    );
    await expect(startWithoutYes()).rejects.toThrow(missing);
  });

  it('do not need a cap, and leave what is committed alone', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T12:00:00Z'), toFake: ['Date'] });
    const backend = convexTest(schema, modules);
    await backend.run((ctx) =>
      ctx.db.insert('spendDays', { day: '2026-12-24', committedMicros: 70, recentStarts: [] }),
    );

    await backend.action(api.sessions.start, { microphone: true });

    const days = await backend.run((ctx) => ctx.db.query('spendDays').collect());
    expect(days).toMatchObject([{ committedMicros: 70, recentStarts: [expect.any(Number)] }]);
  });
});

describe('sessions.get', () => {
  it('shows the holder of the secret where the interview has got to, and no hash', async () => {
    const { backend, secret } = await startSession();

    await expect(backend.query(api.sessions.get, { secret })).resolves.toEqual({
      state: { stage: 'preparing' },
      questionCount: 0,
      company: null,
      round: null,
      sample: false,
      expiresAt: expect.any(Number),
    });
  });

  it.each(['', 'wrong', '0'.repeat(64)])(
    'reads nothing for the wrong secret "%s"',
    async (secret) => {
      const { backend } = await startSession();

      await expect(backend.query(api.sessions.get, { secret })).resolves.toBeNull();
    },
  );

  it('reads nothing when the secret is missing', async () => {
    const { backend } = await startSession();

    // @ts-expect-error the secret is left out on purpose
    await expect(backend.query(api.sessions.get, {})).rejects.toThrow();
  });

  it('reads nothing after two hours', async () => {
    const { backend, secret } = await startSession();
    vi.useFakeTimers({ now: Date.now() + SESSION_LIFETIME_MS, toFake: ['Date'] });

    await expect(backend.query(api.sessions.get, { secret })).resolves.toBeNull();
  });
});

describe('sessions.move', () => {
  it('walks a session through every state', async () => {
    const { backend, secret } = await startSession();
    const seen: (InterviewState | undefined)[] = [];
    const look = async () => {
      seen.push((await backend.query(api.sessions.get, { secret }))?.state);
    };

    await look();
    await backend.mutation(api.questions.writePlaceholders, { secret });
    await look();
    for (const to of WALK.filter(isTarget)) {
      await backend.mutation(api.sessions.move, { secret, to });
      await look();
    }

    expect(seen).toEqual(WALK);
  });

  it('lets a person stop after any finished question', async () => {
    const { backend, secret } = await startIn({ stage: 'live', question: 0, step: 'done' });

    await backend.mutation(api.sessions.move, { secret, to: { stage: 'finished' } });

    expect((await backend.query(api.sessions.get, { secret }))?.state).toEqual({
      stage: 'finished',
    });
  });

  it('has a refusal to test for each of the 89 moves that are not allowed', () => {
    expect(REFUSED).toHaveLength(89);
  });

  it.each(REFUSED)('refuses $title and stays where it was', async ({ from, to }) => {
    const { backend, secret } = await startIn(from);

    await expect(backend.mutation(api.sessions.move, { secret, to })).rejects.toThrow(
      'The interview cannot take that step from here.',
    );
    expect((await backend.query(api.sessions.get, { secret }))?.state).toEqual(from);
  });

  it.each(['preparing', 'ready'])('does not let the page ask for "%s"', async (stage) => {
    const { backend, secret } = await startSession();

    await expect(
      // @ts-expect-error the page may not ask for this state
      backend.mutation(api.sessions.move, { secret, to: { stage } }),
    ).rejects.toThrow();
  });

  it('refuses to go live without a question', async () => {
    const { backend, secret } = await startSession();
    await backend.run(async (ctx) => {
      const session = await ctx.db.query('sessions').unique();
      if (session) {
        await ctx.db.patch(session._id, { state: { stage: 'ready' } });
      }
    });

    await expect(
      backend.mutation(api.sessions.move, {
        secret,
        to: { stage: 'live', question: 0, step: 'asking' },
      }),
    ).rejects.toThrow('The interview cannot take that step from here.');
  });

  it('moves nothing for a wrong secret', async () => {
    const { backend, secret } = await startIn({ stage: 'ready' });

    await expect(
      backend.mutation(api.sessions.move, {
        secret: '0'.repeat(64),
        to: { stage: 'live', question: 0, step: 'asking' },
      }),
    ).rejects.toThrow('This interview has ended or its two hours are up.');
    expect((await backend.query(api.sessions.get, { secret }))?.state).toEqual({ stage: 'ready' });
  });

  it('opens an empty answer when the person starts to answer', async () => {
    const { backend, secret } = await startIn({ stage: 'live', question: 0, step: 'asking' });

    await backend.mutation(api.sessions.move, {
      secret,
      to: { stage: 'live', question: 0, step: 'answering' },
    });

    await expect(backend.query(api.answers.get, { secret, question: 0 })).resolves.toEqual({
      transcript: '',
      nudges: [],
      feedback: null,
      judgeCallsLeft: 15,
    });
  });
});
