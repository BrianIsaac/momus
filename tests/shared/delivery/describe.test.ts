import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../../harness/fixtures.ts';
import { describeDelivery, type Fact } from '../../../shared/delivery/describe.ts';
import { type Delivery, measureDelivery } from '../../../shared/delivery/measure.ts';

/** Measures with nothing remarkable in them, for a test to change one at a time. */
const PLAIN: Delivery = {
  wordCount: 156,
  speakingMs: 60406,
  wordsPerMinute: 154.95,
  ends: ['Sure. Last spring', 'am proudest of.'],
  pauses: [],
  fillers: [],
  hedges: [],
  firstPoint: 'noneFound',
};

/**
 * Describes the plain measures with some of them changed.
 *
 * @param label - The fact wanted.
 * @param changes - What is different.
 * @returns The fact with that label, or nothing when there is none.
 */
function factOf(label: string, changes: Partial<Delivery> = {}): Fact | undefined {
  return describeDelivery({ ...PLAIN, ...changes }).find((fact) => fact.label === label);
}

/**
 * Makes uses of one phrase.
 *
 * @param phrase - The phrase.
 * @param count - How many times it was said.
 * @returns That many uses, each with a context of its own.
 */
function usesOf(phrase: string, count: number): { phrase: string; context: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    phrase,
    context: `then ${phrase} number ${index + 1}`,
  }));
}

describe('the facts', () => {
  it('come in one order', () => {
    expect(describeDelivery(PLAIN).map(({ label }) => label)).toEqual([
      'Pace',
      'Pauses',
      'Words such as “um”',
      'Words such as “maybe”',
      'First concrete point',
    ]);
  });

  it('are one sentence when no words were heard', () => {
    const empty = measureDelivery({ words: [], specifics: 'noneFound', countFillers: true });

    expect(describeDelivery(empty)).toEqual([
      { label: 'Words', sentence: 'No words were heard in this answer.', from: [], note: null },
    ]);
  });
});

describe('pace', () => {
  it('is said with what it was counted from', () => {
    expect(factOf('Pace')).toEqual({
      label: 'Pace',
      sentence: '156 words in 60.4 seconds of speaking, which is 155 words a minute.',
      from: ['“Sure. Last spring” to “am proudest of.”'],
      note: 'Silences longer than 1 second are left out.',
    });
  });

  it('is not given for one word', () => {
    const changes = { wordCount: 1, speakingMs: 300, wordsPerMinute: null, ends: ['Yes.'] };

    expect(factOf('Pace', changes)).toEqual({
      label: 'Pace',
      sentence: '1 word in 0.3 seconds of speaking.',
      from: ['“Yes.”'],
      note: 'Words a minute are counted from 2 words and 1 second of speaking.',
    });
  });
});

describe('pauses', () => {
  const pause = { ms: 3200, before: 'one.', after: 'Yes.' };

  it('are said to be none', () => {
    expect(factOf('Pauses')).toEqual({
      label: 'Pauses',
      sentence: 'No pause of 2 seconds or longer between words.',
      from: [],
      note: null,
    });
  });

  it('are given with the words on both sides', () => {
    expect(factOf('Pauses', { pauses: [pause] })).toEqual({
      label: 'Pauses',
      sentence: '1 pause of 2 seconds or longer. It lasted 3.2 seconds.',
      from: ['3.2 seconds between “one.” and “Yes.”'],
      note: null,
    });
    expect(factOf('Pauses', { pauses: [pause, { ...pause, ms: 2000 }] })).toMatchObject({
      sentence: '2 pauses of 2 seconds or longer. The longest lasted 3.2 seconds.',
      from: ['3.2 seconds between “one.” and “Yes.”', '2 seconds between “one.” and “Yes.”'],
    });
  });

  it('are quoted five at most, and it says so', () => {
    expect(factOf('Pauses', { pauses: Array(5).fill(pause) })).toMatchObject({ note: null });

    const many = factOf('Pauses', { pauses: Array(6).fill(pause) });
    expect(many?.from).toHaveLength(5);
    expect(many?.note).toBe('The 5 longest of 6 are quoted.');
  });
});

describe.each([
  ['fillers', 'Words such as “um”', 'None of “um”, “uh”, “you know” or “sort of” was heard.'],
  [
    'hedges',
    'Words such as “maybe”',
    'None of “I think”, “maybe”, “kind of” or “I guess” was heard.',
  ],
] as const)('%s', (measure, label, none) => {
  const [first, second] = measure === 'fillers' ? ['um', 'sort of'] : ['I think', 'I guess'];

  it('are said to be none, with the words that were looked for', () => {
    expect(factOf(label)).toEqual({ label, sentence: none, from: [], note: null });
  });

  it('are counted one phrase at a time', () => {
    const uses = [...usesOf(second, 1), ...usesOf(first, 2)];

    expect(factOf(label, { [measure]: uses })).toEqual({
      label,
      sentence: `Heard: “${first}” twice, “${second}” once.`,
      from: [`“then ${second} number 1”`, `“then ${first} number 1”`, `“then ${first} number 2”`],
      note: null,
    });
  });

  it('are quoted five at most, and it says so', () => {
    const fact = factOf(label, { [measure]: usesOf(first, 6) });

    expect(fact?.sentence).toBe(`Heard: “${first}” 6 times.`);
    expect(fact?.from).toHaveLength(5);
    expect(fact?.note).toBe('The first 5 of 6 are quoted.');
  });
});

describe('the filler line switched off', () => {
  it('leaves nothing about fillers', () => {
    const words = 'Um, you know, it was, uh, sort of late, and maybe the best of the lot.'
      .split(' ')
      .map((text, index) => ({ text, start: index * 400, end: index * 400 + 300 }));
    const on = describeDelivery(
      measureDelivery({ words, specifics: 'noneFound', countFillers: true }),
    );
    const off = describeDelivery(
      measureDelivery({ words, specifics: 'noneFound', countFillers: false }),
    );

    expect(on.map(({ label }) => label)).toContain('Words such as “um”');
    expect(off).toEqual(on.filter(({ label }) => label !== 'Words such as “um”'));
    expect(off).toHaveLength(4);
  });
});

describe('the first concrete point', () => {
  it('is timed from the first word, with its quote', () => {
    const firstPoint = { afterMs: 20650, quote: 'I had a different model sent' };

    expect(factOf('First concrete point', { firstPoint })).toEqual({
      label: 'First concrete point',
      sentence: 'The first concrete point picked out starts 20.7 seconds after the first word.',
      from: ['“I had a different model sent”'],
      note: null,
    });
  });

  it.each([
    ['noneFound', 'No concrete point was picked out in this answer, so there is no time to give.'],
    [
      'quoteNotHeard',
      'The quote picked out for this line was not heard word for word in this answer, so there is no time to give.',
    ],
  ] as const)('has no time when it is %s', (firstPoint, sentence) => {
    expect(factOf('First concrete point', { firstPoint })).toEqual({
      label: 'First concrete point',
      sentence,
      from: [],
      note: null,
    });
  });

  // The one test to change with NOT_CHECKED_SENTENCE.
  it('says so when the answer was not checked for one', () => {
    expect(factOf('First concrete point', { firstPoint: 'notChecked' })).toEqual({
      label: 'First concrete point',
      sentence: 'This answer was not checked for a concrete point, so there is no time to give.',
      from: [],
      note: null,
    });
  });

  it('has no line for an answer that was not checked when there is no sentence for it', () => {
    const labels = describeDelivery({ ...PLAIN, firstPoint: 'notChecked' }, null).map(
      ({ label }) => label,
    );

    expect(labels).toEqual(['Pace', 'Pauses', 'Words such as “um”', 'Words such as “maybe”']);
    expect(describeDelivery(PLAIN, null)).toHaveLength(5);
  });

  it.each([
    [0, '0 seconds'],
    [1000, '1 second'],
    [1049, '1 second'],
    [1050, '1.1 seconds'],
  ])('writes %i ms as %s', (afterMs, text) => {
    expect(factOf('First concrete point', { firstPoint: { afterMs, quote: 'x' } })?.sentence).toBe(
      `The first concrete point picked out starts ${text} after the first word.`,
    );
  });
});

describe('answers and timings nobody would plan for', () => {
  it.each<[string, [number, number][], string, string]>([
    [
      'one word',
      [[600, 900]],
      '1 word in 0.3 seconds of speaking.',
      'No pause of 2 seconds or longer between words.',
    ],
    [
      'no pause',
      [
        [0, 900],
        [900, 2000],
      ],
      '2 words in 2 seconds of speaking, which is 60 words a minute.',
      'No pause of 2 seconds or longer between words.',
    ],
    [
      'all pause',
      [
        [1000, 1000],
        [31000, 31000],
      ],
      '2 words in 0 seconds of speaking.',
      '1 pause of 2 seconds or longer. It lasted 30 seconds.',
    ],
    [
      'words at the same instant',
      [
        [500, 500],
        [500, 500],
      ],
      '2 words in 0 seconds of speaking.',
      'No pause of 2 seconds or longer between words.',
    ],
    [
      'words that overlap',
      [
        [0, 4000],
        [500, 1000],
        [3500, 5000],
        [7000, 8000],
      ],
      '4 words in 6 seconds of speaking, which is 40 words a minute.',
      '1 pause of 2 seconds or longer. It lasted 2 seconds.',
    ],
    [
      'timings that run backwards',
      [
        [5500, 5000],
        [500, 0],
        [1000, 600],
      ],
      '3 words in 1.5 seconds of speaking, which is 120 words a minute.',
      '1 pause of 2 seconds or longer. It lasted 4 seconds.',
    ],
  ])('gives sentences for %s', (_, times, pace, pauses) => {
    const words = times.map(([start, end], index) => ({ text: `w${index}`, start, end }));
    const facts = describeDelivery(
      measureDelivery({ words, specifics: 'noneFound', countFillers: true }),
    );

    expect(facts).toHaveLength(5);
    expect(facts[0]?.sentence).toBe(pace);
    expect(facts[1]?.sentence).toBe(pauses);
  });
});

describe('a time shown beside a limit', () => {
  const TOO_LITTLE = 'Words a minute are counted from 2 words and 1 second of speaking.';
  const LEFT_OUT = 'Silences longer than 1 second are left out.';

  /**
   * Describes three words, spoken without a silence between them unless one is given.
   *
   * @param speakingMs - From the first word to the last, without the silence.
   * @param silenceMs - The silence before the last word.
   * @returns The facts.
   */
  function describeThreeWords(speakingMs: number, silenceMs = 0): Fact[] {
    const words = [
      { text: 'Yes,', start: 600, end: 900 },
      { text: 'I', start: 900, end: 1100 },
      { text: 'did.', start: 1100 + silenceMs, end: 600 + speakingMs + silenceMs },
    ];
    return describeDelivery(measureDelivery({ words, specifics: 'noneFound', countFillers: true }));
  }

  it.each([
    [949, '3 words in 0.9 seconds of speaking.', TOO_LITTLE],
    [950, '3 words in 0.9 seconds of speaking.', TOO_LITTLE],
    [960, '3 words in 0.9 seconds of speaking.', TOO_LITTLE],
    [999, '3 words in 0.9 seconds of speaking.', TOO_LITTLE],
    [999.9, '3 words in 0.9 seconds of speaking.', TOO_LITTLE],
    [1000, '3 words in 1 second of speaking, which is 180 words a minute.', LEFT_OUT],
    [1001, '3 words in 1 second of speaking, which is 180 words a minute.', LEFT_OUT],
  ])('never reads as the second of speaking it fell short of, at %d ms', (ms, sentence, note) => {
    expect(describeThreeWords(ms)[0]).toMatchObject({ sentence, note });
  });

  it.each([
    [1000, '3 words in 2 seconds of speaking, which is 90 words a minute.'],
    [1001, '3 words in 1 second of speaking, which is 180 words a minute.'],
  ])(
    'leaves out a silence only when it is longer than the second named, at %d ms',
    (ms, sentence) => {
      const [pace, pauses] = describeThreeWords(1000, ms);

      expect(pace).toMatchObject({ sentence, note: LEFT_OUT });
      expect(pauses?.sentence).toBe('No pause of 2 seconds or longer between words.');
    },
  );

  it.each([
    [1949, 'No pause of 2 seconds or longer between words.', []],
    [1950, 'No pause of 2 seconds or longer between words.', []],
    [1999, 'No pause of 2 seconds or longer between words.', []],
    [
      2000,
      '1 pause of 2 seconds or longer. It lasted 2 seconds.',
      ['2 seconds between “I” and “did.”'],
    ],
    [
      2001,
      '1 pause of 2 seconds or longer. It lasted 2 seconds.',
      ['2 seconds between “I” and “did.”'],
    ],
  ])(
    'gives the length of a pause only from the two seconds named, at %d ms',
    (ms, sentence, from) => {
      expect(describeThreeWords(1000, ms)[1]).toMatchObject({ sentence, from });
    },
  );
});

describe('every sentence', () => {
  const JUDGING =
    /confiden|nerv|fluen|\b(good|great|well|poor|bad|strong|weak|clear|better|best|worse|worst|too|only|just|score|rating|mark|average|most people|other people|normal|ideal|should)\b/i;
  const many = {
    pauses: Array(6).fill({ ms: 2000, before: 'a', after: 'b' }),
    fillers: usesOf('um', 6),
    hedges: usesOf('maybe', 6),
    firstPoint: { afterMs: 9000, quote: 'x' },
  };

  it('counts, and never judges', () => {
    const facts = [
      ...describeDelivery(PLAIN),
      ...describeDelivery({ ...PLAIN, ...many }),
      ...describeDelivery({ ...PLAIN, wordsPerMinute: null }),
      ...describeDelivery({ ...PLAIN, wordCount: 0 }),
      ...describeDelivery({ ...PLAIN, firstPoint: 'notChecked' }),
      ...describeDelivery({ ...PLAIN, firstPoint: 'quoteNotHeard' }),
      ...loadAnswers().written.flatMap(({ words }) =>
        describeDelivery(measureDelivery({ words, specifics: 'notChecked', countFillers: true })),
      ),
    ];

    for (const { label, sentence, note } of facts) {
      expect(`${label} ${sentence} ${note}`).not.toMatch(JUDGING);
    }
  });
});
