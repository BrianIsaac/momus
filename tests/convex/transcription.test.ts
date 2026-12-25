import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { LIMITS } from '../../convex/spend';
import { TRANSCRIPTION } from '../../shared/policy/contentPolicy';
import type { Price, Service } from '../../shared/spend/prices';
import { modules } from './modules';

/** A made-up price of one millionth of a dollar a second, so that an amount reads as seconds. */
vi.mock('../../shared/spend/prices', async (importOriginal) => {
  const real = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  const source = { page: 'https://example.com/pricing', readOn: '2026-12-25' };
  const second: Price = { rates: { second: { micros: 1, per: 1 } }, source };
  return { ...real, PRICES: { ...real.PRICES, assemblyai_transcription: second } };
});

const KEY = 'made-up';
const send = vi.fn<typeof fetch>();

type Backend = ReturnType<typeof openBackend>;

/** Opens an empty backend. */
function openBackend() {
  return convexTest(schema, modules);
}

/**
 * Starts a session. Every test of this file starts its session here.
 *
 * @param backend - Where to start it.
 * @returns The secret of the session.
 */
async function startSession(backend: Backend): Promise<string> {
  return await backend.action(api.sessions.start, { microphone: true });
}

/**
 * Starts a session and takes it to where its first question is being answered.
 *
 * @returns The backend and the secret of the session.
 */
async function openAnswer() {
  const backend = openBackend();
  const secret = await startSession(backend);
  await backend.mutation(api.questions.writePlaceholders, { secret });
  for (const step of ['asking', 'answering'] as const) {
    await backend.mutation(api.sessions.move, { secret, to: { stage: 'live', question: 0, step } });
  }
  return { backend, secret };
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

/** Reads the one request that was sent. */
function readRequest() {
  const [url, init] = send.mock.calls[0] ?? [];
  return { url, init, body: JSON.parse(String(init?.body)) };
}

beforeEach(() => {
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
  vi.stubEnv('ASSEMBLYAI_API_KEY', KEY);
  send.mockReset().mockImplementation(async () => Response.json({ token: 'a token' }));
  vi.stubGlobal('fetch', send);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the token', () => {
  it('is asked for with the key, where the page will connect, and given to the page', async () => {
    const { backend, secret } = await openAnswer();

    await expect(backend.action(api.transcription.token, { secret })).resolves.toBe('a token');

    const { url, init } = readRequest();
    expect(url).toBe(`${TRANSCRIPTION.token}/v1/token`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe(KEY);
  });

  it('opens a connection of three minutes at most, soon, and nothing but transcription', async () => {
    const { backend, secret } = await openAnswer();

    await backend.action(api.transcription.token, { secret });

    const off = { enabled: false };
    expect(readRequest().body).toEqual({
      product: 'streaming',
      expires_in_seconds: 30,
      max_session_duration_seconds: LIMITS.assemblyai_transcription?.seconds,
      access: { speech_to_speech: off, sync: off, dictation: off, tts: off, llm_gateway: off },
    });
  });

  it('is held for in full before it is asked for', async () => {
    const { backend, secret } = await openAnswer();
    const seen: number[] = [];
    send.mockImplementation(async () => {
      seen.push(await readCommitted(backend));
      return Response.json({ token: 'a token' });
    });

    await backend.action(api.transcription.token, { secret });

    expect(seen).toEqual([180]);
  });

  it('is settled before the page has it, with the minute the provider may add', async () => {
    const { backend, secret } = await openAnswer();

    await backend.action(api.transcription.token, { secret });

    expect(await readCommitted(backend)).toBe(240);
    const holds = await backend.run((ctx) => ctx.db.query('spendHolds').collect());
    expect(holds).toMatchObject([{ callsOpen: [], settledMicros: 240 }]);
  });

  it('counts the same when the session is deleted straight afterwards', async () => {
    const { backend, secret } = await openAnswer();
    await backend.action(api.transcription.token, { secret });

    await backend.mutation(api.retention.end, { secret });

    expect(await readCommitted(backend)).toBe(240);
    expect(await backend.run((ctx) => ctx.db.query('spendHolds').collect())).toEqual([]);
  });
});

describe('without a token', () => {
  it.each([
    ['a refusal', async () => new Response(`no such key: ${KEY}`, { status: 401 })],
    ['a reply with no token', async () => Response.json({ detail: 'nothing' })],
    ['an empty token', async () => Response.json({ token: '' })],
    ['a reply that is not JSON', async () => new Response('<html>')],
    ['no reply', async () => Promise.reject(new TypeError('fetch failed'))],
  ])('%s costs nothing, and the failure does not repeat the key', async (_, reply) => {
    const { backend, secret } = await openAnswer();
    send.mockImplementation(reply);

    const failure = await backend.action(api.transcription.token, { secret }).catch(String);

    expect(failure).toContain('AssemblyAI');
    expect(failure).not.toContain(KEY);
    expect(await readCommitted(backend)).toBe(0);
  });

  it('gives up on a provider that does not reply', async () => {
    const { backend, secret } = await openAnswer();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    send.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          void vi.advanceTimersByTimeAsync(10_000);
        }),
    );

    await expect(backend.action(api.transcription.token, { secret })).rejects.toThrow('AssemblyAI');

    expect(await readCommitted(backend)).toBe(0);
  });
});

describe('a failure to get a token', () => {
  /** What unit 6 plants. None of it may be found in a report. */
  const WORDS = 'Bronagh Example of 14 Acacia Avenue cut the bill';
  const PRIVATE = /Bronagh|Acacia|bill|made-up/;

  beforeEach(() => {
    vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  });

  /**
   * Asks for a token while AssemblyAI does one thing, and Sentry takes what it is sent.
   *
   * @param provider - What AssemblyAI does.
   * @returns What failed, the reports, and what the day had counted when each of them left.
   */
  async function askWith(provider: (init?: RequestInit) => Promise<Response>) {
    const { backend, secret } = await openAnswer();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const reports: string[] = [];
    const counted: number[] = [];
    send.mockImplementation(async (url, init) => {
      if (String(url).startsWith(TRANSCRIPTION.token)) {
        return await provider(init);
      }
      reports.push(String(init?.body));
      counted.push(await readCommitted(backend));
      return new Response('{}');
    });
    const failure = await backend.action(api.transcription.token, { secret }).catch(String);
    return { failure, reports, counted };
  }

  it.each<[string, string, string | undefined, () => Promise<Response>]>([
    [
      'a refusal',
      'call_refused',
      '401',
      async () => new Response(`${WORDS} ${KEY}`, { status: 401 }),
    ],
    [
      'a timeout of AssemblyAI',
      'call_timed_out',
      '408',
      async () => Response.json({ error: `${WORDS} ${KEY}` }, { status: 408 }),
    ],
    [
      'a timeout of the gateway of AssemblyAI',
      'call_timed_out',
      '504',
      async () => new Response(`${WORDS} ${KEY}`, { status: 504 }),
    ],
    [
      'an unreachable host',
      'call_unreachable',
      undefined,
      async () => Promise.reject(new TypeError(WORDS)),
    ],
    [
      'a reply that breaks off',
      'call_unreachable',
      undefined,
      async () =>
        new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError(WORDS)) })),
    ],
    [
      'a reply that is not JSON',
      'call_unreadable',
      undefined,
      async () => new Response(`<html>${WORDS}`),
    ],
    [
      'a reply with no token',
      'call_unreadable',
      undefined,
      async () => Response.json({ detail: WORDS }),
    ],
    [
      'an empty token',
      'call_unreadable',
      undefined,
      async () => Response.json({ token: '', detail: WORDS }),
    ],
  ])('%s is reported once as %s, after it is settled at nothing', async (_, code, status, does) => {
    const { failure, reports, counted } = await askWith(does);

    expect(failure).toContain('AssemblyAI');
    expect(failure).not.toMatch(PRIVATE);
    expect(reports).toHaveLength(1);
    const report = JSON.parse(reports[0]?.split('\n')[2] ?? '');
    expect(report.tags).toEqual({ code, ...(status && { status }) });
    expect(report.transaction).toBe('assemblyai_transcription');
    expect(reports[0]).not.toMatch(PRIVATE);
    expect(counted).toEqual([0]);
  });

  it('a provider that does not reply is reported once as call_timed_out', async () => {
    const { reports, counted } = await askWith(
      (init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error(WORDS)));
          void vi.advanceTimersByTimeAsync(10_000);
        }),
    );

    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('"tags":{"code":"call_timed_out"}');
    expect(reports[0]).not.toMatch(PRIVATE);
    expect(counted).toEqual([0]);
  });
});

describe('no request is sent', () => {
  it('when the key is missing, and the sentence names it', async () => {
    vi.stubEnv('ASSEMBLYAI_API_KEY', ' ');
    const { backend, secret } = await openAnswer();

    await expect(backend.action(api.transcription.token, { secret })).rejects.toThrow(
      'ASSEMBLYAI_API_KEY is not set',
    );

    expect(send).not.toHaveBeenCalled();
    expect(await readCommitted(backend)).toBe(0);
  });

  it('when no cap is set', async () => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    const { backend, secret } = await openAnswer();

    await expect(backend.action(api.transcription.token, { secret })).rejects.toThrow(
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    );

    expect(send).not.toHaveBeenCalled();
  });

  it('for a secret that opens no session', async () => {
    const { backend } = await openAnswer();

    await expect(
      backend.action(api.transcription.token, { secret: 'f'.repeat(64) }),
    ).rejects.toThrow('This interview has ended');

    expect(send).not.toHaveBeenCalled();
  });

  it('before the question is being answered, or after', async () => {
    const backend = openBackend();
    const secret = await startSession(backend);
    const ask = () => backend.action(api.transcription.token, { secret });
    await expect(ask()).rejects.toThrow('not being answered');
    await backend.mutation(api.questions.writePlaceholders, { secret });
    await expect(ask()).rejects.toThrow('not being answered');
    for (const step of ['asking', 'answering', 'reviewing'] as const) {
      const to = { stage: 'live', question: 0, step } as const;
      await backend.mutation(api.sessions.move, { secret, to });
      if (step !== 'answering') {
        await expect(ask()).rejects.toThrow('not being answered');
      }
    }

    expect(send).not.toHaveBeenCalled();
  });

  it('a third time for one answer', async () => {
    const { backend, secret } = await openAnswer();
    await backend.action(api.transcription.token, { secret });
    await backend.action(api.transcription.token, { secret });

    await expect(backend.action(api.transcription.token, { secret })).rejects.toThrow(
      'This interview has used all it may of one of its services.',
    );

    expect(send).toHaveBeenCalledTimes(2);
  });
});

it('takes the answer of the question in hand, not that of an earlier one', async () => {
  const { backend, secret } = await openAnswer();
  for (const [question, step] of [
    [0, 'reviewing'],
    [0, 'done'],
    [1, 'asking'],
    [1, 'answering'],
  ] as const) {
    await backend.mutation(api.sessions.move, { secret, to: { stage: 'live', question, step } });
  }

  const found = await backend.query(internal.transcription.findOpenAnswer, { secret });

  const answers = await backend.run((ctx) => ctx.db.query('answers').collect());
  expect(answers).toHaveLength(2);
  expect(found).toBe(answers[1]?._id);
});
