import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  hedraText,
  TextFailure,
  type TextJob,
  type TextRequest,
  textOrder,
} from '../../../convex/lib/hedraText';
import { type RedactedText, toRedacted } from '../../../convex/lib/redacted';
import schema from '../../../convex/schema';
import { UnreadableFeedback } from '../../../shared/feedback/parse';
import { UnreadableReply } from '../../../shared/questions/parse';
import type { Price, Service } from '../../../shared/spend/prices';
import { hedraBody } from '../../fixtures/jobPosts/load';
import { modules } from '../modules';

/** Made-up prices, so that these tests hold whatever the real ones become. */
vi.mock('../../../shared/spend/prices', async (importOriginal) => {
  const text: Price = {
    rates: { inputToken: { micros: 1, per: 1 }, outputToken: { micros: 2, per: 1 } },
    model: 'a-model',
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  const PRICES = {
    ...original.PRICES,
    hedra_questions: text,
    hedra_judge: text,
    hedra_feedback: text,
  };
  return { ...original, PRICES };
});

/** Opens a backend that holds one session with one answer. */
async function openBackend() {
  const backend = convexTest(schema, modules);
  const ids = await backend.run(async (ctx) => {
    const session = await ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + 60_000,
    });
    const question = await ctx.db.insert('questions', {
      session,
      order: 0,
      text: 'A question',
      asks: [],
      because: '',
      voice: { state: 'waiting' },
    });
    const answer = await ctx.db.insert('answers', {
      session,
      question,
      transcript: '',
      nudges: [],
      judgeCallsLeft: 15,
    });
    return { session, answer };
  });
  return { backend, ...ids };
}

type Backend = Awaited<ReturnType<typeof openBackend>>['backend'];

/**
 * Writes a request.
 *
 * @param job - What it is for.
 */
function requestFor(job: TextJob): TextRequest {
  return {
    job,
    instructions: 'Our own words.',
    given: [toRedacted('The first.'), toRedacted('The second.')],
    schema: { name: 'a_shape', schema: { type: 'object' } },
    maxTokens: 50,
    waitMs: 1000,
  };
}

/**
 * Asks for text inside an action.
 *
 * @param backend - Where to ask.
 * @param job - What it is for.
 */
async function ask(backend: Backend, job: TextJob): Promise<string> {
  return await backend.action((ctx) => hedraText(ctx, requestFor(job)));
}

/**
 * Reads what has been committed today.
 *
 * @param backend - Where to read.
 */
async function readCommitted(backend: Backend): Promise<number> {
  const day = await backend.run((ctx) => ctx.db.query('spendDays').first());
  return day?.committedMicros ?? 0;
}

const send = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_TEXT_MODEL', 'a-model');
  send.mockReset().mockImplementation(async () => new Response(hedraBody('the text')));
  vi.stubGlobal('fetch', send);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('hedraText', () => {
  it('sends our words as instructions and every other text as a message of its own', async () => {
    const { backend, session } = await openBackend();

    await expect(ask(backend, { service: 'hedra_questions', session })).resolves.toBe('the text');

    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('https://api.hedra.com/v3/chat/completions');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'a-model',
      max_tokens: 50,
      messages: [
        { role: 'system', content: 'Our own words.' },
        { role: 'user', content: 'The first.' },
        { role: 'user', content: 'The second.' },
      ],
    });
  });

  it('counts what the call used', async () => {
    const { backend, session } = await openBackend();

    await ask(backend, { service: 'hedra_questions', session });

    expect(await readCommitted(backend)).toBe(900 + 2 * 300);
  });

  it('counts the worst case when the reply does not say what it used', async () => {
    const { backend, session } = await openBackend();
    send.mockResolvedValue(new Response('{"choices":[{"message":{"content":"the text"}}]}'));
    const job: TextJob = { service: 'hedra_questions', session };

    await ask(backend, job);

    const { worst } = textOrder(requestFor(job));
    expect(await readCommitted(backend)).toBe((worst.inputToken ?? 0) + 2 * 50);
  });

  it('counts feedback for its answer, and once', async () => {
    const { backend, answer } = await openBackend();
    const job: TextJob = { service: 'hedra_feedback', answer };

    await expect(ask(backend, job)).resolves.toBe('the text');
    await expect(ask(backend, job)).rejects.toThrow('This interview has used all it may');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('takes a call of the judge from the hold that was made for it', async () => {
    const { backend, answer } = await openBackend();
    const job: TextJob = { service: 'hedra_judge', answer };

    await expect(ask(backend, job)).rejects.toThrow('This interview has used all it may');
    expect(send).not.toHaveBeenCalled();
    await backend.mutation(internal.spend.reserve, { ...textOrder(requestFor(job)), calls: 2 });

    await expect(ask(backend, job)).resolves.toBe('the text');
    await expect(ask(backend, job)).resolves.toBe('the text');
    await expect(ask(backend, job)).rejects.toThrow('This interview has used all it may');
  });

  it.each([
    [
      'no cap',
      'DAILY_SPEND_CAP_CENTS',
      '',
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    ],
    ['no room', 'DAILY_SPEND_CAP_CENTS', '0.001', 'momus has reached what it may spend today.'],
    [
      'no key',
      'HEDRA_API_KEY',
      '',
      'HEDRA_API_KEY is not set, so momus cannot ask the text model.',
    ],
    ['no model', 'HEDRA_TEXT_MODEL', ' ', 'HEDRA_TEXT_MODEL is not set, so momus cannot ask'],
    [
      'a model without a price',
      'HEDRA_TEXT_MODEL',
      'b-model',
      'momus cannot use one of its services, because it has no price for it.',
    ],
  ])('makes no call with %s', async (_, name, value, sentence) => {
    vi.stubEnv(name, value);
    const { backend, session } = await openBackend();

    await expect(ask(backend, { service: 'hedra_questions', session })).rejects.toThrow(sentence);

    expect(send).not.toHaveBeenCalled();
    expect(await readCommitted(backend)).toBe(0);
  });

  it.each([
    ['refused', 429, new Response('{"error":{"message":"The first."}}', { status: 429 })],
    ['unreadable', 200, new Response('{"choices":[],"said":"The first."}')],
    ['unreachable', null, new Error('No way to The first.')],
  ])('says that a call was %s, and repeats nothing it was told', async (kind, status, outcome) => {
    const { backend, session } = await openBackend();
    send.mockImplementation(async () => {
      if (outcome instanceof Error) {
        throw outcome;
      }
      return outcome;
    });

    const failure = await ask(backend, { service: 'hedra_questions', session }).catch((e) => e);

    expect(failure).toBeInstanceOf(TextFailure);
    expect(failure).toMatchObject({ kind, status });
    expect(`${failure.message}${failure.stack}${failure.cause}`).not.toContain('The first.');
  });

  it('gives up on a call that takes too long', async () => {
    const { backend, session } = await openBackend();
    send.mockImplementation(
      (_, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const request = { ...requestFor({ service: 'hedra_questions', session }), waitMs: 5 };

    await expect(backend.action((ctx) => hedraText(ctx, request))).rejects.toMatchObject({
      kind: 'timeout',
      message: 'Hedra did not reply in time.',
    });
  });

  it('gives what is read out of the text, and the text itself when nothing reads it', async () => {
    const { backend, session } = await openBackend();
    const request = requestFor({ service: 'hedra_questions', session });

    await expect(
      backend.action((ctx) => hedraText(ctx, request, (text) => ({ length: text.length }))),
    ).resolves.toEqual({ length: 8 });
    await expect(backend.action((ctx) => hedraText(ctx, request))).resolves.toBe('the text');
  });

  it.each([
    ['questions', 'hedra_questions', UnreadableReply],
    ['feedback', 'hedra_feedback', UnreadableFeedback],
    ['a judge', 'hedra_judge', UnreadableReply],
  ] as const)(
    'fails inside the call, which is settled and reported once, when a reply for %s cannot be used',
    async (_, service, Unreadable) => {
      const { backend, session, answer } = await openBackend();
      const planted = 'Bronagh Example of 14 Acacia Avenue cut the bill';
      const reports: { body: string; committed: number }[] = [];
      vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
      send.mockImplementation(async (url, init) => {
        if (String(url).startsWith('https://api.hedra.com/')) {
          return new Response(hedraBody(planted));
        }
        reports.push({ body: String(init?.body), committed: await readCommitted(backend) });
        return new Response('{}');
      });
      const job: TextJob =
        service === 'hedra_questions' ? { service, session } : { service, answer };
      if (service === 'hedra_judge') {
        await backend.mutation(internal.spend.reserve, {
          ...textOrder(requestFor(job)),
          calls: 1,
        });
      }

      const failure = await backend
        .action((ctx) =>
          hedraText(ctx, requestFor(job), () => {
            throw new Unreadable();
          }),
        )
        .catch((error) => error);

      expect(failure).toBeInstanceOf(TextFailure);
      expect(failure).toMatchObject({
        kind: 'unreadable',
        status: null,
        message: new Unreadable().message,
      });
      expect(reports).toHaveLength(1);
      expect(JSON.parse(reports[0]?.body.split('\n')[2] ?? '')).toMatchObject({
        transaction: service,
        tags: { code: 'call_unreadable' },
      });
      expect(reports[0]?.body).not.toMatch(/Bronagh|Acacia|bill|YOUR_KEY_HERE/);
      expect(reports[0]?.committed).toBe(900 + 2 * 300);
    },
  );

  it('takes no text that has not been redacted', () => {
    expectTypeOf<TextRequest['given'][number]>().toEqualTypeOf<RedactedText>();
    const answer = 'an answer' as Id<'answers'>;
    const request: TextRequest = {
      ...requestFor({ service: 'hedra_judge', answer }),
      // @ts-expect-error A plain string has not been redacted.
      given: ['x'],
    };
    expect(request.given).toEqual(['x']);
  });
});

describe('textOrder', () => {
  it('counts every text that is sent, the shape included, at a token a byte or more', () => {
    const job: TextJob = { service: 'hedra_judge', answer: 'an answer' as Id<'answers'> };
    const bytes = 'Our own words.The first.The second.{"type":"object"}'.length;

    const { worst, model, service } = textOrder(requestFor(job));

    expect(worst.inputToken).toBeGreaterThanOrEqual(bytes);
    const longer = {
      ...requestFor(job),
      schema: { name: 'a_shape', schema: { type: 'x'.repeat(500) } },
    };
    expect(textOrder(longer).worst.inputToken).toBeGreaterThanOrEqual(
      500 + bytes - 'object'.length,
    );
    expect(worst.outputToken).toBe(50);
    expect({ model, service }).toEqual({ model: 'a-model', service: 'hedra_judge' });
  });
});
