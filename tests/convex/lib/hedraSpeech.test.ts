import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { hedraSpeech, VOICE_MS } from '../../../convex/lib/hedraSpeech';
import { toRedacted } from '../../../convex/lib/redacted';
import schema from '../../../convex/schema';
import type { Price, Service } from '../../../shared/spend/prices';
import {
  EXAMPLE_LIMIT,
  type FakeSpeech,
  fakeSpeech,
  type Kind,
  REPLIES,
  type Trouble,
} from '../../fixtures/speech/fakeSpeech';
import { modules } from '../modules';

/** A made-up price, so that these tests hold whatever the real one becomes. */
vi.mock('../../../shared/spend/prices', async (importOriginal) => {
  const speech: Price = {
    rates: { character: { micros: 10, per: 1 } },
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  return { ...original, PRICES: { ...original.PRICES, hedra_speech: speech } };
});

const TEXT = 'What have you built, Bronagh Example?';
const FULL = TEXT.length * 10;
/** Nothing of this may be in a report. */
const PRIVATE = /Bronagh|built|YOUR_KEY_HERE|a-voice|files\.example|job_/;

/** When a job is looked at, counted from asking for it. */
const LOOKS_AT = [2000, 6000, 14_000, 30_000, 55_000] as const;

let service: FakeSpeech;
/** How often a call was settled. */
let settlements: number;
/** Each report to Sentry, with how many calls were not settled yet as it left. */
let reports: { readonly text: string; readonly open: number }[];

/** Opens a backend with one session, and gives what a test asks of it. */
async function openBackend() {
  const backend = convexTest(schema, modules);
  // The first call loads the module of the cap, which takes real time that the clock here has not.
  await backend.query(api.spend.hasRoom, { day: '2026-12-25' });
  const session = await backend.run((ctx) =>
    ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'ready' },
      sample: false,
      expiresAt: Date.now() + 10 * VOICE_MS,
    }),
  );
  const readHolds = () => backend.run((ctx) => ctx.db.query('spendHolds').collect());
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!url.startsWith('https://o1.ingest.example.com/')) {
      return await service.fetch(url, init);
    }
    const open = (await readHolds()).flatMap(({ callsOpen }) => callsOpen).length;
    reports.push({ text: String(init?.body), open });
    return new Response('{}');
  });
  return { backend, session, readHolds };
}

type Opened = Awaited<ReturnType<typeof openBackend>>;

/**
 * Has the text spoken, and lets the time pass that it takes.
 *
 * @param opened - The backend and its session.
 * @returns The sound, or what was thrown, and how long it took.
 */
async function speak({ backend, session }: Opened) {
  const from = Date.now();
  const made = backend
    .action(async (ctx) => {
      const runMutation: typeof ctx.runMutation = (mutation, ...args) => {
        settlements += args[0] && 'used' in args[0] ? 1 : 0;
        return ctx.runMutation(mutation, ...args);
      };
      const sound = await hedraSpeech({ runMutation }, session, toRedacted(TEXT));
      return { type: sound.type, text: await sound.text() };
    })
    .then(
      (sound) => ({ sound, error: null, tookMs: Date.now() - from }),
      (error: unknown) => ({ sound: null, error, tookMs: Date.now() - from }),
    );
  await vi.advanceTimersByTimeAsync(2 * VOICE_MS);
  return await made;
}

/** Reads what the one hold of the session came to. */
async function readCost({ readHolds }: Opened): Promise<number | undefined> {
  const [hold] = await readHolds();
  expect(hold).toMatchObject({ service: 'hedra_speech', calls: 1, callsOpen: [] });
  expect(settlements).toBe(1);
  return hold?.settledMicros;
}

/**
 * Looks at the one report there should be.
 *
 * @param code - The code it should carry.
 */
function expectReport(code: string): void {
  expect(reports).toHaveLength(1);
  const [{ text, open } = expect.fail('there is no report')] = reports;
  expect(JSON.parse(text.split('\n')[2] ?? '')).toMatchObject({
    transaction: 'hedra_speech',
    tags: { code },
  });
  expect(text).not.toMatch(PRIVATE);
  expect(open).toBe(0);
}

/**
 * Makes a reply of the service.
 *
 * @param body - What it holds, as JSON unless it is text.
 * @param status - The HTTP status.
 */
function reply(body: unknown, status = 200): () => Response {
  return () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

/** Turns a request away as Hedra's reference shows it, when there have been too many. */
const tooMany = (): Response =>
  new Response('', { status: 429, headers: { 'Retry-After': EXAMPLE_LIMIT.retryAfter } });

/** Reads when each request was sent, counted from the first. */
const readTimes = (): number[] => service.sent.map(({ at }) => at - (service.sent[0]?.at ?? 0));

/**
 * Makes the reply about a finished job with another first output.
 *
 * @param change - What is different about the output.
 */
function finishedWith(change: Record<string, unknown>): () => Response {
  return reply({ ...REPLIES.completed, outputs: [{ ...REPLIES.completed.outputs[0], ...change }] });
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 9) });
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '100');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_VOICE_ID', 'a-voice');
  vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  service = fakeSpeech();
  reports = [];
  settlements = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a voice that is made', () => {
  it('is asked for once, looked at after 2, 6 and 14 seconds and fetched, and costs its characters', async () => {
    service = fakeSpeech(() => ({ ends: 'ready', looks: 2 }));
    const opened = await openBackend();
    const from = Date.now();

    const { sound } = await speak(opened);

    expect(sound).toEqual({ type: 'audio/mpeg', text: 'the sound' });
    expect(service.sent.map(({ method, url, at }) => [method, url, at - from])).toEqual([
      ['POST', 'https://api.hedra.com/v3/models/elevenlabs-v3', 0],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', LOOKS_AT[0]],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', LOOKS_AT[1]],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', LOOKS_AT[2]],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1', LOOKS_AT[2]],
      ['GET', REPLIES.completed.outputs[0]?.url, LOOKS_AT[2]],
    ]);
    expect(await readCost(opened)).toBe(FULL);
    expect(reports).toEqual([]);
  });

  it('is asked for with the text and the voice that is set, and nothing else', async () => {
    await speak(await openBackend());

    expect(service.sent[0]?.body).toEqual({ input: { text: TEXT, voice_id: 'a-voice' } });
  });

  it('is fetched without the key, which every other request carries', async () => {
    await speak(await openBackend());

    const keys = service.sent.map(({ headers }) => headers.get('Authorization'));
    expect(keys.at(-1)).toBeNull();
    expect(new Set(keys.slice(0, -1))).toEqual(new Set(['Bearer YOUR_KEY_HERE']));
  });

  it('is sent no square brackets, which the model takes for directions', async () => {
    const { backend, session } = await openBackend();
    const made = backend.action(async (ctx) => {
      await hedraSpeech(ctx, session, toRedacted('[shouts] Why this role?'));
    });
    await vi.advanceTimersByTimeAsync(VOICE_MS);
    await made;

    expect(service.spoken()).toEqual(['shouts  Why this role?']);
  });

  it.each([
    ['no type', {}],
    ['a type that says nothing', { 'Content-Type': 'binary/octet-stream' }],
  ])('has the type the job gave when the file comes with %s', async (_, headers) => {
    const bytes = new TextEncoder().encode('the sound');
    service.interrupt('file', () => new Response(bytes, { headers }));

    const { sound } = await speak(await openBackend());

    expect(sound?.type).toBe('audio/mpeg');
  });

  const [first, second, third] = LOOKS_AT;
  const lookedAtAgain = [0, first, second, third, third, third];
  it.each([
    ['a look cannot connect', 'status', () => Promise.reject(new TypeError('No.')), lookedAtAgain],
    ['a look meets a fault of the server', 'status', reply('', 503), lookedAtAgain],
    ['a look times out at the gateway', 'status', reply('', 504), lookedAtAgain],
    [
      'the job cannot be read at first',
      'job',
      reply('', 500),
      [0, first, second, second, third, third],
    ],
    [
      'the download meets a fault',
      'file',
      reply('', 500),
      [0, first, second, second, second, third],
    ],
  ] as const)(
    'is still made when %s, at the next moment for a look',
    async (_, kind, fault, times) => {
      service.interrupt(kind, fault);
      const opened = await openBackend();

      const { sound, tookMs } = await speak(opened);

      expect(sound?.text).toBe('the sound');
      expect(readTimes()).toEqual(times);
      expect(tookMs).toBe(times.at(-1));
      expect(await readCost(opened)).toBe(FULL);
      expect(reports).toEqual([]);
    },
  );

  it('waits as long as it is told to when there are too many requests', async () => {
    service.interrupt(
      'status',
      () => new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
    );

    const { sound, tookMs } = await speak(await openBackend());

    expect(sound?.text).toBe('the sound');
    expect(readTimes()).toEqual([0, first, first + 7000, third, third, third]);
    expect(tookMs).toBe(third);
  });

  it.each([
    ['a look', 'status', [0, first, first + 30_000, LOOKS_AT[4], LOOKS_AT[4], LOOKS_AT[4]]],
    ['the read of the finished job', 'job', [0, first, second, second, 36_000, 36_000]],
  ] as const)(
    'is still made after 30 seconds when %s is one request too many, and is settled once',
    async (_, kind, times) => {
      service.interrupt(kind, tooMany);
      const opened = await openBackend();

      const { sound } = await speak(opened);

      expect(sound?.text).toBe('the sound');
      expect(readTimes()).toEqual(times);
      expect(await readCost(opened)).toBe(FULL);
      expect(reports).toEqual([]);
    },
  );

  it('is looked at when it would have been had asking for it not taken 20 seconds', async () => {
    service.interrupt('submit', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      return new Response(JSON.stringify({ job_id: 'job_1' }), { status: 202 });
    });
    service.interrupt('status', reply({ status: 'COMPLETED' }));
    service.interrupt('job', reply(REPLIES.completed));

    expect((await speak(await openBackend())).sound?.text).toBe('the sound');

    expect(readTimes()).toEqual([0, 30_000, 30_000, 30_000]);
  });
});

describe('a voice that is not made', () => {
  it('is cut off at 60 seconds, reported as a timeout and counted in full', async () => {
    service = fakeSpeech(() => ({ ends: 'never' }));
    const opened = await openBackend();

    const { error, tookMs } = await speak(opened);

    expect(error).toMatchObject({ kind: 'timeout', message: 'Hedra did not reply in time.' });
    expect(tookMs).toBe(VOICE_MS);
    expect(readTimes()).toEqual([0, ...LOOKS_AT]);
    expect(await readCost(opened)).toBe(FULL);
    expectReport('call_timed_out');
  });

  it('is lost, reported as a timeout and counted in full when its job ends after the last look', async () => {
    service = fakeSpeech(() => ({ ends: 'ready', afterMs: LOOKS_AT[4] + 1 }));
    const opened = await openBackend();

    const { error, tookMs } = await speak(opened);

    expect(error).toMatchObject({ kind: 'timeout' });
    expect(tookMs).toBe(VOICE_MS);
    expect(await readCost(opened)).toBe(FULL);
    expectReport('call_timed_out');
  });

  it.each([
    ['asking for it', 'submit', [0], 0],
    ['every look', 'status', [0, 2000, 32_000, 55_000], FULL],
    ['every read of the finished job', 'job', [0, 2000, 6000, 6000, 36_000, 55_000], FULL],
  ] as const)(
    'is settled once and reported once as refused when %s is one request too many',
    async (_, kind, times, cost) => {
      service.interrupt(kind, tooMany, tooMany, tooMany);
      const opened = await openBackend();

      expect((await speak(opened)).error).toMatchObject({ kind: 'refused', status: 429 });

      expect(readTimes()).toEqual(times);
      expect(await readCost(opened)).toBe(cost);
      expectReport('call_refused');
    },
  );

  it.each(['submit', 'status', 'job', 'file'] as const)(
    'is cut off at 60 seconds when the request for the %s hangs',
    async (kind) => {
      const opened = await openBackend();
      const pass = service.fetch;
      const hangs = {
        submit: /elevenlabs-v3$/,
        status: /status$/,
        job: /job_1$/,
        file: /^https:\/\/files/,
      };
      service = {
        ...service,
        fetch: (url, init) =>
          hangs[kind].test(String(url))
            ? new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('Aborted.')));
              })
            : pass(url, init),
      };

      const { error, tookMs } = await speak(opened);

      expect(error).toMatchObject({ kind: 'timeout' });
      expect(tookMs).toBe(VOICE_MS);
      expect(await readCost(opened)).toBe(FULL);
      expectReport('call_timed_out');
    },
  );

  it.each([
    ['is refused', { ends: 'failed' }, FULL],
    ['is refused, and cost something', { ends: 'failed', cost: 0.01 }, FULL],
    ['is refused, and says that it cost nothing', { ends: 'failed', cost: 0 }, 0],
  ] as const)('%s when the job fails', async (_, course, cost) => {
    service = fakeSpeech(() => course);
    const opened = await openBackend();

    const { error, tookMs } = await speak(opened);

    expect(error).toMatchObject({ kind: 'refused', message: 'Hedra refused the call.' });
    expect(tookMs).toBe(LOOKS_AT[0]);
    expect(await readCost(opened)).toBe(cost);
    expectReport('call_refused');
  });

  it.each([400, 401, 402, 422, 429])(
    'costs nothing when it is refused with %i as it is asked for',
    async (status) => {
      service.interrupt('submit', reply({ error: { message: TEXT } }, status));
      const opened = await openBackend();

      const { error } = await speak(opened);

      expect(error).toMatchObject({ kind: 'refused', status });
      expect(service.sent).toHaveLength(1);
      expect(await readCost(opened)).toBe(0);
      expectReport('call_refused');
    },
  );

  it.each([
    ['a fault of the server', reply('', 500), 'call_refused'],
    ['a timeout of the gateway', reply('', 504), 'call_timed_out'],
    ['no connection', () => Promise.reject(new TypeError(TEXT)), 'call_unreachable'],
    ['no JSON', reply('Certainly!'), 'call_unreadable'],
    ['no job', reply({ job_id: 7 }, 202), 'call_unreadable'],
    ['an empty name of a job', reply({ job_id: '' }, 202), 'call_unreadable'],
  ])(
    'counts in full when asking for it meets %s, which may have started a job',
    async (_, fault, code) => {
      service.interrupt('submit', fault);
      const opened = await openBackend();

      expect((await speak(opened)).sound).toBeNull();

      expect(service.sent).toHaveLength(1);
      expect(await readCost(opened)).toBe(FULL);
      expectReport(code);
    },
  );

  it.each([
    ['a look that is no JSON', 'status', reply(TEXT)],
    ['a look with a state nobody knows', 'status', reply({ status: TEXT })],
    ['a look without a state', 'status', reply('null')],
    ['a finished job that is no JSON', 'job', reply(TEXT)],
    ['a finished job without a file', 'job', reply({ ...REPLIES.completed, outputs: [] })],
    ['a finished job without a list', 'job', reply({ ...REPLIES.completed, outputs: TEXT })],
    ['a file without a link', 'job', finishedWith({ url: null })],
    ['a link that is none', 'job', finishedWith({ url: TEXT })],
    ['a link without encryption', 'job', finishedWith({ url: 'http://files.example.com/a' })],
    [
      'a page in place of a file',
      'file',
      () => new Response('<p>', { headers: { 'Content-Type': 'text/html' } }),
    ],
    [
      'an empty file',
      'file',
      () => new Response('', { headers: { 'Content-Type': 'audio/mpeg' } }),
    ],
    [
      'a file far too large',
      'file',
      () => new Response(new Uint8Array(10_000_001), { headers: { 'Content-Type': 'audio/mpeg' } }),
    ],
  ] as const)('is reported once as unreadable after %s', async (_, kind, nonsense) => {
    service.interrupt(kind, nonsense);
    const opened = await openBackend();

    expect((await speak(opened)).error).toMatchObject({ kind: 'unreadable' });

    expect(await readCost(opened)).toBe(FULL);
    expectReport('call_unreadable');
  });

  it.each([
    ['a look is refused', 'status', reply('', 403)],
    [
      'the file failed though the job did not',
      'job',
      finishedWith({ status: 'FAILED', url: null }),
    ],
    ['the file is not kept any more', 'job', finishedWith({ status: 'EXPIRED', url: null })],
    ['the link has run out', 'file', reply('', 403)],
  ] as const)('is reported once as refused when %s', async (_, kind, refusal) => {
    service.interrupt(kind, refusal);
    const opened = await openBackend();

    expect((await speak(opened)).error).toMatchObject({ kind: 'refused' });

    expect(await readCost(opened)).toBe(FULL);
    expectReport('call_refused');
  });

  it.each([
    ['too many requests', () => new Response('', { status: 429 }), 'call_refused'],
    ['no connection', () => Promise.reject(new TypeError('No.')), 'call_unreachable'],
  ])('names what went wrong last when every look meets %s', async (_, fault, code) => {
    service.interrupt('status', ...Array.from({ length: 100 }, () => fault));
    const opened = await openBackend();

    expect((await speak(opened)).tookMs).toBe(VOICE_MS);

    expectReport(code);
  });
});

describe('a voice whose request is refused once and told to wait 30 seconds', () => {
  const [at2, at6, at14, at30, at55] = LOOKS_AT;

  it.each([
    ['look at 2 s', 'status', at2, 1000, [0, at2, 32_000, 32_000, 32_000]],
    ['look at 6 s', 'status', at6, 5000, [0, at2, at6, 36_000, 36_000, 36_000]],
    ['look at 14 s', 'status', at14, 13_000, [0, at2, at6, at14, 44_000, 44_000, 44_000]],
    ['look at 30 s', 'status', at30, 20_000, [0, at2, at6, at14, at30, at55, at55, at55]],
    ['read at 2 s', 'job', at2, 1000, [0, at2, at2, 32_000, 32_000]],
    ['read at 6 s', 'job', at6, 5000, [0, at2, at6, at6, 36_000, 36_000]],
    ['read at 14 s', 'job', at14, 13_000, [0, at2, at6, at14, at14, 44_000, 44_000]],
    ['read at 30 s', 'job', at30, 20_000, [0, at2, at6, at14, at30, at30, at55, at55]],
  ] as const)('is still made when that is the %s', async (_, kind, at, endsAt, times) => {
    service = fakeSpeech(() => ({ ends: 'ready', afterMs: endsAt }));
    service.trouble((asked, afterMs) => (asked === kind && afterMs === at ? tooMany() : undefined));
    const opened = await openBackend();

    const { sound } = await speak(opened);

    expect(sound?.text).toBe('the sound');
    expect(readTimes()).toEqual(times);
    expect(await readCost(opened)).toBe(FULL);
    expect(reports).toEqual([]);
  });

  it('is looked at last at 55 seconds, and not before, when the wait it is told would end after 60', async () => {
    service = fakeSpeech(() => ({ ends: 'ready', afterMs: 5000 }));
    service.interrupt('status', reply({ status: 'IN_PROGRESS' }), () =>
      Response.json({}, { status: 429, headers: { 'Retry-After': '56' } }),
    );

    expect((await speak(await openBackend())).sound?.text).toBe('the sound');

    expect(readTimes()).toEqual([0, at2, at6, at55, at55, at55]);
  });
});

describe('a voice whose service is slow', () => {
  const [at2, at6, at14, at30, at55] = LOOKS_AT;
  /** Makes one kind of request that is sent at one moment, or each of them, so much slower. */
  const slow =
    (kind: Kind, byMs: number, at?: number): Trouble =>
    (asked, afterMs) =>
      asked === kind && (at === undefined || at === afterMs) ? byMs : undefined;

  it.each([
    [
      'the look at 30 s takes 26 s and its job ends at 31 s',
      slow('status', 26_000, at30),
      31_000,
      [0, at2, at6, at14, at30, at55, at55, at55],
    ],
    [
      'the look at 2 s is never answered',
      slow('status', 2 * VOICE_MS, at2),
      20_000,
      [0, at2, at55, at55, at55],
    ],
    [
      'the read at 30 s is never answered',
      slow('job', 2 * VOICE_MS, at30),
      20_000,
      [0, at2, at6, at14, at30, at30, at55, at55],
    ],
    [
      'the download at 30 s takes 27 s',
      slow('file', 27_000, at30),
      20_000,
      [0, at2, at6, at14, at30, at30, at30],
    ],
    ['asking for it takes 57 s', slow('submit', 57_000), 20_000, [0, 57_000, 57_000, 57_000]],
    [
      'every reply takes 1 s and its job ends at 54 s',
      () => 1000,
      54_000,
      [0, at2, at6, at14, at30, at55, 56_000, 57_000],
    ],
  ] as const)('is still made when %s', async (_, trouble, endsAt, times) => {
    service = fakeSpeech(() => ({ ends: 'ready', afterMs: endsAt }));
    service.trouble(trouble);
    const opened = await openBackend();

    const { sound } = await speak(opened);

    expect(sound?.text).toBe('the sound');
    expect(readTimes()).toEqual(times);
    expect(await readCost(opened)).toBe(FULL);
    expect(reports).toEqual([]);
  });
});

describe('a finished voice that is lost', () => {
  const [at2, at6, at14, at30, at55] = LOOKS_AT;
  const upTo55 = [0, at2, at6, at14, at30, at55];
  /** Has one kind of request answered with a fault when it is sent at one of these moments. */
  const fails =
    (kind: Kind, make: () => Response, ...at: readonly number[]): Trouble =>
    (asked, afterMs) =>
      asked === kind && at.includes(afterMs) ? make() : undefined;

  it.each([
    ['the look at 55 s is refused', fails('status', tooMany, at55), 40, upTo55, 'call_refused'],
    [
      'the read at 55 s is refused',
      fails('job', tooMany, at55),
      40,
      [...upTo55, at55],
      'call_refused',
    ],
    [
      'the looks at 30 and 55 s are refused',
      fails('status', tooMany, at30, at55),
      20,
      upTo55,
      'call_refused',
    ],
    [
      'the look at 55 s meets a fault of the server',
      fails('status', reply('', 503), at55),
      40,
      upTo55,
      'call_refused',
    ],
    [
      'the read at 55 s meets a fault of the server',
      fails('job', reply('', 503), at55),
      40,
      [...upTo55, at55],
      'call_refused',
    ],
    [
      'the download at 55 s meets a fault of the server',
      fails('file', reply('', 503), at55),
      40,
      [...upTo55, at55, at55],
      'call_refused',
    ],
    [
      'every look takes 27 s',
      (kind: Kind) => (kind === 'status' ? 27_000 : undefined),
      29,
      [0, at2, at30, at55],
      'call_timed_out',
    ],
    [
      'every read takes 27 s',
      (kind: Kind) => (kind === 'job' ? 27_000 : undefined),
      29,
      [0, at2, at6, at14, at30, at30, at55],
      'call_timed_out',
    ],
    [
      'every reply takes 2 s',
      () => 2000,
      54,
      [0, at2, at6, at14, at30, at55, 57_000, 59_000],
      'call_timed_out',
    ],
  ] as const)(
    'is counted in full, settled once and reported once when %s',
    async (_, trouble, endsAfter, times, code) => {
      service = fakeSpeech(() => ({ ends: 'ready', afterMs: endsAfter * 1000 }));
      service.trouble(trouble);
      const opened = await openBackend();

      const { sound, tookMs } = await speak(opened);

      expect(sound).toBeNull();
      expect(readTimes()).toEqual(times);
      expect(tookMs).toBe(VOICE_MS);
      expect(await readCost(opened)).toBe(FULL);
      expectReport(code);
    },
  );
});

describe('a voice whose requests keep failing', () => {
  const [first] = LOOKS_AT;
  /** What a job is sent at the most while no request fails: it is asked for, looked at and read. */
  const MOST_WITH_KEY = 1 + LOOKS_AT.length + 1;
  const FAULTS = [
    ['a 500', reply('', 500), 'call_refused'],
    ['a 503', reply('', 503), 'call_refused'],
    ['a 504', reply('', 504), 'call_timed_out'],
    ['a 429 with no Retry-After', reply('', 429), 'call_refused'],
    [
      'a 503 with a Retry-After of 1',
      () => new Response('', { status: 503, headers: { 'Retry-After': '1' } }),
      'call_refused',
    ],
  ] as const;

  it.each(
    FAULTS.flatMap(([fault, make, code]) =>
      (
        [
          ['every look', 'status', [0, ...LOOKS_AT]],
          ['every read of the finished job', 'job', [0, first, ...LOOKS_AT]],
          ['every download', 'file', [0, first, first, ...LOOKS_AT]],
        ] as const
      ).map(([what, kind, times]) => ({ what, fault, kind, times, make, code })),
    ),
  )(
    'makes a request at each moment for a look and no more when $what meets $fault',
    async ({ kind, times, make, code }) => {
      service = fakeSpeech(() => ({ ends: 'ready', looks: 0 }));
      service.trouble((asked) => (asked === kind ? make() : undefined));
      const opened = await openBackend();

      const { sound, tookMs } = await speak(opened);

      expect(sound).toBeNull();
      expect(readTimes()).toEqual(times);
      expect(service.countFullestMinute()).toBeLessThanOrEqual(MOST_WITH_KEY);
      expect(tookMs).toBe(VOICE_MS);
      expect(await readCost(opened)).toBe(FULL);
      expectReport(code);
    },
  );

  it('sends as many as that when no request fails and its job ends before the last look', async () => {
    service = fakeSpeech(() => ({ ends: 'ready', afterMs: 54_000 }));

    expect((await speak(await openBackend())).sound?.text).toBe('the sound');

    expect(service.countFullestMinute()).toBe(MOST_WITH_KEY);
  });
});

describe('a voice that may not be made', () => {
  it.each([
    ['HEDRA_API_KEY', 'HEDRA_API_KEY is not set, so no voice can be made.'],
    ['HEDRA_VOICE_ID', 'HEDRA_VOICE_ID is not set, so no voice can be made.'],
    [
      'DAILY_SPEND_CAP_CENTS',
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    ],
  ])('is not asked for without %s', async (name, sentence) => {
    vi.stubEnv(name, ' ');
    const opened = await openBackend();

    expect(String((await speak(opened)).error)).toContain(sentence);

    expect(service.sent).toEqual([]);
    expect(await opened.readHolds()).toEqual([]);
    expect(reports).toEqual([]);
  });

  it('is not asked for when there is no room under the cap', async () => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', String((FULL - 1) / 10_000));
    const opened = await openBackend();

    expect(String((await speak(opened)).error)).toContain('has reached what it may spend today');

    expect(service.sent).toEqual([]);
  });

  it('is not asked for in a session that is gone', async () => {
    const opened = await openBackend();
    await opened.backend.run((ctx) => ctx.db.delete(opened.session as Id<'sessions'>));

    expect(String((await speak(opened)).error)).toContain('This interview has ended');

    expect(service.sent).toEqual([]);
  });
});
