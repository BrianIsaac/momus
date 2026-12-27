import { describe, expect, it } from 'vitest';
import { reportCall } from '../../../shared/errors/scrub.ts';
import { completeChat, HedraError, listModels } from '../../../shared/hedra/chat.ts';

const KEY = 'YOUR_KEY_HERE';
const REQUEST = {
  apiKey: KEY,
  model: 'some-model',
  messages: [{ role: 'user', content: 'Hello' }],
  schema: { name: 'said', schema: { type: 'object' } },
  maxTokens: 200,
} as const;

/**
 * Makes a `fetch` that always gives the same reply and remembers what it was sent.
 *
 * @param body - The body of the reply. Anything but a string is sent as JSON.
 * @param status - Its status.
 * @returns The fake and the requests it received.
 */
function fakeFetch(body: unknown, status = 200) {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    sent.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { fetch, sent };
}

/**
 * Runs something that must fail with an error of this client.
 *
 * @param run - What to run.
 * @returns The error.
 */
async function failureOf(run: () => Promise<unknown>): Promise<HedraError> {
  const error = await run().then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HedraError);
  return error as HedraError;
}

describe('asking for a completion', () => {
  const reply = {
    choices: [{ message: { content: '{"result":null}' } }],
    usage: { prompt_tokens: 310, completion_tokens: 12 },
  };

  it('sends the request the documentation describes', async () => {
    const { fetch, sent } = fakeFetch(reply);
    const { signal } = new AbortController();
    await completeChat({ ...REQUEST, fetch, signal });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.hedra.com/v3/chat/completions');
    expect(sent[0]?.init.method).toBe('POST');
    expect(sent[0]?.init.signal).toBe(signal);
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(sent[0]?.init.body))).toEqual({
      model: 'some-model',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 200,
      reasoning_effort: 'minimal',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'said', strict: true, schema: { type: 'object' } },
      },
    });
  });

  it('gives the text and the tokens used', async () => {
    const { fetch } = fakeFetch(reply);

    expect(await completeChat({ ...REQUEST, fetch })).toEqual({
      text: '{"result":null}',
      usage: { inputTokens: 310, outputTokens: 12 },
    });
  });

  it('gives the text even when the reply does not say what it used', async () => {
    const { fetch } = fakeFetch({ choices: reply.choices });

    expect(await completeChat({ ...REQUEST, fetch })).toEqual({
      text: '{"result":null}',
      usage: null,
    });
  });

  it.each([
    ['no choices', {}],
    ['an empty list of choices', { choices: [] }],
    ['no text', { choices: [{ message: { content: null } }] }],
    ['no JSON', '<html>'],
  ])('calls a reply with %s unreadable', async (_, body) => {
    const { fetch } = fakeFetch(body);
    const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

    expect(error.kind).toBe('unreadable');
    expect(error.status).toBe(200);
  });

  it('says why a request was refused, without the key', async () => {
    const { fetch } = fakeFetch({ error: { message: `No such key: ${KEY}` } }, 401);
    const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

    expect(error.kind).toBe('refused');
    expect(error.status).toBe(401);
    expect(error.message).toBe('Hedra refused the request (401): No such key: [key]');
  });

  it.each([408, 504])('is reported as too slow when it is answered with %i', async (status) => {
    const { fetch } = fakeFetch({ error: { message: 'Hello' } }, status);
    const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

    expect(error).toMatchObject({ kind: 'timeout', status });
    expect(reportCall('hedra_questions', error).tags).toEqual({
      code: 'call_timed_out',
      status: `${status}`,
    });
  });

  it.each([400, 401, 402, 403, 404, 409, 413, 422, 429, 500, 502, 503, 529])(
    'is reported as refused when it is answered with %i',
    async (status) => {
      const { fetch } = fakeFetch({ error: { message: 'Hello' } }, status);
      const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

      expect(error).toMatchObject({ kind: 'refused', status });
      expect(reportCall('hedra_questions', error).tags).toEqual({
        code: 'call_refused',
        status: `${status}`,
      });
    },
  );

  it('keeps a long reason short, and does without one', async () => {
    const long = await failureOf(() =>
      completeChat({ ...REQUEST, ...fakeFetch('x'.repeat(5_000), 500) }),
    );
    const silent = await failureOf(() => completeChat({ ...REQUEST, ...fakeFetch('', 503) }));

    expect(long.message.length).toBeLessThan(300);
    expect(silent.message).toBe('Hedra refused the request (503).');
  });

  it('says so when Hedra cannot be reached', async () => {
    const fetch = async (): Promise<Response> => {
      throw new TypeError('fetch failed');
    };
    const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

    expect(error.kind).toBe('unreachable');
    expect(error.status).toBeNull();
    expect(error.message).toBe('Hedra cannot be reached: fetch failed');
  });

  it('leaves the key out when the request itself is refused by fetch', async () => {
    const fetch = async (): Promise<Response> => {
      throw new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`);
    };
    const error = await failureOf(() => completeChat({ ...REQUEST, fetch }));

    expect(error.message).toBe(
      'Hedra cannot be reached: Headers.append: "Bearer [key]" is an invalid header value.',
    );
  });

  it('lets an aborted request end as one', async () => {
    const fetch = async (): Promise<Response> => {
      throw new DOMException('Aborted.', 'AbortError');
    };

    await expect(
      completeChat({ ...REQUEST, fetch, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('asking which models are offered', () => {
  it('asks with the key', async () => {
    const { fetch, sent } = fakeFetch({ data: [] });
    await listModels({ fetch, apiKey: KEY });

    expect(sent[0]?.url).toBe('https://api.hedra.com/v3/models');
    expect(sent[0]?.init.method).toBe('GET');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
  });

  it.each([
    ['a list under "data"', { data: [{ id: 'one' }, { id: 'two' }] }],
    ['a list under "models"', { models: [{ slug: 'one' }, { name: 'two' }] }],
    ['a plain list of names', ['one', 'two']],
  ])('reads the names from %s', async (_, body) => {
    expect(await listModels({ ...fakeFetch(body), apiKey: KEY })).toEqual(['one', 'two']);
  });

  it.each([
    ['is not a list', { offered: 'many' }],
    ['names nothing', { data: [{ price: 1 }] }],
    ['is not JSON', '<html>'],
  ])('calls a reply that %s unreadable', async (_, body) => {
    const error = await failureOf(() => listModels({ ...fakeFetch(body), apiKey: KEY }));

    expect(error.kind).toBe('unreadable');
  });

  it('says so when the key is refused', async () => {
    const error = await failureOf(() => listModels({ ...fakeFetch('', 403), apiKey: KEY }));

    expect(error).toMatchObject({ kind: 'refused', status: 403 });
  });
});
