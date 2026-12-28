import type { NudgeKind, Part } from './types.ts';

/** One row of the table: what a nudge says, and from when it may be considered. */
export interface NudgeRule {
  readonly kind: NudgeKind;
  readonly sentence: string;
  /** Milliseconds from the first word of the answer. */
  readonly from: number;
  /** The part it rests on. A question that does not ask for it still earns `wrap_up`. */
  readonly part: Part;
}

/** From here on an answer is long enough, and only its end is asked for. */
const ENDING_FROM = 90_000;

/** Every nudge there is, in the order they are considered. Take a row out to drop its kind. */
export const NUDGES: readonly NudgeRule[] = [
  {
    kind: 'missing_own_part',
    sentence: 'Say what you did yourself.',
    from: 25_000,
    part: 'ownPart',
  },
  {
    kind: 'missing_specifics',
    sentence: 'Give one concrete example.',
    from: 30_000,
    part: 'specifics',
  },
  {
    kind: 'missing_result',
    sentence: 'You have not said the result yet.',
    from: 40_000,
    part: 'result',
  },
  {
    kind: 'wrap_up',
    sentence: 'Time to finish: land it in one sentence.',
    from: ENDING_FROM,
    part: 'result',
  },
];

/** The numbers of the engine. Times are in milliseconds. */
export const RULES = {
  /** Silence before the judge is asked. */
  askAfterMs: 900,
  /** Silence that makes a pause a stall. A breath is shorter. */
  stallMs: 1_200,
  /** The pause must earn its nudge within this time from the last word. */
  qualifyByMs: 2_000,
  /** A pending reply may arrive this late only while the person stays silent. */
  latestMs: 3_400,
  /** How long a call to the judge may take. */
  giveUpMs: 3_000,
  /** Silence that tells somebody who has stopped from somebody who is thinking. */
  stopMs: 5_000,
  /** Calls to the judge in one such silence. The second is made only when the first was lost. */
  mostStopCalls: 2,
  /** Words that may follow the pause before a nudge would talk over the person. */
  mostWordsSince: 3,
  mostNudges: 2,
  apartMs: 20_000,
  earliestMs: 25_000,
  fewestWords: 50,
  /** From here only `wrap_up` is considered. */
  endingFromMs: ENDING_FROM,
  /** Words after the result that make an answer too long. */
  wordsAfterResult: 40,
  /** Calls to the judge in one answer. */
  mostCalls: 15,
} as const;

/** Lines 1 to 3 of the pass mark. Every pass must meet each of them by itself. */
export const PASS_MARK = {
  mostFalse: 1,
  // Keep the two-second benchmark even when the speaker waits longer.
  slowestMs: 2_000,
  /** Errors, timeouts, malformed replies and nudges dropped for lateness, added together. */
  mostLost: 1,
  passes: 3,
} as const;

/**
 * Line 4 of the pass mark: how many expected nudges a pass may miss. Set it to
 * `Number.POSITIVE_INFINITY` if missed nudges are not to count.
 */
export const MOST_MISSED_NUDGES: number = 1;

/**
 * Finds the row of a kind.
 *
 * @param kind - The kind of nudge.
 * @returns Its row in the table.
 * @throws {Error} When the kind has been dropped from the table.
 */
export function ruleFor(kind: NudgeKind): NudgeRule {
  const rule = NUDGES.find((row) => row.kind === kind);
  if (!rule) {
    throw new Error(`The table has no nudge of the kind ${kind}.`);
  }
  return rule;
}

/**
 * Tells whether a nudge asks for a missing part, rather than for an end to the answer.
 *
 * @param rule - A row of the table.
 * @returns False for `wrap_up` only.
 */
export function isMissingPart(rule: NudgeRule): boolean {
  return rule.kind !== 'wrap_up';
}
