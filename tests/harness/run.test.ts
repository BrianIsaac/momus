import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type LabelledAnswer, loadAnswers } from '../../harness/fixtures.ts';
import { main, measure, type Setup } from '../../harness/run.ts';
import type { Fetch } from '../../shared/hedra/chat.ts';
import { MOST_MISSED_NUDGES } from '../../shared/nudge/rules.ts';
import { scriptedJudge } from '../../shared/nudge/scriptedJudge.ts';
import { type FailureKind, type Judge, JudgeFailure } from '../../shared/nudge/types.ts';

const ANSWERS = loadAnswers();
const KEY = 'YOUR_KEY_HERE';

/**
 * Measures the ten answers with a judge that differs from the scripted one.
 *
 * @param change - Makes the judge. It gets the scripted one, the pass, and the number of the call in
 *   that pass, counted from 1.
 * @param setup - Anything else to set.
 * @returns Whether the pass mark was met, and what was printed.
 */
async function measureWith(
  change: (scripted: Judge, pass: number, nextCall: () => number) => Judge,
  { takesMs = 600, ...setup }: Partial<Setup> & { takesMs?: number } = {},
): Promise<{ met: boolean; output: string }> {
  let time = 0;
  const wait = async (ms: number): Promise<void> => {
    time += ms;
  };
  const calls = new Map<number, number>();
  const printed: string[] = [];
  const met = await measure({
    answers: ANSWERS,
    now: () => time,
    print: (text) => printed.push(text),
    judgeFor: (answer: LabelledAnswer, pass: number) =>
      change(scriptedJudge(answer, { wait, takesMs }), pass, () => {
        const call = (calls.get(pass) ?? 0) + 1;
        calls.set(pass, call);
        return call;
      }),
    ...setup,
  });
  return { met, output: printed.join('\n') };
}

/**
 * Fails chosen calls of every judge.
 *
 * @param kind - How they fail.
 * @param chosen - Says which calls, by pass and number.
 * @returns What `measureWith` needs.
 */
function failing(kind: FailureKind, chosen: (pass: number, call: number) => boolean) {
  return (scripted: Judge, pass: number, nextCall: () => number): Judge => ({
    judge: async (input, signal) => {
      if (chosen(pass, nextCall())) {
        throw new JudgeFailure(kind, 'It broke.');
      }
      return scripted.judge(input, signal);
    },
  });
}

/**
 * Runs the command with a faked Hedra.
 *
 * @param options - The settings, the models offered, and what each completion replies.
 * @returns The exit code, what was printed, and the addresses called.
 */
async function runLive(options: {
  env?: Record<string, string>;
  models?: Response;
  complete?: () => Response;
}) {
  const { env = { HEDRA_API_KEY: KEY, HEDRA_TEXT_MODEL: 'one' }, complete } = options;
  const { models = Response.json({ data: [{ id: 'one' }, { id: 'two' }] }) } = options;
  const printed: string[] = [];
  const called: string[] = [];
  const fetch: Fetch = async (url) => {
    called.push(url.replace('https://api.hedra.com', ''));
    return url.endsWith('/models') ? models : (complete?.() ?? new Response('', { status: 500 }));
  };
  const code = await main({ args: ['--live'], env, fetch, print: (text) => printed.push(text) });
  return { code, output: printed.join('\n'), called };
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
});

describe('the command on a Node that does not say which file was started', () => {
  /** Takes `import.meta.main` away before the command is read, as in a Node that never had it. */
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

  it.each([
    { args: [], status: 0, says: 'PASSED: 3 of 3 passes' },
    { args: ['--live'], status: 1, says: 'HEDRA_API_KEY is missing' },
  ])('still runs, and exits $status, with the arguments $args', ({ args, status, says }) => {
    const result = spawnCommand(['--import', WITHOUT_MAIN, 'harness/run.ts', ...args]);

    expect(result.stdout).toContain(says);
    expect(result.status).toBe(status);
  });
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
  const { status, stdout } = spawnCommand([
    '--input-type=module',
    '--eval',
    "await import('./harness/run.ts')",
    'no-such-file',
  ]);

  expect(stdout).toBe('');
  expect(status).toBe(0);
});

describe('a run that must fail', () => {
  it.each(['error', 'timeout', 'malformed'] as const)(
    'fails when every call ends in %s',
    async (kind) => {
      const { met, output } = await measureWith(failing(kind, () => true));

      expect(met).toBe(false);
      expect(output).toContain('NOT MET: at most 1 lost');
      expect(output).toContain('FAILED: 0 of 3 passes');
    },
  );

  it.each([3_000, 3_100])('fails when every reply takes %i ms', async (takesMs) => {
    const { met, output } = await measureWith((scripted) => scripted, { takesMs });

    expect(met).toBe(false);
    expect(output).toContain('met:     at most 1 false');
    expect(output).toContain('NOT MET: at most 1 lost');
  });

  it('allows one lost in each pass, and fails on two in a single pass', async () => {
    const one = await measureWith(failing('error', (_, call) => call === 1));
    const two = await measureWith(failing('error', (pass, call) => pass === 2 && call <= 2));

    expect(one.met).toBe(true);
    expect(two.met).toBe(false);
    expect(two.output).toContain('FAILED: 2 of 3 passes');
  });

  it.runIf(Number.isFinite(MOST_MISSED_NUDGES))(
    'fails on missed nudges alone when the judge says everything has been said',
    async () => {
      const { met, output } = await measureWith((scripted) => ({
        judge: async (input, signal) => {
          await scripted.judge(input, signal);
          const quote = input.heard.split(' ').at(-1) as string;
          return { ownPart: quote, specifics: quote, result: quote };
        },
      }));

      expect(met).toBe(false);
      expect(output).toContain('Lost: 0 ');
      expect(output).toContain('Quotes not found: 0');
      expect(output.match(/NOT MET/g)).toHaveLength(3);
      expect(output).toContain(`NOT MET: at most ${MOST_MISSED_NUDGES} missed`);
    },
  );

  it('fails, and ends, when the calls run out', async () => {
    const { met, output } = await measureWith((scripted) => scripted, { stopped: () => true });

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
    const { met, output } = await measureWith((scripted) => scripted, {
      answers: { ...ANSWERS, recorded },
    });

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
    const { output } = await runLive({
      complete: () =>
        Response.json({
          choices: [
            { message: { content: '{"ownPart":null,"specifics":null,"result":"made up"}' } },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 1 },
        }),
    });

    expect(output).toContain('Lost: 0 ');
    expect(output).toMatch(/Quotes not found: [1-9]/);
    expect(output).toMatch(/Used (\d+) calls, \d+0 input tokens and \1 output tokens/);
  });
});
