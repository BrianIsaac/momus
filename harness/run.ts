import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Fetch, HedraError, listModels } from '../shared/hedra/chat.ts';
import { PRICES } from '../shared/spend/prices.ts';
import { PASS_MARK } from '../shared/nudge/rules.ts';
import { scriptedJudge } from '../shared/nudge/scriptedJudge.ts';
import type { Judge } from '../shared/nudge/types.ts';
import { type LabelledAnswer, type LabelledAnswers, loadAnswers } from './fixtures.ts';
import { type HedraJudge, hedraJudge } from './hedraJudge.ts';
import { type Replay, replay } from './replay.ts';
import { reportPass, reportRecorded, reportUsage } from './report.ts';
import { scorePass } from './score.ts';
import { measureStops, trialStops } from './stops.ts';

/** The model to try first. Whether Hedra offers it is not known until a key has asked. */
const FIRST_MODEL = 'deepseek-v4.1-flash';

/** What the measurement needs from outside. */
export interface Setup {
  readonly answers: LabelledAnswers;
  readonly trial?: boolean | 'stops';
  /** Chooses the judge for an answer. Passes are numbered from 1. */
  readonly judgeFor: (answer: LabelledAnswer, pass: number) => Judge;
  /** The clock that times the judge, in milliseconds. */
  readonly now: () => number;
  readonly print: (text: string) => void;
  /** True once no more calls may be made. The run then ends, and fails. */
  readonly stopped?: () => boolean;
}

/** What is measured, once a judge has been chosen: the pass mark, or the stops. */
type Measurement = (setup: Setup) => Promise<boolean>;

/** What the command needs from outside. */
export interface Surroundings {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: Fetch;
  readonly print: (text: string) => void;
}

/**
 * Plays every answer three times and holds each pass against the pass mark.
 *
 * @param setup - The answers, the judge, the clock and where to print.
 * @returns True when all passes met every line.
 */
export async function measure(setup: Setup): Promise<boolean> {
  const { answers, judgeFor, now, print, stopped = () => false } = setup;
  /**
   * Plays some answers, one after another.
   *
   * @param chosen - Which answers.
   * @param pass - The number of the pass.
   * @returns What came of each, or null when the calls ran out.
   */
  const play = async (
    chosen: readonly LabelledAnswer[],
    pass: number,
  ): Promise<Replay[] | null> => {
    const replays: Replay[] = [];
    for (const answer of chosen) {
      replays.push(await replay(answer, judgeFor(answer, pass), now, setup.trial));
      if (stopped()) {
        print('Stopped: the run has made all the calls it may. It fails.');
        return null;
      }
    }
    return replays;
  };

  let passed = 0;
  for (let pass = 1; pass <= PASS_MARK.passes; pass++) {
    const replays = await play(answers.written, pass);
    if (!replays) {
      return false;
    }
    const score = scorePass(replays);
    print(reportPass(`Pass ${pass} of ${PASS_MARK.passes}`, score, replays));
    if (setup.trial) {
      const met = await trialStops(
        replays,
        (answer) => judgeFor(answer, pass),
        now,
        print,
        setup.trial,
      );
      if (stopped()) {
        print('Stopped: the run has made all the calls it may. It fails.');
        return false;
      }
      if (met) passed++;
    } else if (score.passed) passed++;
  }
  if (!setup.trial && answers.recorded.length > 0) {
    const replays = await play(answers.recorded, 1);
    if (!replays) {
      return false;
    }
    print(reportRecorded(scorePass(replays), replays));
  }
  const met = passed === PASS_MARK.passes;
  print(`${met ? 'PASSED' : 'FAILED'}: ${passed} of ${PASS_MARK.passes} passes met the pass mark.`);
  return met;
}

/**
 * Plays the answers broken off before 40 seconds. They have no part in the pass mark.
 *
 * @param setup - The answers, the judge, the clock and where to print.
 * @returns True when the line about the result came where it is owed and nowhere else.
 */
const playStops: Measurement = ({ answers, judgeFor, now, print }) =>
  measureStops({ answers: answers.written, judgeFor: (answer) => judgeFor(answer, 1), now, print });

/**
 * Measures the engine with the judge that answers from the labels. It has a clock of its own, so
 * nothing waits.
 *
 * @param print - Where the report goes.
 * @param take - What to measure.
 * @returns True when it went as it should.
 */
function runScripted(print: (text: string) => void, take: Measurement): Promise<boolean> {
  let time = 0;
  const wait = async (ms: number): Promise<void> => {
    time += ms;
  };
  print('Scripted judge: answers from the labels, calls no model.\n');
  return take({
    answers: loadAnswers(),
    judgeFor: (answer) => {
      const script = scriptedJudge(answer, { wait });
      return {
        async judge(input, signal) {
          const said = await script.judge(input, signal);
          if (!input.trial) return said;
          // Labels can cover whole sentences. Preserve when each span ends and becomes known.
          const tail = (quote: string | null): string | null =>
            quote === null ? null : quote.split(' ').slice(-8).join(' ');
          return {
            ownPart: tail(said.ownPart),
            specifics: tail(said.specifics),
            result: tail(said.result),
          };
        },
      };
    },
    now: () => time,
    print,
  });
}

/**
 * Settles which model to call, before any text is sent.
 *
 * @param surroundings - The settings, and how to send.
 * @param apiKey - The key.
 * @returns The model, or null when there is none to call. The reason has then been printed.
 */
async function chooseModel(
  { env, fetch, print }: Surroundings,
  apiKey: string,
): Promise<string | null> {
  const model = env.HEDRA_TEXT_MODEL;
  let offered: string[];
  try {
    offered = await listModels({ fetch, apiKey });
  } catch (error) {
    if (!(error instanceof HedraError)) {
      throw error;
    }
    print(error.message);
    if (error.kind !== 'unreadable' || !model) {
      return null;
    }
    print(`Whether ${model} is offered is not known. Trying it.`);
    return model;
  }
  if (model && offered.includes(model)) {
    print(`Hedra offers ${model}.`);
    return model;
  }
  print(
    model
      ? `Hedra does not offer ${model}, which HEDRA_TEXT_MODEL names.`
      : `HEDRA_TEXT_MODEL is missing. Try ${FIRST_MODEL} first, if it is in this list.`,
  );
  print(`Hedra offers: ${offered.join(', ') || 'nothing'}.`);
  return null;
}

/**
 * Measures the engine with a real model.
 *
 * @param surroundings - The settings, how to send, and where the report goes.
 * @param take - What to measure.
 * @param trialModel - An explicit model for a written trial only.
 * @returns True when it went as it should.
 */
async function runLive(
  surroundings: Surroundings,
  take: Measurement,
  trialModel?: string,
): Promise<boolean> {
  const { env, fetch, print } = surroundings;
  const apiKey = env.HEDRA_API_KEY;
  if (!apiKey) {
    print('HEDRA_API_KEY is missing. Put it in .env.local; .env.example names every key.');
    return false;
  }
  const trial = surroundings.args.includes('--trial');
  if (
    trial &&
    !trialModel &&
    (!env.HEDRA_TEXT_MODEL || env.HEDRA_TEXT_MODEL !== PRICES.hedra_judge?.model)
  ) {
    print('The trial needs HEDRA_TEXT_MODEL set to the priced judge model.');
    return false;
  }
  const model = trial
    ? (trialModel ?? env.HEDRA_TEXT_MODEL)
    : await chooseModel(surroundings, apiKey);
  if (!model) {
    return false;
  }
  const judge: HedraJudge = hedraJudge({
    fetch,
    apiKey,
    model,
    mostCalls: trial ? 150 : undefined,
  });
  print(
    trial
      ? 'Live trial on written fixtures only. Times from the last word.\n'
      : `Live judge: ${model} on Hedra.\n`,
  );
  const met = await take({
    answers: loadAnswers(),
    judgeFor: () => judge,
    now: () => performance.now(),
    print,
    stopped: () => judge.usage.stopped,
  });
  print(reportUsage(judge.usage));
  return met;
}

/**
 * Runs the command.
 *
 * @param surroundings - The arguments, the settings, how to send and where to print.
 * @returns The exit code: 0 when the pass mark was met or every stop was right, 1 for anything else.
 */
export async function main(surroundings: Surroundings): Promise<0 | 1> {
  const { args, print } = surroundings;
  const isLive = args.includes('--live');
  const trial = args.includes('--trial');
  const models = args.filter((arg) => arg.startsWith('--model='));
  const trialModel = models[0]?.slice('--model='.length);
  if (
    trialModel !== undefined &&
    (!isLive || !trial || models.length > 1 || !/^[\w.-]+$/.test(trialModel))
  ) {
    print('Use one --model=<id> only with --live --trial.');
    return 1;
  }
  const unknown = args.find((arg) => !['--live', '--stops', '--trial', ...models].includes(arg));
  if (unknown !== undefined) {
    print(
      `There is no option ${unknown}. Use --live for the real model, --stops for answers that stop early, or nothing.`,
    );
    return 1;
  }
  if (trialModel) print(`Trial model: ${trialModel}.`);
  const take: Measurement = trial
    ? (setup) => measure({ ...setup, trial: args.includes('--stops') ? 'stops' : true })
    : args.includes('--stops')
      ? playStops
      : measure;
  if (trial && args.includes('--stops')) {
    print('Adaptive wording only at early stops. Ordinary timing still counts.');
  }
  const met = await (isLive ? runLive(surroundings, take, trialModel) : runScripted(print, take));
  return met ? 0 : 1;
}

/**
 * Tells whether Node was started with this file, rather than importing it. `import.meta.main` is not
 * asked: Node itself does not hold a release to the range in `package.json`, and on one without
 * `import.meta.main` the command would do nothing and exit 0, which reads as a pass.
 *
 * @param script - The path Node was started with, if any.
 * @returns True when it leads to this file, through links too.
 */
function isStarted(script: string | undefined): boolean {
  return (
    script !== undefined &&
    existsSync(script) &&
    realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
  );
}

if (isStarted(process.argv[1])) {
  process.exitCode = await main({
    args: process.argv.slice(2),
    env: process.env,
    fetch,
    print: console.log,
  });
}
