import { describe, expect, it } from 'vitest';
import { hedraJudge, MOST_CALLS } from '../../harness/hedraJudge.ts';
import type { Fetch } from '../../shared/hedra/chat.ts';
import { askJudge } from '../../shared/nudge/engine.ts';

const INPUT = { question: 'What happened?', asks: ['result'], heard: 'It held.' } as const;

/**
 * Makes a `fetch` that gives the same completion each time.
 *
 * @param content - What the model writes.
 * @param usage - What it says it used.
 * @param status - The HTTP status.
 * @returns The fake, and the bodies it was sent.
 */
function fakeFetch(content: string | null, usage?: unknown, status = 200) {
  const sent: Record<string, unknown>[] = [];
  const fetch: Fetch = async (_, init) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: { content } }], usage }, { status });
  };
  return { fetch, sent };
}

/**
 * Asks a new judge once.
 *
 * @param fetch - How it sends.
 * @returns What came of it.
 */
function ask(fetch: Fetch) {
  const judge = hedraJudge({ fetch, apiKey: 'YOUR_KEY_HERE', model: 'some-model' });
  return askJudge(judge, INPUT, new AbortController().signal);
}

describe('the judge on Hedra', () => {
  it('sends the prompt and the schema with room for 600 tokens, and reads the quotes', async () => {
    const { fetch, sent } = fakeFetch('{"result":"It held."}');
    const outcome = await ask(fetch);

    expect(outcome).toEqual({ said: { ownPart: null, specifics: null, result: 'It held.' } });
    expect(sent[0]).toMatchObject({
      model: 'some-model',
      max_tokens: 600,
      reasoning_effort: 'minimal',
      response_format: { json_schema: { schema: { required: ['result'] } } },
    });
    expect(JSON.stringify(sent[0])).toContain('It held.');
  });

  it.each([
    ['is not JSON', 'The result is missing.'],
    ['holds no text', null],
  ])('counts a reply that %s as malformed', async (_, content) => {
    expect(await ask(fakeFetch(content).fetch)).toMatchObject({ failure: 'malformed' });
  });

  it('counts a refusal and a lost connection as errors, and says why', async () => {
    const lost: Fetch = async () => {
      throw new TypeError('fetch failed');
    };

    expect(await ask(fakeFetch('', undefined, 401).fetch)).toMatchObject({
      failure: 'error',
      reason: expect.stringContaining('401'),
    });
    expect(await ask(lost)).toMatchObject({
      failure: 'error',
      reason: expect.stringContaining('fetch failed'),
    });
  });

  it('counts a call that was given up as a timeout', async () => {
    const controller = new AbortController();
    const hanging: Fetch = (_, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const judge = hedraJudge({ fetch: hanging, apiKey: 'YOUR_KEY_HERE', model: 'some-model' });
    const outcome = askJudge(judge, INPUT, controller.signal);
    controller.abort();

    expect(await outcome).toMatchObject({ failure: 'timeout' });
  });

  it('adds up calls and tokens, and counts replies that do not tell', async () => {
    const usage = { prompt_tokens: 300, completion_tokens: 10 };
    const replies = [usage, usage, undefined];
    const fetch: Fetch = async () =>
      Response.json({
        choices: [{ message: { content: '{"result":null}' } }],
        usage: replies.shift(),
      });
    const judge = hedraJudge({ fetch, apiKey: 'YOUR_KEY_HERE', model: 'some-model' });
    for (let call = 0; call < 3; call++) {
      await judge.judge(INPUT, new AbortController().signal);
    }

    expect(judge.usage).toEqual({
      calls: 3,
      inputTokens: 600,
      outputTokens: 20,
      uncounted: 1,
      stopped: false,
    });
  });

  it('sends nothing more once it has made all its calls', async () => {
    const { fetch, sent } = fakeFetch('{"result":null}');
    const judge = hedraJudge({
      fetch,
      apiKey: 'YOUR_KEY_HERE',
      model: 'some-model',
      mostCalls: 2,
    });
    const { signal } = new AbortController();
    await askJudge(judge, INPUT, signal);
    await askJudge(judge, INPUT, signal);
    const before = judge.usage.stopped;
    const refused = await askJudge(judge, INPUT, signal);

    expect(before).toBe(false);
    expect(refused).toMatchObject({ failure: 'error' });
    expect(judge.usage).toMatchObject({ calls: 2, stopped: true });
    expect(sent).toHaveLength(2);
    expect(MOST_CALLS).toBe(500);
  });
});

describe('trial replies', () => {
  it('asks once for the narrowed evidence and a nullable draft, keeping bad wording out of the evidence', async () => {
    const { fetch, sent } = fakeFetch('{"result":null,"topic":"bookings"}');
    const judge = hedraJudge({ fetch, apiKey: 'unused', model: 'model' });
    const { signal } = new AbortController();
    const outcome = await askJudge(judge, { ...INPUT, trial: 'ordinary' }, signal);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      max_tokens: 600,
      response_format: {
        json_schema: {
          schema: {
            required: ['result', 'topic'],
            properties: { topic: { type: ['string', 'null'] } },
          },
        },
      },
    });
    expect(JSON.stringify(sent[0])).not.toContain('ownPart');
    expect(outcome).toEqual({
      said: { ownPart: null, specifics: null, result: null, draft: 'What happened to bookings?' },
    });
    const closing = await askJudge(judge, { ...INPUT, trial: 'closing' }, signal);
    expect(closing).toMatchObject({ said: { draft: 'Finish with one sentence about bookings.' } });
    expect(JSON.stringify(sent[1])).not.toContain('What happened to X');
  });
});

it('keeps a wrap with no requested parts local in the trial', async () => {
  const { fetch, sent } = fakeFetch(null);
  const judge = hedraJudge({ fetch, apiKey: 'unused', model: 'model' });
  const outcome = await askJudge(
    judge,
    { ...INPUT, asks: [], trial: 'closing' },
    new AbortController().signal,
  );
  expect(sent).toEqual([]);
  expect(outcome).toEqual({ said: { ownPart: null, specifics: null, result: null } });
});
