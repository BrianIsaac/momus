import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { VOICE_MS } from '../../convex/lib/hedraSpeech';
import schema from '../../convex/schema';
import { STRAY_MS } from '../../convex/voice';
import {
  JUDGE_CALLS_PER_ANSWER,
  MAX_QUESTIONS,
  SESSION_LIFETIME_MS,
} from '../../shared/interview/types';
import type { Price, Service } from '../../shared/spend/prices';
import {
  type Course,
  EXAMPLE_LIMIT,
  type FakeSpeech,
  fakeSpeech,
  type Limit,
  type Trouble,
} from '../fixtures/speech/fakeSpeech';
import { modules } from './modules';

/** A made-up price, so that these tests hold whatever the real one becomes. */
const { prices } = vi.hoisted(() => ({ prices: { speech: null as unknown } }));
vi.mock('../../shared/spend/prices', async (importOriginal) => {
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  return {
    ...original,
    PRICES: {
      ...original.PRICES,
      get hedra_speech() {
        return prices.speech;
      },
    },
  };
});

/** The clock of the machine. What the backend here does between two timers takes some of its time. */
const realTimeout = globalThis.setTimeout;
const STEP_MS = 250;
/** Enough for the second look at a job, 6 seconds after it was asked for, and for keeping its file. */
const MADE_MS = 8000;

const START = Date.UTC(2026, 11, 25, 9);
/** Six questions, each the same length. The planted words may be in no scheduled function. */
const TEXTS = Array.from(
  { length: MAX_QUESTIONS },
  (_, index) => `${index}: ask Quillon about it?`,
);
const TEXT_LENGTH = TEXTS[0]?.length ?? 0;

let service: FakeSpeech;
let log: ReturnType<typeof vi.spyOn>;
/** The files being stored. The backend here hashes each on another thread, in real time. */
let hashing: Set<Promise<ArrayBuffer>>;

/**
 * Starts an interview with six questions on a backend of its own.
 *
 * @param courseOf - What becomes of the job of a text.
 * @param limit - How many requests the key may make.
 */
async function openInterview(courseOf?: (text: string) => Course, limit?: Limit) {
  service = fakeSpeech(courseOf, limit);
  vi.stubGlobal('fetch', service.fetch);
  const backend = convexTest(schema, modules);
  const addSession = async () => {
    const secret = await backend.action(api.sessions.start, { microphone: true });
    const session = await backend.run(async (ctx) => {
      const newest = await ctx.db.query('sessions').order('desc').first();
      return newest?._id ?? expect.fail('there is no session');
    });
    await backend.mutation(internal.questions.write, {
      session,
      questions: TEXTS.map((text) => ({ text, asks: [], because: '' })),
    });
    return { secret, session };
  };
  const { secret, session } = await addSession();
  // The first call loads the module, which takes real time that the clock here has not.
  await backend.mutation(internal.voice.clearStrays, {});
  return {
    backend,
    secret,
    session,
    addSession,
    start: () => backend.mutation(internal.voice.start, { session }),
    /** Lets time pass, and all that was planned for it happen, files that are being stored included. */
    pass: async (ms: number) => {
      for (let passed = 0; passed <= ms; passed += STEP_MS) {
        await vi.advanceTimersByTimeAsync(Math.min(STEP_MS, ms - passed));
        await new Promise((resolve) => realTimeout(resolve, 0));
        while (hashing.size > 0) {
          await Promise.all(hashing);
          await new Promise((resolve) => realTimeout(resolve, 0));
        }
      }
    },
    readVoices: async () =>
      (await backend.query(api.questions.list, { secret })).map(({ voice }) => voice),
    readHolds: () => backend.run((ctx) => ctx.db.query('spendHolds').collect()),
    readFiles: () => backend.run((ctx) => ctx.db.system.query('_storage').collect()),
    readPlanned: () => backend.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()),
    readQuestions: () => backend.run((ctx) => ctx.db.query('questions').collect()),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '100');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_VOICE_ID', 'a-voice');
  prices.speech = {
    rates: { character: { micros: 10, per: 1 } },
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
  hashing = new Set();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((...args) => {
    const hash = digest(...args).finally(() => hashing.delete(hash));
    hashing.add(hash);
    return hash;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('voice.start', () => {
  it('has all six questions spoken side by side, one job for each, and keeps the files', async () => {
    const { start, pass, readVoices, backend, secret } = await openInterview();

    await start();
    expect(await readVoices()).toEqual(TEXTS.map(() => 'making'));
    await pass(MADE_MS);

    expect(service.spoken().toSorted()).toEqual(TEXTS);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'ready'));
    const questions = await backend.query(api.questions.list, { secret });
    expect(questions.map(({ voiceUrl }) => typeof voiceUrl)).toEqual(TEXTS.map(() => 'string'));
  });

  it('leaves the others alone when one job fails and one never ends', async () => {
    const { start, pass, readVoices, readHolds } = await openInterview((text) =>
      text.startsWith('1')
        ? { ends: 'failed', cost: 0 }
        : { ends: text.startsWith('4') ? 'never' : 'ready' },
    );

    await start();
    await pass(MADE_MS);
    expect(await readVoices()).toEqual(['ready', 'failed', 'ready', 'ready', 'making', 'ready']);

    await pass(VOICE_MS);
    expect(await readVoices()).toEqual(['ready', 'failed', 'ready', 'ready', 'failed', 'ready']);
    const holds = await readHolds();
    expect(holds.map(({ settledMicros }) => settledMicros).toSorted()).toEqual(
      [0, 1, 1, 1, 1, 1].map((part) => part * TEXT_LENGTH * 10),
    );
    expect(log.mock.calls).toEqual([['Hedra refused the call.'], ['Hedra did not reply in time.']]);
  });

  it('hands every scheduled function ids alone, and never a text', async () => {
    const { start, pass, readPlanned, session, readQuestions } = await openInterview();

    await start();
    await pass(MADE_MS);

    const planned = await readPlanned();
    const ids = (await readQuestions()).map(({ _id: question }) => [{ session, question }]);
    const argsOf = (name: string) =>
      planned.filter((run) => run.name.startsWith(name)).map(({ args }) => args);
    expect(argsOf('voice:make')).toEqual(ids);
    expect(argsOf('voice:clearStrays')).toEqual(TEXTS.map(() => [{}]));
    expect(planned).toHaveLength(2 * MAX_QUESTIONS);
    expect(JSON.stringify(planned)).not.toContain('Quillon');
  });

  it('starts nothing the second time', async () => {
    const { start, pass, readHolds, readPlanned, readVoices } = await openInterview();
    await start();
    await start();
    await pass(MADE_MS);
    await start();
    await pass(MADE_MS);

    const started = (await readPlanned()).filter(({ name }) => name === 'voice:make');
    expect(started).toHaveLength(MAX_QUESTIONS);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'ready'));
    expect(service.spoken()).toHaveLength(MAX_QUESTIONS);
    expect(await readHolds()).toHaveLength(MAX_QUESTIONS);
  });

  it('gets no seventh job past the cap, even for questions that wait again', async () => {
    const { start, pass, backend, readQuestions, readVoices } = await openInterview();
    await start();
    await pass(MADE_MS);
    const questions = await readQuestions();
    await backend.run(async (ctx) => {
      for (const { _id } of questions) {
        await ctx.db.patch(_id, { voice: { state: 'waiting' } });
      }
    });

    await start();
    await pass(MADE_MS);

    expect(service.spoken()).toHaveLength(MAX_QUESTIONS);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'failed'));
    expect(log).toHaveBeenCalledWith('This interview has used all it may of one of its services.');
  });

  it('starts none, and leaves the questions waiting, when no voice is set', async () => {
    vi.stubEnv('HEDRA_VOICE_ID', ' ');
    const { start, pass, readPlanned, readVoices } = await openInterview();

    await start();
    await pass(MADE_MS);

    expect(service.sent).toEqual([]);
    expect(await readPlanned()).toEqual([]);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'waiting'));
  });

  it.each([
    ['no cap', () => vi.stubEnv('DAILY_SPEND_CAP_CENTS', ''), 'DAILY_SPEND_CAP_CENTS is not set'],
    ['no price', () => Object.assign(prices, { speech: null }), 'hedra_speech has no price'],
    ['no key', () => vi.stubEnv('HEDRA_API_KEY', ''), 'HEDRA_API_KEY is not set'],
  ])('asks the service for nothing with %s, and says why in the log', async (_, take, sentence) => {
    take();
    const { start, pass, readVoices, readHolds } = await openInterview();

    await start();
    await pass(MADE_MS);

    expect(service.sent).toEqual([]);
    expect(await readHolds()).toEqual([]);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'failed'));
    expect(String(log.mock.calls[0])).toContain(sentence);
  });

  it('makes only as many as there is room for under the cap', async () => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', String((2 * TEXT_LENGTH * 10) / 10_000));
    const { start, pass, readVoices } = await openInterview();

    await start();
    await pass(MADE_MS);

    expect(service.spoken()).toHaveLength(2);
    expect((await readVoices()).toSorted()).toEqual([
      ...Array(MAX_QUESTIONS - 2).fill('failed'),
      'ready',
      'ready',
    ]);
  });
});

describe('the voice files of a session', () => {
  it('go when the person ends it, and those of another stay', async () => {
    const { start, pass, backend, secret, addSession, readFiles } = await openInterview();
    const other = await addSession();
    await start();
    await backend.mutation(internal.voice.start, { session: other.session });
    await pass(MADE_MS);
    expect(await readFiles()).toHaveLength(2 * MAX_QUESTIONS);

    await backend.mutation(api.retention.end, { secret });

    expect(await readFiles()).toHaveLength(MAX_QUESTIONS);
    const left = await backend.query(api.questions.list, { secret: other.secret });
    expect(left.filter(({ voiceUrl }) => voiceUrl === null)).toEqual([]);
  });

  it('go with the sweep once its two hours are up', async () => {
    const { start, pass, backend, readFiles } = await openInterview();
    await start();
    await pass(MADE_MS);
    expect(await readFiles()).toHaveLength(MAX_QUESTIONS);
    vi.setSystemTime(START + SESSION_LIFETIME_MS);

    await backend.mutation(internal.retention.sweep, {});

    expect(await readFiles()).toEqual([]);
  });

  it.each([
    ['while the jobs are under way', 1500],
    ['before the first job is started', 0],
  ])('are not left behind when it is ended %s', async (_, ms) => {
    const { start, pass, backend, secret, readFiles, readHolds } = await openInterview(() => ({
      ends: 'ready',
      looks: 5,
    }));
    await start();
    await pass(ms);

    await backend.mutation(api.retention.end, { secret });
    await pass(VOICE_MS);

    expect(await readFiles()).toEqual([]);
    expect(await readHolds()).toEqual([]);
    expect(service.spoken()).toHaveLength(ms === 0 ? 0 : MAX_QUESTIONS);
  });

  it('are not left behind by an action that was cut off after storing one', async () => {
    const { start, pass, backend, readFiles } = await openInterview();
    await start();
    await pass(1);
    // Cut off here: the file is stored, and nothing hands it to its question.
    await backend.run((ctx) => ctx.storage.store(new Blob(['a'], { type: 'audio/mpeg' })));
    await pass(MADE_MS);
    expect(await readFiles()).toHaveLength(MAX_QUESTIONS + 1);

    await pass(2 * STRAY_MS);

    expect(await readFiles()).toHaveLength(MAX_QUESTIONS);
  });

  it('have their clean-up planned before any of them is stored', async () => {
    const { start, pass, readPlanned, readFiles, readVoices } = await openInterview();
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(new Error('No storage. Quillon.'));
    await start();
    await pass(MADE_MS);

    const planned = (await readPlanned()).filter(({ name }) => name === 'voice:clearStrays');
    expect(planned).toHaveLength(MAX_QUESTIONS);
    expect(await readFiles()).toEqual([]);
    expect(await readVoices()).toEqual(TEXTS.map(() => 'failed'));
    expect(log.mock.calls).toEqual(TEXTS.map(() => ['A voice could not be made.']));
  });
});

describe('voice.clearStrays', () => {
  it('leaves files that are held, that are new or that are no sound', async () => {
    const { start, pass, backend, readFiles } = await openInterview();
    await start();
    await pass(MADE_MS);
    await backend.run((ctx) => ctx.storage.store(new Blob(['a'], { type: 'image/png' })));
    await pass(STRAY_MS);
    await backend.run((ctx) => ctx.storage.store(new Blob(['a'], { type: 'audio/mpeg' })));

    await backend.mutation(internal.voice.clearStrays, {});
    expect(await readFiles()).toHaveLength(MAX_QUESTIONS + 2);

    vi.setSystemTime(Date.now() + STRAY_MS);
    await backend.mutation(internal.voice.clearStrays, {});
    expect(await readFiles()).toHaveLength(MAX_QUESTIONS + 1);
  });
});

describe('voice.keep and voice.giveUp', () => {
  /** Opens an interview whose first question has its voice under way, and stores a file. */
  async function openWithFile() {
    const interview = await openInterview(() => ({ ends: 'never' }));
    await interview.start();
    const [first] = await interview.readQuestions();
    const question: Id<'questions'> = first?._id ?? expect.fail('there is no question');
    const file = await interview.backend.run((ctx) =>
      ctx.storage.store(new Blob(['a'], { type: 'audio/mpeg' })),
    );
    return { ...interview, question, file };
  }

  it('take no file for a question of another session, and delete it', async () => {
    const { backend, addSession, question, file, readFiles, readVoices } = await openWithFile();
    const { session } = await addSession();

    expect(await backend.query(internal.voice.read, { session, question })).toBeNull();
    await backend.mutation(internal.voice.giveUp, { session, question });
    await backend.mutation(internal.voice.keep, { session, question, file });

    expect((await readVoices())[0]).toBe('making');
    expect(await readFiles()).toEqual([]);
  });

  it('do not take a second file, or lose the first', async () => {
    const { backend, session, question, file, readFiles, readVoices } = await openWithFile();
    const second = await backend.run((ctx) =>
      ctx.storage.store(new Blob(['b'], { type: 'audio/mpeg' })),
    );

    await backend.mutation(internal.voice.keep, { session, question, file });
    await backend.mutation(internal.voice.keep, { session, question, file: second });
    await backend.mutation(internal.voice.giveUp, { session, question });

    expect((await readVoices())[0]).toBe('ready');
    expect((await readFiles()).map(({ _id }) => _id)).toEqual([file]);
  });

  it('do not call a question ready whose file was cleared away', async () => {
    const { backend, session, question, file, readVoices } = await openWithFile();
    await backend.run((ctx) => ctx.storage.delete(file));

    await backend.mutation(internal.voice.keep, { session, question, file });

    expect((await readVoices())[0]).toBe('making');
  });
});

describe('the voices of an interview under a limit on requests', () => {
  const LIMITS: readonly Limit[] = [
    { ...EXAMPLE_LIMIT, window: 'fixed' },
    { ...EXAMPLE_LIMIT, window: 'sliding' },
  ];
  /** What one interview may send with the same key besides: the writing, the nudges and a feedback. */
  const OTHER_CALLS = 2 + JUDGE_CALLS_PER_ANSWER + 1;

  it.each(
    LIMITS.flatMap((limit) =>
      [3, 8, 12, 20, 40, 54].map((seconds) => ({ limit, window: limit.window, seconds })),
    ),
  )(
    'are all made when the jobs end after $seconds s and the window is $window',
    async ({ limit, seconds }) => {
      const { start, pass, readVoices, readHolds } = await openInterview(
        () => ({ ends: 'ready', afterMs: seconds * 1000 }),
        limit,
      );

      await start();
      await pass(VOICE_MS + 5000);

      expect(await readVoices()).toEqual(TEXTS.map(() => 'ready'));
      expect(service.sent.filter(({ isOverLimit }) => isOverLimit)).toEqual([]);
      expect((await readHolds()).map(({ settledMicros }) => settledMicros)).toEqual(
        TEXTS.map(() => TEXT_LENGTH * 10),
      );
    },
  );

  it.each(LIMITS)(
    'leave room for all else that one interview sends in the minute when the window is $window',
    async (limit) => {
      const { start, pass, readVoices } = await openInterview(
        () => ({ ends: 'ready', afterMs: 54_000 }),
        limit,
      );

      await start();
      const others: boolean[] = [];
      for (let call = 0; call < OTHER_CALLS; call += 1) {
        others.push(service.callElsewhere());
        await pass(3000);
      }
      await pass(VOICE_MS);

      expect(others).toEqual(Array(OTHER_CALLS).fill(true));
      expect(await readVoices()).toEqual(TEXTS.map(() => 'ready'));
      expect(service.countFullestMinute()).toBe(EXAMPLE_LIMIT.requests - OTHER_CALLS);
    },
  );

  it.each(LIMITS)(
    'are all made when each job ends at another moment and the window is $window',
    async (limit) => {
      const ends = [1, 5, 13, 29, 40, 54];
      const { start, pass, readVoices } = await openInterview(
        (text) => ({ ends: 'ready', afterMs: (ends[Number(text[0])] ?? 0) * 1000 }),
        limit,
      );

      await start();
      await pass(VOICE_MS);

      expect(await readVoices()).toEqual(TEXTS.map(() => 'ready'));
    },
  );

  /** A run in which something goes wrong, or as many requests are made as when nothing does. */
  interface Run {
    readonly name: string;
    readonly jobsEndAfter: number;
    /** What is wrong with the service. */
    readonly trouble?: Trouble;
    /** How many requests with the key are in the fullest minute. */
    readonly requests?: number;
    /** What else happens. It gives the calls elsewhere with the same key that were refused. */
    readonly run?: (interview: Awaited<ReturnType<typeof openInterview>>) => Promise<number>;
    /** How many voices of each interview are made. */
    readonly made: readonly number[];
    /** What each voice that was not made is reported as. */
    readonly code?: string;
    readonly isPaidFor: boolean;
    readonly refusedElsewhere?: number;
  }

  /** Makes calls elsewhere, so far apart, and counts those that are refused. */
  async function callElsewhere(
    calls: number,
    apartMs: number,
    pass: (ms: number) => Promise<void>,
  ): Promise<number> {
    let refused = 0;
    for (let call = 0; call < calls; call += 1) {
      refused += service.callElsewhere() ? 0 : 1;
      if (apartMs > 0) {
        await pass(apartMs);
      }
    }
    return refused;
  }

  /** Starts the voices of an interview, and those of a second one some time later. */
  const startTwo =
    (apartMs: number): NonNullable<Run['run']> =>
    async ({ start, pass, backend, addSession }) => {
      const { session } = await addSession();
      await start();
      await pass(apartMs);
      await backend.mutation(internal.voice.start, { session });
      return 0;
    };

  /** Makes the reply of a server that is not there. */
  const fault = (): Response => new Response('', { status: 503 });

  const RUNS: readonly Run[] = [
    {
      name: 'two interviews are prepared at once and their jobs end after 20 s',
      jobsEndAfter: 20,
      run: startTwo(0),
      made: [6, 0],
      code: 'call_refused',
      isPaidFor: true,
    },
    {
      name: 'two interviews are prepared at once and their jobs end after 54 s',
      jobsEndAfter: 54,
      run: startTwo(0),
      made: [0, 0],
      code: 'call_refused',
      isPaidFor: true,
    },
    {
      name: 'a second interview is prepared 20 s after the first and their jobs end after 54 s',
      jobsEndAfter: 54,
      run: startTwo(20_000),
      made: [0, 6],
      code: 'call_refused',
      isPaidFor: true,
    },
    {
      name: 'the limit was used up 35 s before the jobs are asked for, in another minute of the clock',
      jobsEndAfter: 1,
      run: async ({ start, pass }) => {
        await pass(30_000);
        const refused = await callElsewhere(60, 0, pass);
        await pass(35_000);
        await start();
        return refused;
      },
      made: [0],
      code: 'call_refused',
      isPaidFor: false,
    },
    {
      name: '30 other calls are made in the first seconds and the jobs end after 20 s',
      jobsEndAfter: 20,
      run: async ({ start, pass }) => {
        await start();
        await pass(1000);
        return await callElsewhere(30, 0, pass);
      },
      made: [3],
      code: 'call_refused',
      isPaidFor: true,
    },
    {
      name: '30 other calls are spread over the minute and the jobs end after 20 s',
      jobsEndAfter: 20,
      run: async ({ start, pass }) => {
        await start();
        return await callElsewhere(30, 1750, pass);
      },
      made: [6],
      code: 'call_refused',
      isPaidFor: true,
      refusedElsewhere: 6,
    },
    {
      name: 'the jobs end after the last look',
      jobsEndAfter: 56,
      made: [0],
      code: 'call_timed_out',
      isPaidFor: true,
    },
    {
      name: 'no request fails and the jobs end after 54 s',
      jobsEndAfter: 54,
      made: [6],
      isPaidFor: true,
      requests: 42,
    },
    ...(['status', 'job'] as const).map(
      (refused): Run => ({
        name: `the ${refused === 'job' ? 'read' : 'look'} at 30 s of each job is refused once and the jobs end after 20 s`,
        jobsEndAfter: 20,
        trouble: (kind, afterMs) =>
          kind === refused && afterMs === 30_000
            ? new Response('', { status: 429, headers: { 'Retry-After': '30' } })
            : undefined,
        made: [6],
        isPaidFor: true,
        requests: 42,
      }),
    ),
    {
      name: 'every look meets a fault of the server',
      jobsEndAfter: 1,
      trouble: (kind) => (kind === 'status' ? fault() : undefined),
      made: [0],
      code: 'call_refused',
      isPaidFor: true,
      requests: 36,
    },
    ...[1, 20, 54].map(
      (jobsEndAfter): Run => ({
        name: `every read of a finished job meets a fault of the server and the jobs end after ${jobsEndAfter} s`,
        jobsEndAfter,
        trouble: (kind) => (kind === 'job' ? fault() : undefined),
        made: [0],
        code: 'call_refused',
        isPaidFor: true,
        requests: 42,
      }),
    ),
    {
      name: 'the looks at 2 and 6 s and the reads at 14 and 30 s meet a fault of the server',
      jobsEndAfter: 1,
      trouble: (kind, afterMs) =>
        (kind === 'status' && afterMs < 10_000) || (kind === 'job' && afterMs < 40_000)
          ? fault()
          : undefined,
      made: [6],
      isPaidFor: true,
      requests: 42,
    },
  ];

  it.each(RUNS.map((run) => [run.name, run] as const))(
    'are each settled once, and reported once if they are lost, when %s',
    async (_, expected) => {
      const { jobsEndAfter, run, trouble, made, code, isPaidFor, requests } = expected;
      const interview = await openInterview(
        () => ({ ends: 'ready', afterMs: jobsEndAfter * 1000 }),
        { ...EXAMPLE_LIMIT, window: 'sliding' },
      );
      const reports: string[] = [];
      vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!url.startsWith('https://o1.ingest.example.com/')) {
          return await service.fetch(url, init);
        }
        reports.push(JSON.parse(String(init?.body).split('\n')[2] ?? '').tags.code);
        return new Response('{}');
      });

      if (trouble) {
        service.trouble(trouble);
      }

      const refused = run ? await run(interview) : await interview.start().then(() => 0);
      await interview.pass(VOICE_MS + MADE_MS);

      const states = (await interview.readQuestions()).map(({ voice }) => voice.state);
      const madeOf = made.map(
        (_, place) =>
          states
            .slice(place * MAX_QUESTIONS, (place + 1) * MAX_QUESTIONS)
            .filter((state) => state === 'ready').length,
      );
      const lost = states.filter((state) => state === 'failed').length;
      expect(madeOf).toEqual(made);
      expect(lost).toBe(states.length - madeOf.reduce((sum, count) => sum + count, 0));
      expect(reports).toEqual(Array(lost).fill(code));
      expect(refused).toBe(expected.refusedElsewhere ?? 0);
      if (requests !== undefined) {
        expect(service.countFullestMinute()).toBe(requests);
        expect(service.sent.filter(({ isOverLimit }) => isOverLimit)).toEqual([]);
      }
      const holds = await interview.readHolds();
      expect(holds.map(({ settledMicros, callsOpen }) => [settledMicros, callsOpen])).toEqual(
        states.map(() => [isPaidFor ? TEXT_LENGTH * 10 : 0, []]),
      );
    },
  );
});
