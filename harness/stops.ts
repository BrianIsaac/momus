import { MOST_MISSED_NUDGES, PASS_MARK, ruleFor } from '../shared/nudge/rules.ts';
import { describeLines } from './report.ts';
import { scorePass } from './score.ts';
import type { Judge } from '../shared/nudge/types.ts';
import type { LabelledAnswer } from './fixtures.ts';
import { type Replay, replay } from './replay.ts';

/** How long each person stays silent. Another nudge can hold the line back for 20 seconds. */
const SILENCE_MS = 30_000;
/** A stop with the result unsaid is at the end of the last sentence that is over by then. */
const EARLY_MS = 27_500;

/** An answer that is broken off, and whether its result has been said by then. */
export interface Stop {
  readonly answer: LabelledAnswer;
  readonly isResultSaid: boolean;
}

/**
 * Breaks an answer off after the last sentence that is over by some time.
 *
 * @param answer - The answer.
 * @param byMs - The time, from its first word.
 * @param before - The index of a word that is not to be reached.
 * @returns The answer with silence after that sentence, or null when there is no such sentence.
 */
function breakOff(answer: LabelledAnswer, byMs: number, before: number): LabelledAnswer | null {
  const start = answer.words[0]?.start ?? 0;
  const last = answer.words.findLastIndex(
    ({ text, end }, index) => index < before && end - start < byMs && /[.?!]$/.test(text),
  );
  const stopsAt = answer.words[last]?.end;
  return stopsAt === undefined
    ? null
    : { ...answer, words: answer.words.slice(0, last + 1), answerEndsAt: stopsAt + SILENCE_MS };
}

/**
 * Makes stops before 40 seconds out of the labelled answers that owe a result: each broken off
 * before its result, and those that have told it by 40 seconds broken off after it as well.
 *
 * @param answers - The answers.
 * @returns The stops.
 */
export function listStops(answers: readonly LabelledAnswer[]): Stop[] {
  return answers
    .filter(({ asks }) => asks.includes('result'))
    .flatMap((answer) => {
      const { result } = answer.said;
      const early = breakOff(answer, EARLY_MS, result?.fromWord ?? answer.words.length);
      const told = breakOff(answer, ruleFor('missing_result').from, answer.words.length);
      return [
        ...(early ? [{ answer: early, isResultSaid: false }] : []),
        ...(result && told && told.words.length > result.toWord
          ? [{ answer: told, isResultSaid: true }]
          : []),
      ];
    });
}

/**
 * Plays every stop once, and says whether the line about the result came where it is owed and
 * nowhere else. The stops have no part in the pass mark.
 *
 * @param setup - The answers, the judge, the clock and where to print, as `measure` takes them.
 * @returns True when every stop went as it should.
 */
export async function measureStops(setup: {
  readonly answers: readonly LabelledAnswer[];
  readonly judgeFor: (answer: LabelledAnswer) => Judge;
  readonly now: () => number;
  readonly print: (text: string) => void;
}): Promise<boolean> {
  const { answers, judgeFor, now, print } = setup;
  const stops = listStops(answers);
  let right = 0;
  let calls = 0;
  print(`Stops before 40 seconds, each with ${SILENCE_MS / 1_000} seconds of silence`);
  for (const stop of stops) {
    const played = await replay(stop.answer, judgeFor(stop.answer), now);
    const isRight = (findLine(played) === null) === stop.isResultSaid;
    right += isRight ? 1 : 0;
    calls += played.counts.calls;
    print(describeStop(stop, played, isRight));
  }
  print(`\n${right} of ${stops.length} as they should be, for ${calls} calls.`);
  return stops.length > 0 && right === stops.length;
}

/**
 * Finds how long after the last word the line about the result was shown.
 *
 * @param played - What came of a stop.
 * @returns The milliseconds, or null when it was not shown.
 */
function findLine({ answer, nudges }: Replay): number | null {
  const line = nudges.find(({ kind }) => kind === 'missing_result');
  return line ? line.shownAt - (answer.words.at(-1)?.end ?? 0) : null;
}

/**
 * Writes what came of one stop.
 *
 * @param stop - The stop.
 * @param played - What came of it.
 * @param isRight - Whether that is what should have.
 * @returns One line of the report, and one for each reason a call was lost.
 */
function describeStop({ answer, isResultSaid }: Stop, played: Replay, isRight: boolean): string {
  const lasted = (answer.words.at(-1)?.end ?? 0) - (answer.words[0]?.start ?? 0);
  const line = findLine(played);
  const others = played.nudges.filter(({ kind }) => kind !== 'missing_result');
  return [
    `  ${isRight ? 'right:' : 'WRONG:'} ${answer.id} at ${lasted} ms, result ${isResultSaid ? 'said' : 'unsaid'}: ${
      line === null ? 'no line' : `the line ${Math.ceil(line)} ms after the last word`
    }${others.map(({ kind }) => `, after ${kind}`).join('')}`,
    ...played.reasons.map((reason) => `    lost a call: ${reason}`),
  ].join('\n');
}

/**
 * Include cuts in each trial pass. Keep the ordinary benchmark for earlier nudges on the
 * cuts. Only the result at the stop has a different clock. Both completed controls must be quiet.
 */
export async function trialStops(
  written: readonly Replay[],
  judgeFor: (answer: LabelledAnswer) => Judge,
  now: () => number,
  print: (text: string) => void,
  trial: true | 'stops' = true,
): Promise<boolean> {
  const stops = listStops(written.map(({ answer }) => answer));
  const ordinary = [...written];
  let missed = 0;
  let falseStops = 0;
  let quiet = true;
  let calls = 0;
  for (const stop of stops) {
    const { answer, isResultSaid } = stop;
    const played = await replay(answer, judgeFor(answer), now, trial);
    calls += played.counts.calls;
    const shown = findLine(played) !== null;
    if (isResultSaid && shown) falseStops++;
    if (!isResultSaid && !shown) missed++;
    if (isResultSaid && played.nudges.length) quiet = false;
    print(describeStop(stop, played, shown !== isResultSaid));
    for (const line of describeLines(played)) print(line);
    ordinary.push({
      ...played,
      answer: {
        ...answer,
        expected: answer.expected.filter(
          (label) => label.earnedAfterWord < answer.words.length && label.kind !== 'missing_result',
        ),
      },
      nudges: played.nudges.filter((nudge) => nudge.kind !== 'missing_result'),
    });
  }
  print(
    `${stops.length - missed - falseStops} of ${stops.length} as they should be, for ${calls} calls.`,
  );
  const score = scorePass(ordinary);
  const totalMissed = score.missed + missed;
  const totalFalse = score.falseNudges + falseStops;
  const passed =
    stops.length > 0 &&
    quiet &&
    score.passed &&
    totalMissed <= MOST_MISSED_NUDGES &&
    totalFalse <= PASS_MARK.mostFalse;
  const slowest = score.slowestMs === null ? 'none' : `${Math.ceil(score.slowestMs)} ms`;
  print(
    `Full trial ${passed ? 'passed' : 'FAILED'}: ${score.counts.calls} calls, ${totalFalse} false, ${totalMissed} missed, ${score.lost} lost, slowest ordinary ${slowest}, controls ${quiet ? 'quiet' : 'interrupted'}.\n`,
  );
  return passed;
}
