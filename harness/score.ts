import type { Counts } from '../shared/nudge/engine.ts';
import { MOST_MISSED_NUDGES, NUDGES, PASS_MARK, RULES } from '../shared/nudge/rules.ts';
import type { Nudge, NudgeKind, Part } from '../shared/nudge/types.ts';
import type { ExpectedNudge, LabelledAnswer } from './fixtures.ts';
import type { Replay } from './replay.ts';

/** The part each nudge says is missing. `wrap_up` is about the end of the answer instead. */
const MISSING_PART: Readonly<Partial<Record<NudgeKind, Part>>> = {
  missing_own_part: 'ownPart',
  missing_specifics: 'specifics',
  missing_result: 'result',
};

/** How the nudges of one answer compare with its labels. */
export interface AnswerScore {
  readonly id: string;
  readonly expected: number;
  readonly hits: readonly Nudge[];
  /** Right, but at a later pause than the one that earned it. Each is also missed. */
  readonly late: readonly Nudge[];
  readonly falseNudges: readonly Nudge[];
  readonly missed: readonly ExpectedNudge[];
  /** For each nudge shown, the milliseconds since the last word before its pause. */
  readonly delays: readonly number[];
}

/** One line of the pass mark, and whether a pass met it. */
export interface Line {
  readonly text: string;
  readonly met: boolean;
}

/** How one pass over a set of answers went. */
export interface PassScore {
  readonly answers: readonly AnswerScore[];
  readonly counts: Counts;
  /** Calls and nudges lost: errors, timeouts, malformed replies and lateness together. */
  readonly lost: number;
  readonly expected: number;
  readonly hits: number;
  readonly missed: number;
  readonly late: number;
  readonly falseNudges: number;
  /** The longest delay of a nudge, or null when none was shown. */
  readonly slowestMs: number | null;
  readonly lines: readonly Line[];
  readonly passed: boolean;
}

/**
 * Tells whether a nudge is still right at the pause it was shown at.
 *
 * @param answer - The answer, with its labels.
 * @param nudge - The nudge that was shown.
 * @returns True when a person would still call it right there.
 */
function isStillTrue(answer: LabelledAnswer, nudge: Nudge): boolean {
  const part = MISSING_PART[nudge.kind];
  const span = answer.said[part ?? 'result'];
  if (!span || span.toWord > nudge.afterWord) {
    return true;
  }
  return part === undefined && nudge.afterWord - span.toWord >= RULES.wordsAfterResult;
}

/**
 * Compares the nudges shown during one answer with those a person says it earns.
 *
 * @param replay - What came of playing the answer.
 * @returns Hits, late ones, false ones and those that were missed.
 */
export function scoreAnswer({ answer, nudges }: Replay): AnswerScore {
  // A kind that was dropped from the table is no longer expected of the engine.
  const expected = answer.expected.filter(({ kind }) => NUDGES.some((row) => row.kind === kind));
  const open = new Set(expected);
  const hits: Nudge[] = [];
  const late: Nudge[] = [];
  const falseNudges: Nudge[] = [];
  const missed: ExpectedNudge[] = [];
  for (const nudge of nudges) {
    const match = [...open].find(
      ({ kind, earnedAfterWord }) => kind === nudge.kind && earnedAfterWord <= nudge.afterWord,
    );
    if (match?.earnedAfterWord === nudge.afterWord) {
      hits.push(nudge);
      open.delete(match);
    } else if (match && isStillTrue(answer, nudge)) {
      late.push(nudge);
      missed.push(match);
      open.delete(match);
    } else {
      falseNudges.push(nudge);
    }
  }
  return {
    id: answer.id,
    expected: expected.length,
    hits,
    late,
    falseNudges,
    missed: [...missed, ...open],
    delays: nudges.map(
      ({ afterWord, shownAt }) => shownAt - (answer.words[afterWord]?.end ?? Number.NaN),
    ),
  };
}

/**
 * Adds up one kind of number over many things.
 *
 * @param items - The things.
 * @param count - Reads the number of one of them.
 * @returns The total.
 */
function sum<T>(items: readonly T[], count: (item: T) => number): number {
  return items.reduce((total, item) => total + count(item), 0);
}

/**
 * Scores one pass and holds it against the pass mark.
 *
 * @param replays - What came of each answer.
 * @returns The totals, and each line of the pass mark with whether it was met.
 */
export function scorePass(replays: readonly Replay[]): PassScore {
  const answers = replays.map(scoreAnswer);
  const total = (key: keyof Counts): number => sum(replays, ({ counts }) => counts[key]);
  const counts: Counts = {
    calls: total('calls'),
    error: total('error'),
    timeout: total('timeout'),
    malformed: total('malformed'),
    late: total('late'),
    overSpeech: total('overSpeech'),
    quotesNotFound: total('quotesNotFound'),
  };
  const lost = counts.error + counts.timeout + counts.malformed + counts.late;
  const falseNudges = sum(answers, (answer) => answer.falseNudges.length);
  const missed = sum(answers, (answer) => answer.missed.length);
  const delays = answers.flatMap((answer) => answer.delays);
  const lines: Line[] = [
    { text: `at most ${PASS_MARK.mostFalse} false`, met: falseNudges <= PASS_MARK.mostFalse },
    {
      text: `every nudge within ${PASS_MARK.slowestMs} ms`,
      met: delays.every((delay) => delay <= PASS_MARK.slowestMs),
    },
    { text: `at most ${PASS_MARK.mostLost} lost`, met: lost <= PASS_MARK.mostLost },
    ...(Number.isFinite(MOST_MISSED_NUDGES)
      ? [{ text: `at most ${MOST_MISSED_NUDGES} missed`, met: missed <= MOST_MISSED_NUDGES }]
      : []),
  ];
  return {
    answers,
    counts,
    lost,
    expected: sum(answers, (answer) => answer.expected),
    hits: sum(answers, (answer) => answer.hits.length),
    missed,
    late: sum(answers, (answer) => answer.late.length),
    falseNudges,
    slowestMs: delays.length === 0 ? null : Math.max(...delays),
    lines,
    passed: lines.every(({ met }) => met),
  };
}
