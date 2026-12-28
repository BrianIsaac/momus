import type { Usage } from './hedraJudge.ts';
import type { Replay } from './replay.ts';
import type { AnswerScore, PassScore } from './score.ts';

/**
 * Writes a time in whole milliseconds. It is rounded up, so that nothing looks quicker than it was.
 *
 * @param ms - The time.
 * @returns Such as "1200 ms".
 */
function inMs(ms: number): string {
  return `${Math.ceil(ms)} ms`;
}

/**
 * Says how long the calls to the judge took.
 *
 * @param replays - The answers that were played.
 * @returns The middle and the longest time, or that there were no calls.
 */
function describeCalls(replays: readonly Replay[]): string {
  const times = replays.flatMap(({ callTimes }) => callTimes).sort((a, b) => a - b);
  const middle = times[Math.floor(times.length / 2)];
  const longest = times.at(-1);
  return middle === undefined || longest === undefined
    ? 'no calls'
    : `${times.length} calls, middle ${inMs(middle)}, slowest ${inMs(longest)}`;
}

/**
 * Lists what happened to each nudge of one answer.
 *
 * @param score - The score of the answer.
 * @returns A line for every nudge that was shown or missed.
 */
function describeNudges(score: AnswerScore): string[] {
  const shown = [
    ...score.hits.map((nudge) => ({ nudge, verdict: 'hit' })),
    ...score.late.map((nudge) => ({ nudge, verdict: 'late, counts as missed' })),
    ...score.falseNudges.map((nudge) => ({ nudge, verdict: 'FALSE' })),
  ].map(
    ({ nudge, verdict }) =>
      `    ${score.id}: ${nudge.kind} after word ${nudge.afterWord}, ${verdict}`,
  );
  const missed = score.missed
    .filter(({ kind }) => !score.late.some((nudge) => nudge.kind === kind))
    .map(
      ({ kind, earnedAfterWord }) =>
        `    ${score.id}: ${kind} after word ${earnedAfterWord}, MISSED`,
    );
  return [...shown, ...missed];
}

/**
 * Counts how often each reason was given.
 *
 * @param replays - The answers that were played.
 * @returns A line for each different reason, the most frequent first.
 */
function describeReasons(replays: readonly Replay[]): string[] {
  const times = new Map<string, number>();
  for (const reason of replays.flatMap(({ reasons }) => reasons)) {
    times.set(reason, (times.get(reason) ?? 0) + 1);
  }
  return [...times]
    .sort(([, a], [, b]) => b - a)
    .map(([reason, count]) => `    ${count} x ${reason}`);
}

/** Show the untrusted draft apart from the sentence chosen for this pause. */
export function describeLines({ answer, lines }: Replay): string[] {
  if (answer.origin !== 'written' || !lines) return [];
  return lines.map(
    ({ id, nudge, draft, fallback, askMs, replyMs, displayMs, stopMs }) =>
      `    ${answer.id} call ${id} ${nudge.kind} after word ${nudge.afterWord}: ` +
      `draft=${JSON.stringify(draft)} fallback=${fallback ?? 'none'} ` +
      `ask=${inMs(askMs)} reply=${inMs(replyMs)} display=${inMs(displayMs)}` +
      (stopMs === null ? '' : ` stop opens=${inMs(stopMs)}`) +
      ` line=${JSON.stringify(nudge.sentence)}`,
  );
}

/**
 * Writes the numbers of a set of answers.
 *
 * @param score - The score.
 * @param replays - What was scored.
 * @returns The report, line by line.
 */
function describeNumbers(score: PassScore, replays: readonly Replay[]): string[] {
  const { counts, slowestMs } = score;
  const reasons = describeReasons(replays);
  return [
    `  Expected nudges: ${score.hits} of ${score.expected} hit, ${score.missed} missed (${score.late} shown late)`,
    `  False nudges: ${score.falseNudges}`,
    `  Lost: ${score.lost} (${counts.error} errors, ${counts.timeout} timeouts, ${counts.malformed} malformed replies, ${counts.late} nudges dropped for lateness)`,
    `  Quotes not found: ${counts.quotesNotFound}. Nudges dropped over speech: ${counts.overSpeech}`,
    `  Slowest nudge: ${slowestMs === null ? 'none shown' : `${inMs(slowestMs)} after the last word`}`,
    `  Judge: ${describeCalls(replays)}`,
    '  Nudges:',
    ...score.answers.flatMap(describeNudges),
    ...replays.flatMap(describeLines),
    ...(reasons.length > 0 ? ['  Why calls were lost:', ...reasons] : []),
  ];
}

/**
 * Writes the report of one pass over the written answers.
 *
 * @param title - Which pass it is.
 * @param score - Its score.
 * @param replays - What was scored.
 * @returns The report.
 */
export function reportPass(title: string, score: PassScore, replays: readonly Replay[]): string {
  return [
    `${title}: ${score.passed ? 'passed' : 'FAILED'}`,
    ...score.lines.map(({ text, met }) => `  ${met ? 'met:    ' : 'NOT MET:'} ${text}`),
    ...describeNumbers(score, replays),
    '',
  ].join('\n');
}

/**
 * Writes the report of the recorded answers, which have no part in the pass mark.
 *
 * @param score - Their score.
 * @param replays - What was scored.
 * @returns The report.
 */
export function reportRecorded(score: PassScore, replays: readonly Replay[]): string {
  return [
    `Recorded answers (${replays.length}), which do not count towards the pass mark`,
    ...describeNumbers(score, replays),
    '',
  ].join('\n');
}

/**
 * Writes what a live run has used.
 *
 * @param usage - The calls and tokens.
 * @returns One sentence, or two when some replies did not say what they used.
 */
export function reportUsage(usage: Usage): string {
  const used = `Used ${usage.calls} calls, ${usage.inputTokens} input tokens and ${usage.outputTokens} output tokens.`;
  return usage.uncounted === 0
    ? used
    : `${used} ${usage.uncounted} replies did not say how many tokens they used.`;
}
