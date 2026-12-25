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
  type Sent,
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
    /** Lets time pass, and all that was planned for it happen. */
    pass: async (ms: number) => {
      for (let passed = 0; passed <= ms; passed += STEP_MS) {
        await vi.advanceTimersByTimeAsync(Math.min(STEP_MS, ms - passed));
        await new Promise((resolve) => realTimeout(resolve, 0));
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

  /** Counts the requests with the key in the fullest minute. */
  function countFullestMinute(sent: readonly Sent[]): number {
    const times = sent.filter(({ headers }) => headers.has('Authorization')).map(({ at }) => at);
    return Math.max(
      ...times.map((from) => times.filter((at) => at >= from && at < from + 60_000).length),
    );
  }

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
      expect(countFullestMinute(service.sent)).toBe(EXAMPLE_LIMIT.requests - OTHER_CALLS);
    },
  );
});
