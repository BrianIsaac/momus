import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LabelledAnswer, loadAnswers } from '../../harness/fixtures.ts';
import { main, measure, type Setup } from '../../harness/run.ts';
import type { Fetch } from '../../shared/hedra/chat.ts';
import { MOST_MISSED_NUDGES } from '../../shared/nudge/rules.ts';
import { scriptedJudge } from '../../shared/nudge/scriptedJudge.ts';
import type { Said } from '../../shared/nudge/types.ts';

const ANSWERS = loadAnswers();
const KEY = 'YOUR_KEY_HERE';
const MISSED_NUDGES_COUNT = Number.isFinite(MOST_MISSED_NUDGES);
/** Takes `import.meta.main` away before the command is read, as on a Node that never had it. */
const WITHOUT_MAIN = `data:text/javascript,${encodeURIComponent(`
  import { registerHooks } from 'node:module';
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      return url.endsWith('/harness/run.ts')
        ? { ...loaded, source: 'delete import.meta.main;' + loaded.source }
        : loaded;
    },
  });
`)}`;

/** One call that the faked Hedra was sent. */
interface HedraCall {
  readonly question: string;
  /** The words of the answer so far. */
  readonly heard: string;
  readonly signal: AbortSignal | null | undefined;
  readonly pass: number;
  /** Its number within the pass, counted from 1. */
  readonly call: number;
}

/**
 * Measures with the scripted judge on a clock of its own.
 *
 * @param setup - What is to differ.
 * @returns Whether the pass mark was met, and what was printed.
 */
async function measureWith(setup: Partial<Setup>): Promise<{ met: boolean; output: string }> {
  let time = 0;
  const wait = async (ms: number): Promise<void> => {
    time += ms;
  };
  const printed: string[] = [];
  const met = await measure({
    answers: ANSWERS,
    now: () => time,
    print: (text) => printed.push(text),
    judgeFor: (answer) => scriptedJudge(answer, { wait }),
    ...setup,
  });
  return { met, output: printed.join('\n') };
}

/**
 * Runs the command with a faked Hedra.
 *
 * @param options - The settings, the models offered, and what each completion replies. Without a
 *   reply every completion is refused.
 * @returns The exit code, what was printed, and the addresses called.
 */
async function runLive(options: {
  env?: Record<string, string>;
  models?: Response;
  complete?: (call: HedraCall) => Response | Promise<Response>;
}) {
  const {
    env = { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'one' },
    models = Response.json({ data: [{ id: 'one' }, { id: 'two' }] }),
    complete = () => new Response('', { status: 500 }),
  } = options;
  const printed: string[] = [];
  const called: string[] = [];
  let last = { question: '', pass: 0, call: 0 };
  const fetch: Fetch = async (url, { body, signal }) => {
    called.push(url.replace('https://api.hedra.com', ''));
    if (url.endsWith('/models')) {
      return models;
    }
    const { question, answerSoFar } = JSON.parse(JSON.parse(String(body)).messages[1].content);
    const isNewPass = question !== last.question && question === ANSWERS.written[0]?.question;
    last = isNewPass
      ? { question, pass: last.pass + 1, call: 1 }
      : { question, pass: last.pass, call: last.call + 1 };
    return complete({ ...last, heard: answerSoFar, signal });
  };
  const code = await main({ args: ['--live'], env, fetch, print: (text) => printed.push(text) });
  return { code, output: printed.join('\n'), called };
}

/**
 * Makes a completion of Hedra.
 *
 * @param content - What the model wrote.
 * @returns The reply.
 */
function completion(content: string): Response {
  return Response.json({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 1 },
  });
}

/**
 * Replies as a model that is always right would. The timers must be faked.
 *
 * @param call - What Hedra was sent.
 * @param takesMs - How long it takes.
 * @returns The reply, once that time has passed.
 */
async function replyRightly({ question, heard }: HedraCall, takesMs = 600): Promise<Response> {
  const answer = ANSWERS.written.find((written) => written.question === question);
  if (!answer) {
    throw new Error(`No answer has the question "${question}".`);
  }
  const wait = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  const said = await scriptedJudge(answer, { takesMs, wait }).judge(
    { question, asks: answer.asks, heard },
    new AbortController().signal,
  );
  return completion(JSON.stringify(said));
}

/**
 * Never replies, as a line that has gone dead. The timers must be faked.
 *
 * @param call - What Hedra was sent.
 * @returns A promise that fails only when the caller stops waiting.
 */
function neverReply({ signal }: HedraCall): Promise<Response> {
  const reply = new Promise<Response>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  void vi.advanceTimersByTimeAsync(60_000);
  return reply;
}

/**
 * Starts Node without any key.
 *
 * @param args - What Node is given.
 * @returns The exit code and what it printed.
 */
function spawnCommand(args: readonly string[]) {
  const { HEDRA_API_KEY: _key, HEDRA_TEXT_MODEL: _model, ...env } = process.env;
  const { status, stdout } = spawnSync(process.execPath, args, { encoding: 'utf8', env });
  return { status, stdout };
}

/**
 * Runs the command as a person would, without any key.
 *
 * @param args - Its arguments.
 * @returns The exit code and what it printed.
 */
function runCommand(...args: string[]) {
  return spawnCommand(['harness/run.ts', ...args]);
}

describe('the command', () => {
  it('passes with the scripted judge and exits 0', () => {
    const { status, stdout } = runCommand();

    expect(stdout).toContain('PASSED: 3 of 3 passes');
    expect(stdout.match(/6 of 6 hit, 0 missed/g)).toHaveLength(3);
    expect(status).toBe(0);
  });

  it('plays the stops instead when it is told to, and exits 0', () => {
    const { status, stdout } = runCommand('--stops');

    expect(stdout).toContain('Stops before 40 seconds');
    expect(stdout).not.toContain('Pass 1');
    expect(status).toBe(0);
  });

  it('says which key the live run is missing and exits 1', () => {
    const { status, stdout } = runCommand('--live');

    expect(stdout).toContain('HEDRA_API_KEY is missing');
    expect(status).toBe(1);
  });

  it('refuses an option it does not know', () => {
    expect(runCommand('--life')).toMatchObject({
      status: 1,
      stdout: expect.stringContaining('--life'),
    });
  });

  it.each([
    { args: [], status: 0, says: 'PASSED: 3 of 3 passes' },
    { args: ['--live'], status: 1, says: 'HEDRA_API_KEY is missing' },
  ])('runs with $args on a Node without import.meta.main, and exits $status', (expected) => {
    const { args, status, says } = expected;
    const result = spawnCommand(['--import', WITHOUT_MAIN, 'harness/run.ts', ...args]);

    expect(result.stdout).toContain(says);
    expect(result.status).toBe(status);
  });

  it('runs when it is started through a link', () => {
    const folder = mkdtempSync(join(tmpdir(), 'momus-run-'));
    try {
      const link = join(folder, 'measure.ts');
      symlinkSync(resolve('harness/run.ts'), link);

      expect(spawnCommand([link, '--live'])).toMatchObject({
        status: 1,
        stdout: expect.stringContaining('HEDRA_API_KEY is missing'),
      });
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it('does nothing when it is only imported', () => {
    const load = "await import('./harness/run.ts')";
    const { status, stdout } = spawnCommand([
      '--input-type=module',
      '--eval',
      load,
      'no-such-file',
    ]);

    expect(stdout).toBe('');
    expect(status).toBe(0);
  });
});

describe('the exit code', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is 0 when the model is always right', async () => {
    const { code, output } = await runLive({ complete: (call) => replyRightly(call) });

    expect(output).toContain('PASSED: 3 of 3 passes');
    expect(output.match(/6 of 6 hit, 0 missed/g)).toHaveLength(3);
    expect(output.match(/13 calls, middle 600 ms, slowest 600 ms/g)).toHaveLength(3);
    expect(code).toBe(0);
  });

  it('is 0 when one call is lost in each pass', async () => {
    const { code, output } = await runLive({
      complete: (call) =>
        call.call === 1 ? new Response('', { status: 500 }) : replyRightly(call),
    });

    expect(output.match(/Lost: 1 \(1 errors/g)).toHaveLength(3);
    expect(output).toContain('PASSED: 3 of 3 passes');
    expect(code).toBe(0);
  });

  it('is 1 when two calls are lost in one pass', async () => {
    const { code, output } = await runLive({
      complete: (call) =>
        call.pass === 2 && call.call <= 2 ? new Response('', { status: 500 }) : replyRightly(call),
    });

    expect(output.match(/NOT MET/g)).toHaveLength(1);
    expect(output).toContain('Lost: 2 (2 errors');
    expect(output).toContain('FAILED: 2 of 3 passes');
    expect(code).toBe(1);
  });

  it.each([
    {
      name: 'every call ends in an error',
      complete: () => new Response('', { status: 500 }),
      lost: 'Lost: 19 (19 errors, 0 timeouts, 0 malformed replies, 0 nudges',
    },
    {
      name: 'every call ends in a timeout',
      complete: neverReply,
      lost: 'Lost: 19 (0 errors, 19 timeouts, 0 malformed replies, 0 nudges',
    },
    {
      name: 'every reply is malformed',
      complete: () => completion('Nothing is missing.'),
      lost: 'Lost: 19 (0 errors, 0 timeouts, 19 malformed replies, 0 nudges',
    },
    {
      name: 'every right reply takes three seconds',
      complete: (call: HedraCall) => replyRightly(call, 3_000),
      lost: 'Lost: 19 (0 errors, 19 timeouts, 0 malformed replies, 0 nudges',
    },
    {
      name: 'every right reply takes just under three seconds',
      complete: (call: HedraCall) => replyRightly(call, 2_999),
      lost: 'Lost: 8 (0 errors, 0 timeouts, 0 malformed replies, 8 nudges',
    },
  ])('is 1 when $name', async ({ complete, lost }) => {
    const { code, output } = await runLive({ complete });

    expect(output).toContain('NOT MET: at most 1 lost');
    expect(output.split(lost)).toHaveLength(4);
    expect(output).toContain('FAILED: 0 of 3 passes');
    expect(code).toBe(1);
  });

  it.runIf(MISSED_NUDGES_COUNT)(
    'is 1, for missed nudges alone, when the judge says everything has been said',
    async () => {
      const { code, output } = await runLive({
        complete: ({ heard }) => {
          const quote = heard.split(' ').at(-1) as string;
          const said: Said = { ownPart: quote, specifics: quote, result: quote };
          return completion(JSON.stringify(said));
        },
      });

      expect(output).toContain('Lost: 0 ');
      expect(output).toContain('Quotes not found: 0');
      expect(output.match(/NOT MET/g)).toHaveLength(3);
      expect(output).toContain(`NOT MET: at most ${MOST_MISSED_NUDGES} missed`);
      expect(code).toBe(1);
    },
  );
});

describe('a run that is out of calls', () => {
  it('ends there, and fails', async () => {
    const { met, output } = await measureWith({ stopped: () => true });

    expect(met).toBe(false);
    expect(output).toContain('Stopped');
    expect(output).not.toContain('Pass 1');
  });
});

describe('recorded answers', () => {
  it('are printed apart and never change the outcome', async () => {
    const [first] = ANSWERS.written as [LabelledAnswer];
    const expected = [1, 2, 3].map((earnedAfterWord) => ({
      kind: 'wrap_up' as const,
      earnedAfterWord,
    }));
    const recorded = [{ ...first, id: 'spoken', origin: 'recorded' as const, expected }];
    const { met, output } = await measureWith({ answers: { ...ANSWERS, recorded } });

    expect(met).toBe(true);
    expect(output).toContain('Recorded answers (1)');
    expect(output.match(/6 of 6 hit/g)).toHaveLength(3);
    expect(output).toContain('0 of 3 hit, 3 missed');
  });
});

describe('the live run', () => {
  it('asks which models are offered before it sends anything else', async () => {
    const { code, output, called } = await runLive({
      env: { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'three' },
    });

    expect(code).toBe(1);
    expect(called).toEqual(['/v3/models']);
    expect(output).toContain('Hedra does not offer three');
    expect(output).toContain('Hedra offers: one, two.');
  });

  it('lists the models when none is chosen', async () => {
    const { code, output, called } = await runLive({ env: { HEDRA_API_KEY: KEY } });

    expect(code).toBe(1);
    expect(called).toEqual(['/v3/models']);
    expect(output).toContain('HEDRA_TEXT_MODEL is missing');
    expect(output).toContain('one, two');
  });

  it('stops at a key that is refused', async () => {
    const { code, output, called } = await runLive({ models: new Response('', { status: 401 }) });

    expect(code).toBe(1);
    expect(called).toEqual(['/v3/models']);
    expect(output).toContain('401');
    expect(output).not.toContain(KEY);
  });

  it('goes on with the chosen model when the list cannot be read', async () => {
    const { output, called } = await runLive({ models: new Response('<html>') });

    expect(output).toContain('is not known');
    expect(called).toContain('/v3/chat/completions');
  });

  it('fails when every call is refused, with the counts, the reason and what was used', async () => {
    const { code, output, called } = await runLive({});

    expect(code).toBe(1);
    expect(output).toMatch(/Lost: (\d+) \(\1 errors/);
    expect(output).toContain('Hedra refused the request (500)');
    expect(output).toContain(`Used ${called.length - 1} calls, 0 input tokens`);
  });

  it('counts tokens, and finds quotes nobody said', async () => {
    const { code, output } = await runLive({
      complete: () => completion('{"ownPart":null,"specifics":null,"result":"made up"}'),
    });

    expect(output).toContain('Lost: 0 ');
    expect(output).toMatch(/Quotes not found: [1-9]/);
    expect(output).toMatch(/Used (\d+) calls, \d+0 input tokens and \1 output tokens/);
    // Only the limit on missed nudges stops a judge like this one.
    expect(code).toBe(MISSED_NUDGES_COUNT ? 1 : 0);
  });
});

describe('the replay trial', () => {
  it('checks every cut alongside every written pass and shows times for each earned line', () => {
    const { status, stdout } = runCommand('--trial');
    expect(status).toBe(0);
    expect(stdout.match(/6 of 6 hit, 0 missed/g)).toHaveLength(3);
    expect(stdout.match(/11 of 11 as they should be/g)).toHaveLength(3);
    expect(stdout.match(/result said: no line/g)).toHaveLength(6);
    expect(stdout).toMatch(/draft=null.*fallback=absent.*ask=\d+ ms.*reply=\d+ ms.*display=\d+ ms/);
  });
});

it.each([
  { options: [], expected: 'glm-5.3-flash' },
  { options: ['--model=alternative'], expected: 'alternative' },
])(
  'sends only written fixtures to $expected and counts losses on stops',
  async ({ options, expected }) => {
    const printed: string[] = [];
    const requests: string[] = [];
    const models = new Set<string>();
    const code = await main({
      args: ['--live', '--trial', ...options],
      env: { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'glm-5.3-flash' },
      print: (text) => printed.push(text),
      fetch: async (url, init) => {
        requests.push(url);
        const body = JSON.parse(String(init.body));
        models.add(body.model);
        const { question, answerSoFar } = JSON.parse(body.messages[1].content);
        const answer = ANSWERS.written.find((item) => item.question === question);
        if (
          !answer?.words
            .map((w) => w.text)
            .join(' ')
            .startsWith(answerSoFar)
        )
          throw new Error('Unexpected input');
        return new Response('', { status: 500 });
      },
    });
    expect(code).toBe(1);
    expect(models).toEqual(new Set([expected]));
    expect(requests.length).toBeLessThanOrEqual(150);
    expect(requests.every((url) => url.endsWith('/chat/completions'))).toBe(true);
    expect(printed.join('\n')).toContain('FAILED: 0 of 3 passes');
    expect(printed.join('\n')).not.toContain('Unexpected input');
  },
);

it.each([
  { args: ['--live', '--model=alternative'] },
  { args: ['--trial', '--model=alternative'] },
  { args: ['--live', '--trial', '--model='] },
  { args: ['--live', '--trial', '--model=one', '--model=two'] },
])('refuses $args before sending a request', async ({ args }) => {
  const fetch = vi.fn<Fetch>();
  const code = await main({
    args,
    env: { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'glm-5.3-flash' },
    print: vi.fn(),
    fetch,
  });
  expect(code).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('still measures ordinary pauses when only stops may ask for a topic', async () => {
  const requests: string[][] = [];
  const output: string[] = [];
  await main({
    args: ['--live', '--trial', '--stops'],
    env: { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'glm-5.3-flash' },
    print: (line) => output.push(line),
    fetch: async (_, init) => {
      const body = JSON.parse(String(init.body));
      requests.push(body.response_format.json_schema.schema.required);
      return new Response('', { status: 500 });
    },
  });
  expect(requests).toContainEqual(['ownPart']);
  expect(requests).toContainEqual(['result']);
  expect(requests).toContainEqual(['result', 'topic']);
  expect(
    requests
      .filter((fields) => fields.includes('topic'))
      .every((fields) => fields.length === 2 && fields[0] === 'result'),
  ).toBe(true);
  expect(output.filter((line) => line.startsWith('Full trial'))).toHaveLength(3);
});
