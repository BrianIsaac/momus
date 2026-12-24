import { describe, expect, it } from 'vitest';
import type { LabelledAnswer } from '../../harness/fixtures.ts';
import type { Replay } from '../../harness/replay.ts';
import { reportPass, reportRecorded, reportUsage } from '../../harness/report.ts';
import { scorePass } from '../../harness/score.ts';

const ANSWER: LabelledAnswer = {
  id: 'made-up',
  question: 'What happened?',
  asks: ['result'],
  origin: 'written',
  answerEndsAt: 60_000,
  said: { ownPart: null, specifics: null, result: null },
  expected: [{ kind: 'missing_result', earnedAfterWord: 1 }],
  words: [
    { text: 'We', start: 0, end: 300 },
    { text: 'tried.', start: 400, end: 700 },
  ],
};

const REPLAYS: readonly Replay[] = [
  {
    answer: ANSWER,
    nudges: [{ kind: 'missing_result', sentence: '', afterWord: 1, shownAt: 1_900.2 }],
    counts: {
      calls: 5,
      error: 2,
      timeout: 1,
      malformed: 0,
      late: 0,
      overSpeech: 3,
      quotesNotFound: 4,
    },
    callTimes: [900, 100.5, 300],
    reasons: ['No reply in time.', 'Refused.', 'Refused.'],
  },
  {
    answer: { ...ANSWER, id: 'silent' },
    nudges: [],
    counts: {
      calls: 0,
      error: 0,
      timeout: 0,
      malformed: 0,
      late: 1,
      overSpeech: 0,
      quotesNotFound: 0,
    },
    callTimes: [],
    reasons: [],
  },
];

describe('the report of a pass', () => {
  const report = reportPass('Pass 1 of 3', scorePass(REPLAYS), REPLAYS);

  it('gives the verdict, and each line of the pass mark', () => {
    expect(report).toContain('Pass 1 of 3: FAILED');
    expect(report).toContain('met:     at most 1 false');
    expect(report).toContain('NOT MET: at most 1 lost');
  });

  it('prints every count, those of what was lost apart from each other', () => {
    expect(report).toContain('1 of 2 hit, 1 missed (0 shown late)');
    expect(report).toContain(
      'Lost: 4 (2 errors, 1 timeouts, 0 malformed replies, 1 nudges dropped for lateness)',
    );
    expect(report).toContain('Quotes not found: 4. Nudges dropped over speech: 3');
  });

  it('prints delays rounded up, so none looks quicker than it was', () => {
    expect(report).toContain('Slowest nudge: 1201 ms after the last word');
    expect(report).toContain('3 calls, middle 300 ms, slowest 900 ms');
  });

  it('names each nudge, and why calls were lost', () => {
    expect(report).toContain('made-up: missing_result after word 1, hit');
    expect(report).toContain('silent: missing_result after word 1, MISSED');
    expect(report.indexOf('2 x Refused.')).toBeLessThan(report.indexOf('1 x No reply in time.'));
  });

  it('names a late nudge once', () => {
    const [first] = REPLAYS as [Replay];
    const late = [
      {
        ...first,
        answer: { ...ANSWER, expected: [{ kind: 'missing_result', earnedAfterWord: 0 }] },
      } as const,
    ];
    const text = reportPass('Pass 1 of 3', scorePass(late), late);

    expect(text.match(/made-up: /g)).toHaveLength(1);
    expect(text).toContain('late, counts as missed');
  });
});

describe('the report of recorded answers', () => {
  it('says that they do not count, and gives no verdict', () => {
    const report = reportRecorded(scorePass(REPLAYS), REPLAYS);

    expect(report).toContain('do not count towards the pass mark');
    expect(report).not.toMatch(/FAILED|passed|NOT MET/);
  });
});

describe('what a run used', () => {
  const usage = { calls: 45, inputTokens: 9_000, outputTokens: 400, uncounted: 0, stopped: false };

  it('gives calls and tokens', () => {
    expect(reportUsage(usage)).toBe('Used 45 calls, 9000 input tokens and 400 output tokens.');
  });

  it('says when some replies did not tell', () => {
    expect(reportUsage({ ...usage, uncounted: 3 })).toContain('3 replies did not say');
  });
});
