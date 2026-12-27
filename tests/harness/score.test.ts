import { describe, expect, it } from 'vitest';
import type { LabelledAnswer } from '../../harness/fixtures.ts';
import type { Replay } from '../../harness/replay.ts';
import { scoreAnswer, scorePass } from '../../harness/score.ts';
import type { Counts } from '../../shared/nudge/engine.ts';
import { MOST_MISSED_NUDGES } from '../../shared/nudge/rules.ts';
import type { Nudge, NudgeKind } from '../../shared/nudge/types.ts';

const NO_COUNTS: Counts = {
  calls: 0,
  error: 0,
  timeout: 0,
  malformed: 0,
  late: 0,
  overSpeech: 0,
  quotesNotFound: 0,
};

/** Two hundred words, 500 ms each. The result is said in words 100 to 105. */
const ANSWER: LabelledAnswer = {
  id: 'made-up',
  question: 'What happened?',
  asks: ['ownPart', 'specifics', 'result'],
  origin: 'written',
  answerEndsAt: 110_000,
  said: {
    ownPart: { fromWord: 0, toWord: 3 },
    specifics: { fromWord: 5, toWord: 9 },
    result: { fromWord: 100, toWord: 105 },
  },
  expected: [{ kind: 'missing_result', earnedAfterWord: 80 }],
  words: Array.from({ length: 200 }, (_, index) => ({
    text: `word${index}`,
    start: index * 500,
    end: index * 500 + 400,
  })),
};

/**
 * Makes a nudge that was shown 1,300 ms after a word.
 *
 * @param kind - Its kind.
 * @param afterWord - The word.
 * @param delay - How long after the word.
 * @returns The nudge.
 */
function nudge(kind: NudgeKind, afterWord: number, delay = 1_300): Nudge {
  return { kind, afterWord, sentence: '', shownAt: afterWord * 500 + 400 + delay };
}

/**
 * Makes the outcome of an answer.
 *
 * @param nudges - What was shown.
 * @param counts - What was counted.
 * @param answer - The answer, if not the usual one.
 * @returns The outcome.
 */
function outcome(
  nudges: readonly Nudge[],
  counts: Partial<Counts> = {},
  answer: LabelledAnswer = ANSWER,
): Replay {
  return { answer, nudges, counts: { ...NO_COUNTS, ...counts }, callTimes: [], reasons: [] };
}

describe('scoring an answer', () => {
  it('calls the right nudge at the right pause a hit', () => {
    expect(scoreAnswer(outcome([nudge('missing_result', 80)]))).toMatchObject({
      expected: 1,
      hits: [{ afterWord: 80 }],
      late: [],
      falseNudges: [],
      missed: [],
      delays: [1_300],
    });
  });

  it('calls it late, and missed, at a later pause where it is still true', () => {
    expect(scoreAnswer(outcome([nudge('missing_result', 95)]))).toMatchObject({
      hits: [],
      late: [{ afterWord: 95 }],
      falseNudges: [],
      missed: [{ earnedAfterWord: 80 }],
    });
  });

  it.each([
    ['before it was earned', nudge('missing_result', 60)],
    ['once it is no longer true', nudge('missing_result', 105)],
    ['of another kind', nudge('missing_specifics', 80)],
  ])('calls a nudge %s false, and the expected one missed', (_, shown) => {
    expect(scoreAnswer(outcome([shown]))).toMatchObject({
      hits: [],
      late: [],
      falseNudges: [shown],
      missed: [{ earnedAfterWord: 80 }],
    });
  });

  it('calls a second nudge of the same kind false', () => {
    const score = scoreAnswer(outcome([nudge('missing_result', 80), nudge('missing_result', 90)]));

    expect(score).toMatchObject({ hits: [{ afterWord: 80 }], falseNudges: [{ afterWord: 90 }] });
  });

  it('calls silence a miss, and nothing else', () => {
    expect(scoreAnswer(outcome([]))).toMatchObject({
      falseNudges: [],
      late: [],
      missed: [{ earnedAfterWord: 80 }],
    });
  });

  it('counts the end of an answer as late only while it is still too long', () => {
    const labels = {
      ...ANSWER,
      expected: [{ kind: 'wrap_up', earnedAfterWord: 150 }],
    } as const;
    const late = scoreAnswer(outcome([nudge('wrap_up', 160)], {}, labels));
    const soon = { ...labels, said: { ...labels.said, result: { fromWord: 155, toWord: 158 } } };
    const wrong = scoreAnswer(outcome([nudge('wrap_up', 160)], {}, soon));

    expect(late).toMatchObject({ late: [{ afterWord: 160 }], falseNudges: [] });
    expect(wrong).toMatchObject({ late: [], falseNudges: [{ afterWord: 160 }] });
  });
});

describe('the pass mark', () => {
  const hit = outcome([nudge('missing_result', 80)]);
  const nothingEarned = { ...ANSWER, expected: [] };
  const wrong = outcome([nudge('missing_result', 80)], {}, nothingEarned);

  it('is met when all is well', () => {
    const score = scorePass([hit, hit]);

    expect(score).toMatchObject({ passed: true, expected: 2, hits: 2, missed: 0, lost: 0 });
    expect(score.slowestMs).toBe(1_300);
  });

  it('allows one false nudge and fails on two', () => {
    expect(scorePass([hit, wrong])).toMatchObject({ falseNudges: 1, passed: true });
    expect(scorePass([wrong, wrong])).toMatchObject({ falseNudges: 2, passed: false });
  });

  it('allows a nudge at the deadline and fails on one after that', () => {
    expect(scorePass([outcome([nudge('missing_result', 80, 3_400)])]).passed).toBe(true);
    expect(scorePass([outcome([nudge('missing_result', 80, 3_401)])]).passed).toBe(false);
  });

  it.each(['error', 'timeout', 'malformed', 'late'] as const)(
    'allows one lost to %s and fails on two',
    (kind) => {
      expect(scorePass([outcome(hit.nudges, { [kind]: 1 })])).toMatchObject({
        lost: 1,
        passed: true,
      });
      expect(scorePass([outcome(hit.nudges, { [kind]: 2 })])).toMatchObject({
        lost: 2,
        passed: false,
      });
    },
  );

  it('adds the kinds of loss together, over all answers', () => {
    const score = scorePass([
      outcome(hit.nudges, { error: 1 }),
      outcome(hit.nudges, { late: 1, overSpeech: 4, quotesNotFound: 5 }),
    ]);

    expect(score.lost).toBe(2);
    expect(score.passed).toBe(false);
  });

  it('counts missed nudges against their own limit, wherever that is set', () => {
    const silent = outcome([]);
    const limit = Number.isFinite(MOST_MISSED_NUDGES) ? MOST_MISSED_NUDGES : 50;

    expect(scorePass(Array(limit).fill(silent)).passed).toBe(true);
    expect(scorePass(Array(limit + 1).fill(silent)).passed).toBe(
      !Number.isFinite(MOST_MISSED_NUDGES),
    );
  });

  it('has no slowest nudge when none was shown', () => {
    expect(scorePass([outcome([], {}, nothingEarned)])).toMatchObject({
      slowestMs: null,
      passed: true,
    });
  });
});
