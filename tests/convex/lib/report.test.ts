import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postJson, reportFailedCall } from '../../../convex/lib/report';

/** A made-up address, in the form Sentry gives one out. */
const DSN = 'https://abc123@o1.ingest.example.com/42';
const WORDS = 'Bronagh Example of 14 Acacia Avenue cut the bill';
const NOT_REPORTED = [
  ['A failed call was not reported. If this goes on, look at SENTRY_DSN.'],
] as const;

const send = vi.fn<typeof fetch>();
const log = vi.fn();

beforeEach(() => {
  vi.stubEnv('SENTRY_DSN', DSN);
  vi.stubGlobal('fetch', send.mockResolvedValue(new Response('{}')));
  vi.spyOn(console, 'error').mockImplementation(log);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  send.mockReset();
  log.mockReset();
});

describe('postJson', () => {
  const REQUEST = {
    url: 'https://api.example.com/v1/read',
    authorization: 'YOUR_KEY_HERE',
    body: { said: WORDS },
    waitMs: 5000,
  };
  const ask = () => postJson('The provider', REQUEST);

  it('posts JSON with the key and reads the JSON of the reply', async () => {
    send.mockResolvedValue(Response.json({ token: 'a token' }, { status: 201 }));

    await expect(ask()).resolves.toEqual({ status: 201, body: { token: 'a token' } });

    const [url, init] = send.mock.calls[0] ?? expect.fail('nothing was sent');
    expect(url).toBe(REQUEST.url);
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(REQUEST.body) });
    expect(init?.headers).toEqual({
      Authorization: 'YOUR_KEY_HERE',
      'Content-Type': 'application/json',
    });
  });

  it.each([
    ['refused', 429, async () => new Response(WORDS, { status: 429 }), 'refused the call (429).'],
    [
      'unreachable',
      null,
      async () => Promise.reject(new TypeError(WORDS)),
      'could not be reached.',
    ],
    [
      'timeout',
      408,
      async () => new Response(WORDS, { status: 408 }),
      'did not reply in time (408).',
    ],
    [
      'timeout',
      504,
      async () => new Response(WORDS, { status: 504 }),
      'did not reply in time (504).',
    ],
    ['unreadable', 200, async () => new Response(WORDS), 'gave a reply that cannot be read (200).'],
  ])('says that a call was %s, and nothing of what was said', async (kind, status, does, why) => {
    vi.useFakeTimers();
    send.mockImplementation(does);

    const failure = await ask().catch((error) => error);

    expect(failure).toMatchObject({ kind, status, message: `The provider ${why}` });
    expect(`${failure.stack}${failure.cause}`).not.toMatch(/Bronagh|Acacia|bill/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for the whole reply as long as it was told to and no longer', async () => {
    vi.useFakeTimers();
    send.mockImplementation(
      async (_, init) =>
        new Response(
          new ReadableStream({
            start: (stream) =>
              init?.signal?.addEventListener('abort', () => stream.error(new Error(WORDS))),
          }),
        ),
    );
    const failed = vi.fn();
    const asking = ask().catch(failed);

    await vi.advanceTimersByTimeAsync(4999);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await asking;

    expect(failed.mock.calls[0]?.[0]).toMatchObject({
      kind: 'timeout',
      status: null,
      message: 'The provider did not reply in time.',
    });
  });
});

describe('reportFailedCall', () => {
  it('posts one envelope to the project, with nothing of what the error says', async () => {
    await reportFailedCall('hedra_judge', new Error(WORDS, { cause: WORDS }));

    expect(send).toHaveBeenCalledOnce();
    const [url, request] = send.mock.calls[0] ?? expect.fail('nothing was sent');
    expect(url).toBe('https://o1.ingest.example.com/api/42/envelope/');
    expect(request).toEqual({
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': 'Sentry sentry_version=7, sentry_client=momus/1, sentry_key=abc123',
      },
      body: expect.any(String),
    });
    const lines = String(request?.body)
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { event_id: lines[2].event_id, sent_at: expect.any(String) },
      { type: 'event' },
      expect.objectContaining({
        transaction: 'hedra_judge',
        exception: { values: [{ type: 'Error', value: 'A call to a provider failed.' }] },
      }),
    ]);
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/Bronagh|Acacia|bill/);
    expect(log).not.toHaveBeenCalled();
  });

  it('keeps the folder of a Sentry that somebody hosts themselves', async () => {
    vi.stubEnv('SENTRY_DSN', 'https://abc123@errors.example.com/sentry/7');

    await reportFailedCall('nothing', new Error('No.'));

    expect(send.mock.calls[0]?.[0]).toBe('https://errors.example.com/sentry/api/7/envelope/');
  });

  it.each([undefined, '', '  '])('sends nothing when the address is %j', async (address) => {
    vi.stubEnv('SENTRY_DSN', address);

    await reportFailedCall('hedra_judge', new Error('No.'));

    expect(send).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    'abc123',
    'http://abc123@o1.ingest.example.com/42',
    'https://o1.ingest.example.com/42',
    'https://abc123@o1.ingest.example.com/',
  ])('sends nothing to "%s", and never writes it to the log', async (address) => {
    vi.stubEnv('SENTRY_DSN', address);

    await reportFailedCall('hedra_judge', new Error('No.'));

    expect(send).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual(NOT_REPORTED);
  });

  it.each([
    ['cannot be reached', async () => Promise.reject(new TypeError(DSN))],
    ['refuses the report', async () => new Response(DSN, { status: 429 })],
    [
      'fails at once',
      () => {
        throw new Error(DSN);
      },
    ],
  ])('does not throw when Sentry %s', async (_what, reply) => {
    send.mockImplementation(reply);

    await expect(reportFailedCall('hedra_judge', new Error('No.'))).resolves.toBeUndefined();

    expect(log.mock.calls).toEqual(NOT_REPORTED);
  });

  it('does not throw for an error that cannot be read', async () => {
    const trap = {
      get name() {
        throw new Error(WORDS);
      },
    };

    await expect(reportFailedCall('hedra_judge', trap)).resolves.toBeUndefined();

    expect(log.mock.calls).toEqual(NOT_REPORTED);
  });

  it('leaves no clock running once Sentry has replied', async () => {
    vi.useFakeTimers();

    await reportFailedCall('hedra_judge', new Error('No.'));

    expect(send).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits two seconds for Sentry and no longer', async () => {
    vi.useFakeTimers();
    send.mockReturnValue(new Promise(() => {}));
    const done = vi.fn();
    const reporting = reportFailedCall('hedra_judge', new Error('No.')).then(done);

    await vi.advanceTimersByTimeAsync(1999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await reporting;

    expect(done).toHaveBeenCalledOnce();
  });
});
