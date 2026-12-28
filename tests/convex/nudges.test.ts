import { convexTest } from 'convex-test';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { MAX_HEARD_LENGTH } from '../../convex/nudges';
import schema from '../../convex/schema';
import { ADAPTIVE_STOP_LINES, buildMessages, replySchema } from '../../shared/nudge/prompt';
import { RULES } from '../../shared/nudge/rules';
import type { Part } from '../../shared/nudge/types';
import { redact } from '../../shared/redact/redact';
import type { Price, Service } from '../../shared/spend/prices';
import { hedraBody } from '../fixtures/jobPosts/load';
import { modules } from './modules';

const deployment = vi.hoisted(() => ({ enabled: undefined as boolean | undefined }));
vi.mock('../../shared/nudge/prompt', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../shared/nudge/prompt')>();
  return {
    ...original,
    get ADAPTIVE_STOP_LINES() {
      return deployment.enabled ?? original.ADAPTIVE_STOP_LINES;
    },
  };
});

/** Made-up prices: one millionth of a dollar a token. */
vi.mock('../../shared/spend/prices', async (importOriginal) => {
  const text: Price = {
    rates: { inputToken: { micros: 1, per: 1 }, outputToken: { micros: 1, per: 1 } },
    model: 'a-model',
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  return { ...original, PRICES: { ...original.PRICES, hedra_judge: text } };
});

const QUESTION = 'Tell me about a project that nearly missed its deadline.';
const ALL_PARTS: Part[] = ['ownPart', 'specifics', 'result'];
const HEARD = 'We were late, so I rewrote the parser over a weekend.';
const SAID = { ownPart: 'I rewrote the parser', specifics: 'over a weekend', result: null };
/** What `hedraBody` says a call used. */
const USED = 900 + 300;

const send = vi.fn<typeof fetch>();

/**
 * Starts a session and takes it to where its first question is being answered.
 *
 * @param asks - What the question asks for.
 */
async function openAnswer(asks: Part[] = ALL_PARTS) {
  const backend = convexTest(schema, modules);
  const secret = await backend.action(api.sessions.start, { microphone: true });
  const session = await backend.run(async (ctx) => (await ctx.db.query('sessions').first())?._id);
  await backend.mutation(internal.questions.write, {
    session: session ?? expect.fail('there is no session'),
    questions: [
      { text: QUESTION, asks, because: '' },
      { text: 'And another?', asks, because: '' },
    ],
  });
  const move = async (question: number, step: 'asking' | 'answering' | 'reviewing' | 'done') => {
    await backend.mutation(api.sessions.move, { secret, to: { stage: 'live', question, step } });
  };
  await move(0, 'asking');
  await move(0, 'answering');
  return {
    backend,
    secret,
    move,
    open: () => backend.mutation(api.nudges.open, { secret, question: 0 }),
    judge: (heard = HEARD) => backend.action(api.nudges.judge, { secret, question: 0, heard }),
    close: () => backend.mutation(api.nudges.close, { secret, question: 0 }),
    readHolds: () => backend.run((ctx) => ctx.db.query('spendHolds').collect()),
    readAnswer: () => backend.run((ctx) => ctx.db.query('answers').first()),
    readDays: async () => {
      const days = await backend.run((ctx) => ctx.db.query('spendDays').collect());
      return Object.fromEntries(days.map(({ day, committedMicros }) => [day, committedMicros]));
    },
  };
}

/** Lists the requests that reached Hedra. */
function sentToHedra() {
  return send.mock.calls
    .filter(([url]) => String(url).startsWith('https://api.hedra.com/'))
    .map(([, init]) => JSON.parse(String(init?.body)));
}

/** Lists the reports that reached Sentry, as they were sent. */
function sentToSentry(): string[] {
  return send.mock.calls
    .filter(([url]) => String(url).startsWith('https://o1.ingest.example.com/'))
    .map(([, init]) => String(init?.body));
}

/**
 * Lets Hedra answer every call in one way, while Sentry takes every report.
 *
 * @param reply - What Hedra does.
 */
function letHedra(reply: (init?: RequestInit) => Promise<Response>): void {
  send.mockImplementation(async (url, init) =>
    String(url).startsWith('https://api.hedra.com/') ? await reply(init) : new Response('{}'),
  );
}

/**
 * Waits for a call to fail, and reads what the page is told.
 *
 * @param call - The call.
 */
async function readFailure(call: Promise<unknown>): Promise<unknown> {
  const error = await call.then(
    () => expect.fail('the call went well'),
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  const { data } = error as ConvexError<string>;
  return typeof data === 'string' && data.startsWith('{') ? JSON.parse(data) : data;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 26, 12) });
  deployment.enabled = undefined;
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1000');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_TEXT_MODEL', 'a-model');
  send.mockReset();
  letHedra(async () => new Response(hedraBody(JSON.stringify(SAID))));
  vi.stubGlobal('fetch', send);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nudges.open', () => {
  it('takes one hold for all fifteen calls when the answer starts', async () => {
    const { open, readHolds, readAnswer } = await openAnswer();

    await open();

    const [hold, ...others] = await readHolds();
    expect(others).toEqual([]);
    expect(hold).toMatchObject({ service: 'hedra_judge', calls: 15, callsMade: 0 });
    expect(hold?.answer).toBe((await readAnswer())?._id);
    expect(send).not.toHaveBeenCalled();
  });

  it('takes no second hold for the same answer, however often it is asked', async () => {
    const { open, judge, readHolds } = await openAnswer();

    await Promise.all([open(), open()]);
    await judge();
    await open();

    expect(await readHolds()).toHaveLength(1);
  });

  it('takes no new hold once the nudges of the answer are over', async () => {
    const { open, close, readHolds } = await openAnswer();
    await open();
    await close();

    await expect(open()).rejects.toThrow('The nudges of this answer are over.');

    expect(await readHolds()).toHaveLength(1);
  });

  it('holds at least what the longest answer can cost, in any script', async () => {
    const { open, judge, readHolds } = await openAnswer();
    await open();

    await judge('\u0939'.repeat(MAX_HEARD_LENGTH));

    const [request] = sentToHedra();
    const sent = [...request.messages.map(({ content }: { content: string }) => content)];
    const bytes = new TextEncoder().encode(sent.join('')).length;
    expect(bytes).toBeGreaterThan(3 * MAX_HEARD_LENGTH);
    expect((await readHolds())[0]?.callMicros).toBeGreaterThan(bytes + request.max_tokens);
  });

  it.each([
    [
      'no cap',
      'DAILY_SPEND_CAP_CENTS',
      '',
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    ],
    ['no room', 'DAILY_SPEND_CAP_CENTS', '0.01', 'momus has reached what it may spend today.'],
    ['no key', 'HEDRA_API_KEY', ' ', 'HEDRA_API_KEY is not set, so no nudge can be given.'],
    ['no model', 'HEDRA_TEXT_MODEL', '', 'HEDRA_TEXT_MODEL is not set, so no nudge can be given.'],
    [
      'a model without a price',
      'HEDRA_TEXT_MODEL',
      'b-model',
      'momus cannot use one of its services, because it has no price for it.',
    ],
  ])('is refused with %s, and holds nothing', async (_, name, value, sentence) => {
    const { open, readHolds } = await openAnswer();
    vi.stubEnv(name, value);

    await expect(open()).rejects.toThrow(sentence);

    expect(await readHolds()).toEqual([]);
  });

  it('is refused for a question that is not being answered, and for a wrong secret', async () => {
    const { backend, secret, move, open } = await openAnswer();

    await expect(backend.mutation(api.nudges.open, { secret, question: 1 })).rejects.toThrow(
      'That question is not being answered now.',
    );
    await expect(
      backend.mutation(api.nudges.open, { secret: 'f'.repeat(64), question: 0 }),
    ).rejects.toThrow('This interview has ended');
    await move(0, 'reviewing');
    await expect(open()).rejects.toThrow('That question is not being answered now.');
  });

  it('is refused for the question before the one that is being answered, and so is a call', async () => {
    const { move, open, judge } = await openAnswer();
    await open();
    await move(0, 'reviewing');
    await move(0, 'done');
    await move(1, 'asking');
    await move(1, 'answering');

    await expect(open()).rejects.toThrow('That question is not being answered now.');
    expect(await readFailure(judge())).toMatchObject({ isFinal: true });

    expect(send).not.toHaveBeenCalled();
  });
});

describe('nudges.judge', () => {
  it('gives the page the quotes of the model, and null for what was not said', async () => {
    const { open, judge } = await openAnswer();
    await open();

    await expect(judge()).resolves.toEqual(SAID);
  });

  it('only asks for parts due at this pause that belong to the saved question', async () => {
    const { backend, secret, open } = await openAnswer(['specifics', 'result']);
    await open();
    const reply = await backend.action(api.nudges.judge, {
      secret,
      question: 0,
      heard: HEARD,
      parts: ['ownPart', 'specifics', 'specifics'],
    });

    expect(sentToHedra()[0].response_format.json_schema.schema).toEqual(replySchema(['specifics']));
    expect(reply).toEqual({ ...SAID, ownPart: null });
  });

  it('asks as the harness does: the same words, the shape, 600 tokens and the least reasoning', async () => {
    const { open, judge } = await openAnswer(['specifics', 'result']);
    await open();
    await judge();

    const asks: Part[] = ['specifics', 'result'];
    expect(sentToHedra()).toEqual([
      {
        model: 'a-model',
        messages: buildMessages({ question: QUESTION, asks, heard: HEARD }),
        max_tokens: 600,
        reasoning_effort: 'minimal',
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'said_so_far', strict: true, schema: replySchema(asks) },
        },
      },
    ]);
  });

  it('gives null for a part the question does not ask for, whatever the model says of it', async () => {
    const { open, judge } = await openAnswer(['specifics']);
    await open();

    await expect(judge()).resolves.toEqual({ ...SAID, ownPart: null });
  });

  it('hands the model no name and no contact detail that redaction finds, though the page sent them', async () => {
    const { open, judge } = await openAnswer();
    await open();
    const said = 'My manager Priya Raman said call me on 9123 4567 or priya@example.com, so I did.';

    await judge(said);

    const [request] = sentToHedra();
    const text = JSON.stringify(request);
    expect(text).not.toMatch(/Priya|Raman|9123|4567|example\.com/);
    expect(JSON.parse(request.messages[1].content).answerSoFar).toBe(redact(said));
  });

  it('makes fifteen calls for an answer and no sixteenth, and counts them down', async () => {
    const { open, judge, readAnswer, readHolds, readDays } = await openAnswer();
    await open();

    for (let call = 0; call < 15; call++) {
      await judge();
      expect((await readAnswer())?.judgeCallsLeft).toBe(14 - call);
    }

    expect(await readFailure(judge())).toMatchObject({ kind: 'error', isFinal: true });
    expect(sentToHedra()).toHaveLength(15);
    expect(await readHolds()).toHaveLength(1);
    expect(Object.values(await readDays())).toEqual([15 * USED]);
  });

  it('makes no call when the answer has none left, though its hold has', async () => {
    const { backend, open, judge, readAnswer } = await openAnswer();
    await open();
    const { _id } = (await readAnswer()) ?? expect.fail('there is no answer');
    await backend.run((ctx) => ctx.db.patch(_id, { judgeCallsLeft: 0 }));

    expect(await readFailure(judge())).toMatchObject({
      isFinal: true,
      why: 'This answer has used all the calls it may make.',
    });

    expect(send).not.toHaveBeenCalled();
  });

  it('makes no call for an answer without a hold', async () => {
    const { judge, readHolds } = await openAnswer();

    expect(await readFailure(judge())).toMatchObject({ kind: 'error', isFinal: true });

    expect(send).not.toHaveBeenCalled();
    expect(await readHolds()).toEqual([]);
  });

  it('makes no call once the answer is over, the session is deleted or the secret is wrong', async () => {
    const { backend, secret, move, open, judge } = await openAnswer();
    await open();

    const strange = { secret: 'f'.repeat(64), question: 0, heard: HEARD };
    expect(await readFailure(backend.action(api.nudges.judge, strange))).toMatchObject({
      isFinal: true,
    });
    await move(0, 'reviewing');
    expect(await readFailure(judge())).toMatchObject({ isFinal: true });
    await backend.mutation(api.retention.end, { secret });
    expect(await readFailure(judge())).toMatchObject({ isFinal: true });

    expect(send).not.toHaveBeenCalled();
  });

  it('takes 6,000 characters and no more, before and after redaction', async () => {
    const { open, judge, readAnswer } = await openAnswer();
    await open();
    const fits = `${'so I did '.repeat(700)}`.slice(0, MAX_HEARD_LENGTH - 1).trimEnd();

    expect(MAX_HEARD_LENGTH).toBe(6000);
    await expect(judge(fits)).resolves.toEqual(SAID);
    expect(await readFailure(judge('a'.repeat(6001)))).toMatchObject({ isFinal: true });
    const shrinks = 'Write to priya.raman.jones@example.com. '.repeat(151);
    expect(shrinks.length).toBeGreaterThan(6000);
    expect(redact(shrinks).length).toBeLessThan(6000);
    expect(await readFailure(judge(shrinks))).toMatchObject({ isFinal: true });
    const grows = 'Then Priya left. '.repeat(400).slice(0, 5999);
    expect(redact(grows).length).toBeGreaterThan(6000);
    expect(await readFailure(judge(grows))).toMatchObject({ isFinal: true });

    expect(sentToHedra()).toHaveLength(1);
    expect((await readAnswer())?.judgeCallsLeft).toBe(14);
  });

  it('asks nothing about an answer that redaction gave up, which would read as nothing said', async () => {
    const { open, judge } = await openAnswer();
    await open();

    expect(await readFailure(judge('[contact]'))).toMatchObject({ kind: 'error', isFinal: true });

    expect(send).not.toHaveBeenCalled();
  });
});

describe('wording at an early stop', () => {
  const stop = { question: 0, parts: ['result'] as Part[], heard: HEARD, earlyStop: true };
  const evidence = { ownPart: null, specifics: null, result: null };

  beforeEach(() => {
    deployment.enabled = true;
    letHedra(async () => new Response(hedraBody(JSON.stringify({ ...SAID, topic: 'the parser' }))));
  });

  it('reserves enough for the serialised body of every subset, including escaped controls', async () => {
    const { open, backend, secret, readHolds } = await openAnswer();
    expect(await open()).toBe('stop');
    expect(await open()).toBe('stop');
    const heard = '\u0001'.repeat(MAX_HEARD_LENGTH);
    for (let mask = 0; mask < 8; mask++) {
      const parts = ALL_PARTS.filter((_, i) => mask & (1 << i));
      await backend.action(api.nudges.judge, { secret, question: 0, heard, parts });
    }
    await backend.action(api.nudges.judge, { ...stop, secret, heard });
    const [hold] = await readHolds();
    expect(sentToHedra()).toHaveLength(9);
    for (const request of sentToHedra()) {
      const bytes = new TextEncoder().encode(JSON.stringify(request)).length;
      expect(bytes).toBeGreaterThan(6 * MAX_HEARD_LENGTH);
      expect(hold?.callMicros).toBeGreaterThanOrEqual(bytes + request.max_tokens);
    }
  });

  it('covers escaped text even for a question that can never earn a result', async () => {
    const { open, judge, readHolds } = await openAnswer(['ownPart']);
    expect(await open()).toBeNull();
    await judge('\u0001'.repeat(MAX_HEARD_LENGTH));
    const [request] = sentToHedra();
    const bytes = new TextEncoder().encode(JSON.stringify(request)).length;
    expect((await readHolds())[0]?.callMicros).toBeGreaterThanOrEqual(bytes + request.max_tokens);
  });

  it('asks for the topic only with a dedicated result check and keeps old replies usable', async () => {
    const { open, backend, secret } = await openAnswer();
    await open();
    const ask = (earlyStop?: boolean, parts = stop.parts) =>
      backend.action(api.nudges.judge, { ...stop, secret, parts, earlyStop });
    expect(await ask()).toEqual(evidence);
    expect(await ask(true, ALL_PARTS)).toEqual(SAID);
    expect(await ask(true)).toEqual({ ...evidence, draft: 'What happened to the parser?' });
    letHedra(async () => new Response(hedraBody(JSON.stringify(SAID))));
    expect(await ask(true)).toEqual({ ...evidence, draft: null });
    const [ordinary, several, result] = sentToHedra();
    expect(ordinary.response_format.json_schema.schema).toEqual(replySchema(['result']));
    expect(several.response_format.json_schema.schema).toEqual(replySchema(ALL_PARTS));
    expect(result.messages).toEqual(
      buildMessages({
        question: QUESTION,
        asks: ['result'],
        heard: HEARD,
        trial: 'ordinary',
      }),
    );
    expect(result.response_format.json_schema.schema).toEqual(replySchema(['result'], 'ordinary'));
  });

  it('cannot opt in from the page or use an older, smaller hold after a switch change', async () => {
    deployment.enabled = undefined;
    expect(ADAPTIVE_STOP_LINES).toBe(true);
    deployment.enabled = false;
    const { open, backend, secret } = await openAnswer();
    expect(await open()).toBeNull();
    const ask = () => backend.action(api.nudges.judge, { ...stop, secret });
    expect(await ask()).toEqual(evidence);
    deployment.enabled = true;
    expect(await open()).toBeNull();
    expect(await ask()).toEqual(evidence);
    for (const request of sentToHedra()) {
      expect(request.response_format.json_schema.schema).toEqual(replySchema(['result']));
    }
  });

  it('drops wording if disabled while waiting for evidence', async () => {
    const { open, backend, secret } = await openAnswer();
    await open();
    letHedra(async () => {
      deployment.enabled = false;
      return new Response(hedraBody(JSON.stringify({ ...SAID, topic: 'the parser' })));
    });
    expect(await backend.action(api.nudges.judge, { ...stop, secret })).toEqual(evidence);
    expect(sentToHedra()[0].response_format.json_schema.schema.required).toContain('topic');
  });

  it('sends nothing on refusal or on the sixteenth attempt', async () => {
    const { open, backend, secret } = await openAnswer();
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    await expect(open()).rejects.toThrow();
    const ask = () => backend.action(api.nudges.judge, { ...stop, secret });
    expect(await readFailure(ask())).toMatchObject({ isFinal: true });
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1000');
    const next = await openAnswer();
    await next.open();
    const attempt = () => next.backend.action(api.nudges.judge, { ...stop, secret: next.secret });
    for (let i = 0; i < 15; i++) await attempt();
    expect(await readFailure(attempt())).toMatchObject({ isFinal: true });
    expect(sentToHedra()).toHaveLength(15);
  });
});

describe('a call that fails', () => {
  /** What is planted in the question, the answer and the reply. None may be told or reported. */
  const PLANTED = 'Bronagh Example of 14 Acacia Avenue cut the bill';
  const REFUSAL = { error: { message: PLANTED } };

  beforeEach(() => {
    vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  });

  it.each<[string, string, string, string | null, () => Promise<Response>]>([
    [
      'is refused',
      'error',
      'call_refused',
      '401',
      async () => Response.json(REFUSAL, { status: 401 }),
    ],
    [
      'is turned away',
      'error',
      'call_refused',
      '429',
      async () => Response.json(REFUSAL, { status: 429 }),
    ],
    [
      'finds nobody',
      'error',
      'call_unreachable',
      null,
      async () => Promise.reject(new TypeError(PLANTED)),
    ],
    [
      'is answered late by the gateway',
      'timeout',
      'call_timed_out',
      '504',
      async () => new Response(PLANTED, { status: 504 }),
    ],
    [
      'is answered without a text',
      'malformed',
      'call_unreadable',
      '200',
      async () => Response.json({ choices: [], said: PLANTED }),
    ],
    [
      'is answered with words that are no JSON',
      'malformed',
      'call_unreadable',
      null,
      async () => new Response(hedraBody(PLANTED)),
    ],
    [
      'is answered without one of the parts',
      'malformed',
      'call_unreadable',
      null,
      async () => new Response(hedraBody(JSON.stringify({ ownPart: PLANTED, specifics: null }))),
    ],
    [
      'is answered with a number for a quote',
      'malformed',
      'call_unreadable',
      null,
      async () => new Response(hedraBody(JSON.stringify({ ...SAID, result: 3, said: PLANTED }))),
    ],
  ])(
    'reaches the page as a failure of its kind and is reported once when it %s',
    async (_, kind, code, status, reply) => {
      const { open, judge } = await openAnswer();
      await open();
      letHedra(reply);

      const failure = await readFailure(judge(`${HEARD} ${PLANTED}`));

      expect(failure).toMatchObject({ kind, isFinal: false });
      const reports = sentToSentry();
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain(`"code":"${code}"`);
      expect(reports[0]).toContain('"transaction":"hedra_judge"');
      if (status !== null && status !== '200') {
        expect(reports[0]).toContain(`"status":"${status}"`);
      }
      expect(`${JSON.stringify(failure)}${reports.join('')}`).not.toMatch(
        /Bronagh|Acacia|bill|parser|deadline/,
      );
    },
  );

  it('is given up after three seconds, as a timeout', async () => {
    const { open, judge } = await openAnswer();
    await open();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    letHedra(
      (init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error(PLANTED)));
        }),
    );

    const failure = readFailure(judge());
    await vi.waitFor(() => expect(sentToHedra()).toHaveLength(1), { interval: 0 });
    await vi.advanceTimersByTimeAsync(RULES.giveUpMs - 1);
    expect(sentToSentry()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(await failure).toMatchObject({ kind: 'timeout', isFinal: false });
    expect(sentToSentry()).toHaveLength(1);
    expect(sentToSentry()[0]).toContain('"code":"call_timed_out"');
  });

  it('is paid for at what it used, also when its reply cannot be read', async () => {
    const { open, judge, close, readDays } = await openAnswer();
    await open();
    letHedra(async () => new Response(hedraBody('no JSON')));

    await readFailure(judge());
    await close();

    expect(Object.values(await readDays())).toEqual([USED]);
  });

  it('leaves the next call of the answer its chance', async () => {
    const { open, judge } = await openAnswer();
    await open();
    letHedra(async () => new Response('', { status: 500 }));
    await readFailure(judge());
    letHedra(async () => new Response(hedraBody(JSON.stringify(SAID))));

    await expect(judge()).resolves.toEqual(SAID);
  });

  it('is not what a call that the cap refuses is reported as', async () => {
    const { open, judge } = await openAnswer();
    await open();
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');

    expect(await readFailure(judge())).toMatchObject({ kind: 'error', isFinal: true });

    expect(send).not.toHaveBeenCalled();
  });
});

describe('an answer that runs across the turn of the day (UTC)', () => {
  const NEXT_DAY = Date.UTC(2026, 11, 27, 0, 0, 1);

  /** Opens an answer just before midnight, makes one call, and lets the day turn. */
  async function crossMidnight() {
    vi.setSystemTime(Date.UTC(2026, 11, 26, 23, 59));
    const page = await openAnswer();
    await page.open();
    await page.judge();
    const [hold] = await page.readHolds();
    vi.setSystemTime(NEXT_DAY);
    return { ...page, callMicros: hold?.callMicros ?? 0 };
  }

  it('has what is left counted against the new day at the next call, if there is room for all of it', async () => {
    const { judge, readDays, callMicros } = await crossMidnight();

    await expect(judge()).resolves.toEqual(SAID);

    expect(await readDays()).toEqual({
      '2026-12-26': USED,
      '2026-12-27': 14 * callMicros,
    });
  });

  it('gets no more calls when the new day has no room for all of it, even once there is', async () => {
    const { backend, secret, move, judge, readDays, callMicros } = await crossMidnight();
    const room = (14 * callMicros - 1) / 10_000;
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', String(room));

    expect(await readFailure(judge())).toMatchObject({ kind: 'error', isFinal: true });
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1000');
    expect(await readFailure(judge())).toMatchObject({ kind: 'error', isFinal: true });

    expect(sentToHedra()).toHaveLength(1);
    expect(await readDays()).toEqual({ '2026-12-26': USED });
    await move(0, 'reviewing');
    await move(0, 'done');
    await move(1, 'asking');
    await expect(backend.query(api.sessions.get, { secret })).resolves.toMatchObject({
      state: { question: 1, step: 'asking' },
    });
  });
});

describe('nudges.close', () => {
  it('gives back what was held for calls that were not made, also after the answer', async () => {
    const { open, judge, move, close, readDays } = await openAnswer();
    await open();
    await judge();
    await move(0, 'reviewing');

    await close();
    await close();

    expect(Object.values(await readDays())).toEqual([USED]);
  });

  it('does nothing for an answer without a hold, a question that is not there or a wrong secret', async () => {
    const { backend, secret, close, readHolds } = await openAnswer();

    await close();
    await backend.mutation(api.nudges.close, { secret, question: 7 });
    await backend.mutation(api.nudges.close, { secret: 'no secret', question: 0 });

    expect(await readHolds()).toEqual([]);
  });
});
