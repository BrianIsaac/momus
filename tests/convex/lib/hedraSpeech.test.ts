import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { hedraSpeech, LOOK_MS, VOICE_MS } from '../../../convex/lib/hedraSpeech';
import { toRedacted } from '../../../convex/lib/redacted';
import schema from '../../../convex/schema';
import type { Price, Service } from '../../../shared/spend/prices';
import { type FakeSpeech, fakeSpeech, REPLIES } from '../../fixtures/speech/fakeSpeech';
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

let service: FakeSpeech;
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
      const sound = await hedraSpeech(ctx, session, toRedacted(TEXT));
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a voice that is made', () => {
  it('is asked for once, looked at every second and fetched, and costs its characters', async () => {
    service = fakeSpeech(() => ({ ends: 'ready', looks: 2 }));
    const opened = await openBackend();
    const from = Date.now();

    const { sound } = await speak(opened);

    expect(sound).toEqual({ type: 'audio/mpeg', text: 'the sound' });
    expect(service.sent.map(({ method, url, at }) => [method, url, at - from])).toEqual([
      ['POST', 'https://api.hedra.com/v3/models/elevenlabs-v3', 0],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', LOOK_MS],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', 2 * LOOK_MS],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1/status', 3 * LOOK_MS],
      ['GET', 'https://api.hedra.com/v3/jobs/job_1', 3 * LOOK_MS],
      ['GET', REPLIES.completed.outputs[0]?.url, 3 * LOOK_MS],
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

  it.each([
    ['a look cannot connect', 'status', () => Promise.reject(new TypeError('No.'))],
    ['a look meets a fault of the server', 'status', reply('', 503)],
    ['a look times out at the gateway', 'status', reply('', 504)],
    ['the job cannot be read at first', 'job', reply('', 500)],
    ['the download meets a fault', 'file', reply('', 500)],
  ] as const)('is still made when %s, a second later', async (_, kind, fault) => {
    service.interrupt(kind, fault);
    const opened = await openBackend();

    const { sound, tookMs } = await speak(opened);

    expect(sound?.text).toBe('the sound');
    expect(tookMs).toBe(3 * LOOK_MS);
    expect(await readCost(opened)).toBe(FULL);
    expect(reports).toEqual([]);
  });

  it('waits as long as it is told to when there are too many requests', async () => {
    service.interrupt(
      'status',
      () => new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
    );

    const { sound, tookMs } = await speak(await openBackend());

    expect(sound?.text).toBe('the sound');
    expect(tookMs).toBe(9 * LOOK_MS);
  });
});

describe('a voice that is not made', () => {
  it('is cut off at 60 seconds, reported as a timeout and counted in full', async () => {
    service = fakeSpeech(() => ({ ends: 'never' }));
    const opened = await openBackend();

    const { error, tookMs } = await speak(opened);

    expect(error).toMatchObject({ kind: 'timeout', message: 'Hedra did not reply in time.' });
    expect(tookMs).toBe(VOICE_MS);
    expect(service.sent.length).toBeGreaterThan(55);
    expect(await readCost(opened)).toBe(FULL);
    expectReport('call_timed_out');
  });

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
    expect(tookMs).toBe(LOOK_MS);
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

describe('a voice that may not be made', () => {
  it.each([
    ['HEDRA_API_KEY', 'HEDRA_API_KEY is not set, so no voice can be made.'],
    ['HEDRA_VOICE_ID', 'HEDRA_VOICE_ID is not set, so no voice can be made.'],
    ['DAILY_SPEND_CAP_CENTS', 'DAILY_SPEND_CAP_CENTS is not set to an amount'],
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
