import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../../harness/fixtures.ts';
import {
  type ConcretePoint,
  type Delivery,
  measureDelivery,
} from '../../../shared/delivery/measure.ts';
import type { Word } from '../../../shared/nudge/types.ts';

/** What one labelled answer gives, worked out by hand from its timings and never by the code. */
interface HandWorked {
  readonly id: string;
  readonly wordCount: number;
  readonly speakingMs: number;
  /** To the nearest whole word. */
  readonly pace: number;
  /** Each pause with the words on both sides, longest first. */
  readonly pauses: readonly (readonly [number, string, string])[];
  readonly hedges: readonly string[];
  readonly firstPointMs: number | 'noneFound';
}

const HAND_WORKED: readonly HandWorked[] = [
  {
    id: '01-complete-with-a-breath-before-the-result',
    wordCount: 156,
    speakingMs: 60406,
    pace: 155,
    pauses: [],
    hedges: [],
    firstPointMs: 18386,
  },
  {
    id: '02-short-and-complete',
    wordCount: 70,
    speakingMs: 26150,
    pace: 161,
    pauses: [],
    hedges: [],
    firstPointMs: 10152,
  },
  {
    id: '03-long-think-near-the-start',
    wordCount: 131,
    speakingMs: 49680,
    pace: 158,
    pauses: [[3200, 'one.', 'Yes.']],
    hedges: [],
    firstPointMs: 23160,
  },
  {
    id: '04-motivation-needs-no-result',
    wordCount: 139,
    speakingMs: 50544,
    pace: 165,
    pauses: [],
    hedges: [],
    firstPointMs: 4436,
  },
  {
    id: '05-result-in-plain-words',
    wordCount: 137,
    speakingMs: 51122,
    pace: 161,
    pauses: [[2600, 'stopped.', 'I']],
    hedges: [],
    firstPointMs: 16940,
  },
  {
    id: '06-stalls-before-the-result',
    wordCount: 150,
    speakingMs: 57160,
    pace: 157,
    pauses: [[2800, 'it.', 'Right,']],
    hedges: [],
    firstPointMs: 23356,
  },
  {
    id: '07-ends-without-a-result',
    wordCount: 136,
    speakingMs: 48596,
    pace: 168,
    pauses: [],
    hedges: [],
    firstPointMs: 20650,
  },
  {
    id: '08-only-ever-we',
    wordCount: 146,
    speakingMs: 55084,
    pace: 159,
    pauses: [[2700, 'Friday.', 'Fair']],
    hedges: [],
    firstPointMs: 14964,
  },
  {
    id: '09-vague-then-rambling',
    wordCount: 261,
    speakingMs: 98632,
    pace: 159,
    pauses: [
      [2700, 'things.', 'So,'],
      [2600, 'them.', 'Well,'],
    ],
    hedges: [
      'I think priorities are something',
      'to wait, and I think that being honest',
      'an office, and I think it is just',
    ],
    firstPointMs: 'noneFound',
  },
  {
    id: '10-good-then-wanders-off',
    wordCount: 252,
    speakingMs: 96500,
    pace: 157,
    pauses: [[2800, 'lines.', 'Anyway,']],
    hedges: ['and before that I think it was a'],
    firstPointMs: 12224,
  },
];

const { written } = loadAnswers();

/**
 * Makes words out of a sentence, each 300 ms long with 100 ms between them.
 *
 * @param text - The sentence.
 * @returns One word for each part between spaces.
 */
function wordsOf(text: string): Word[] {
  return text
    .split(' ')
    .map((word, index) => ({ text: word, start: index * 400, end: index * 400 + 300 }));
}

/**
 * Makes words out of bare timings.
 *
 * @param times - The start and the end of each word.
 * @returns Words named `w0`, `w1` and so on.
 */
function wordsAt(...times: readonly (readonly [number, number])[]): Word[] {
  return times.map(([start, end], index) => ({ text: `w${index}`, start, end }));
}

/**
 * Measures words with the filler line on.
 *
 * @param words - What was heard.
 * @param specifics - What a reading for a concrete point gave. Most tests are about something else.
 * @returns The measures.
 */
function measure(words: readonly Word[], specifics: ConcretePoint = 'notChecked'): Delivery {
  return measureDelivery({ words, specifics, countFillers: true });
}

/** Lists the filler phrases found in a sentence. */
function fillersIn(text: string): string[] {
  return (measure(wordsOf(text)).fillers ?? []).map(({ phrase }) => phrase);
}

/** Lists the hedges found in a sentence. */
function hedgesIn(text: string): string[] {
  return measure(wordsOf(text)).hedges.map(({ phrase }) => phrase);
}

describe('the ten labelled answers', () => {
  it('are all worked out', () => {
    expect(HAND_WORKED.map(({ id }) => id)).toEqual(written.map(({ id }) => id));
  });

  it.each(HAND_WORKED)('gives the values worked out by hand for $id', (expected) => {
    const answer = written.find(({ id }) => id === expected.id);
    if (!answer) {
      throw new Error(`There is no answer ${expected.id}.`);
    }
    const label = answer.said.specifics;
    const quote = label
      ? answer.words
          .slice(label.fromWord, label.toWord + 1)
          .map(({ text }) => text)
          .join(' ')
      : null;

    const delivery = measure(answer.words, quote === null ? 'noneFound' : { quote });

    expect(delivery.wordCount).toBe(expected.wordCount);
    expect(delivery.speakingMs).toBe(expected.speakingMs);
    expect(Math.round(delivery.wordsPerMinute ?? 0)).toBe(expected.pace);
    expect(delivery.pauses.map(({ ms, before, after }) => [ms, before, after])).toEqual(
      expected.pauses,
    );
    expect(delivery.fillers).toEqual([]);
    expect(delivery.hedges).toEqual(
      expected.hedges.map((context) => ({ phrase: 'I think', context })),
    );
    expect(delivery.firstPoint).toEqual(
      expected.firstPointMs === 'noneFound'
        ? 'noneFound'
        : { afterMs: expected.firstPointMs, quote },
    );
  });
});

describe('pace', () => {
  it('leaves out a silence over a second, whole, and keeps one of a second', () => {
    expect(measure(wordsAt([0, 500], [1500, 2000])).speakingMs).toBe(2000);
    expect(measure(wordsAt([0, 500], [1501, 2001])).speakingMs).toBe(1000);
  });

  it('is counted from two words and one second of speaking, and from no less', () => {
    expect(measure(wordsAt([0, 500], [500, 1000])).wordsPerMinute).toBe(120);
    expect(measure(wordsAt([0, 500], [500, 999])).wordsPerMinute).toBeNull();
    expect(measure(wordsAt([0, 1500])).wordsPerMinute).toBeNull();
  });

  it('does not count a dash as a word', () => {
    expect(measure(wordsOf('we waited - then left')).wordCount).toBe(4);
  });

  it('carries the first and last words it was counted from', () => {
    expect(measure(wordsOf('We met at noon.')).ends).toEqual(['We met at noon.']);
    expect(measure(wordsOf('one two three four five six')).ends).toEqual([
      'one two three four five six',
    ]);
    expect(measure(wordsOf('one two three four five six seven')).ends).toEqual([
      'one two three',
      'five six seven',
    ]);
  });
});

describe('pauses', () => {
  it('counts one of two seconds and none shorter', () => {
    expect(measure(wordsAt([0, 500], [2500, 3000])).pauses).toEqual([
      { ms: 2000, before: 'w0', after: 'w1' },
    ]);
    expect(measure(wordsAt([0, 500], [2499, 3000])).pauses).toEqual([]);
  });

  it('puts the longest first', () => {
    const { pauses } = measure(wordsAt([0, 100], [2200, 2300], [7300, 7400], [10400, 10500]));

    expect(pauses.map(({ ms }) => ms)).toEqual([5000, 3000, 2100]);
  });
});

describe('phrases', () => {
  it('finds each one, in any case and with marks around it', () => {
    expect(fillersIn('Um, it was, uh... “You know,” Sort of.')).toEqual([
      'um',
      'uh',
      'you know',
      'sort of',
    ]);
    expect(hedgesIn('i think so. Maybe! It was KIND OF late, I guess?')).toEqual([
      'I think',
      'maybe',
      'kind of',
      'I guess',
    ]);
  });

  it('finds one written in full-width letters', () => {
    expect(fillersIn('ＵＭ, it was late.')).toEqual(['um']);
    expect(hedgesIn('Ｍａｙｂｅ it was late.')).toEqual(['maybe']);
  });

  it('counts a phrase each time, in the order they were said', () => {
    expect(fillersIn('uh um um uh')).toEqual(['uh', 'um', 'um', 'uh']);
  });

  it('never counts "like" or "so"', () => {
    const { fillers, hedges } = measure(wordsOf('So, like, I was, like, so so late, so, like'));

    expect(fillers).toEqual([]);
    expect(hedges).toEqual([]);
  });

  it.each([
    ['a filler inside a longer word', 'The umbrella album was humdrum.'],
    ['a hedge inside a name', 'I met Maybelle and Mr Maybeck.'],
    ['a word joined by a hyphen', 'Uh-huh, a maybe-not, a sort-of plan.'],
    ['a phrase whose words are part of longer ones', 'I thinker, mankind often, resort offers.'],
    ['a phrase across a sentence end', 'It was the last sort. Of course we were kind. Of course.'],
    ['a phrase across a comma', 'A different sort, of course, but if you, know this.'],
    ['a phrase across a dash', 'I - think, the kind - of thing, you -- know.'],
    ['a phrase with a word inside it', 'I really think you also know.'],
    ['the first half of a phrase at the end', 'It was that kind'],
  ])('does not count %s', (_, text) => {
    expect(fillersIn(text)).toEqual([]);
    expect(hedgesIn(text)).toEqual([]);
  });

  it('counts the words, whatever was meant by them', () => {
    expect(fillersIn('Do you know what sort of tool it was')).toEqual(['you know', 'sort of']);
  });

  it('quotes up to three words on each side', () => {
    expect(measure(wordsOf('One two three four, maybe five six seven eight.')).hedges).toEqual([
      { phrase: 'maybe', context: 'two three four, maybe five six seven' },
    ]);
  });

  it('looks for no fillers when they are switched off', () => {
    const delivery = measureDelivery({
      words: wordsOf('Um, you know, it was, uh, sort of late, I think.'),
      specifics: 'notChecked',
      countFillers: false,
    });

    expect(delivery.fillers).toBeNull();
    expect(delivery.hedges.map(({ phrase }) => phrase)).toEqual(['I think']);
  });
});

describe('the first concrete point', () => {
  const words = wordsOf('Well, I moved the launch, and I moved the launch again.');

  it('starts where the quote was first said, not last', () => {
    expect(measure(words, { quote: 'i moved the launch' }).firstPoint).toEqual({
      afterMs: 400,
      quote: 'I moved the launch,',
    });
  });

  it('is at once when the quote opens the answer', () => {
    expect(measure(words, { quote: 'Well, I moved' }).firstPoint).toMatchObject({ afterMs: 0 });
  });

  it('tells an answer nobody checked from one in which none was found', () => {
    expect(measure(words, 'notChecked').firstPoint).toBe('notChecked');
    expect(measure(words, 'noneFound').firstPoint).toBe('noneFound');
  });

  it.each([
    ['nobody said it', 'I closed the launch'],
    ['its words were not said in one run', 'I moved launch'],
    ['it holds a name that was taken out', '[name] moved the launch'],
    ['it is empty', ''],
    ['it holds no word', '...'],
  ])('says that a quote was not heard when %s', (_, quote) => {
    expect(measure(words, { quote }).firstPoint).toBe('quoteNotHeard');
  });

  it('takes nothing that leaves open whether the answer was checked', () => {
    const rest = { words, countFillers: true };

    // The type check holds the first line of each; what follows holds code that got past it.
    // @ts-expect-error: null said both "not checked" and "none found".
    expect(() => measureDelivery({ ...rest, specifics: null })).toThrow();
    // @ts-expect-error: a missing value is not "none found" either.
    expect(() => measureDelivery(rest)).toThrow();
    // @ts-expect-error: a quote says that it is one.
    expect(() => measureDelivery({ ...rest, specifics: 'I moved the launch' })).toThrow();
    // @ts-expect-error: a reading without its quote is not a reading.
    expect(() => measureDelivery({ ...rest, specifics: { quote: null } })).toThrow();
  });
});

describe('answers and timings nobody would plan for', () => {
  it('measures nothing in an empty answer', () => {
    expect(measure([], 'noneFound')).toEqual({
      wordCount: 0,
      speakingMs: 0,
      wordsPerMinute: null,
      ends: [],
      pauses: [],
      fillers: [],
      hedges: [],
      firstPoint: 'noneFound',
    });
  });

  it('takes marks without a word for an empty answer', () => {
    expect(measure(wordsOf('- ...')).wordCount).toBe(0);
  });

  it('measures one word', () => {
    expect(measure([{ text: 'Yes.', start: 600, end: 900 }])).toMatchObject({
      wordCount: 1,
      speakingMs: 300,
      wordsPerMinute: null,
      ends: ['Yes.'],
      pauses: [],
    });
  });

  it('measures an answer that is all pause', () => {
    expect(measure(wordsAt([1000, 1000], [31000, 31000]))).toMatchObject({
      speakingMs: 0,
      wordsPerMinute: null,
      pauses: [{ ms: 30000, before: 'w0', after: 'w1' }],
    });
  });

  it('measures words at the same instant', () => {
    expect(measure(wordsAt([500, 500], [500, 500], [500, 500]))).toMatchObject({
      wordCount: 3,
      speakingMs: 0,
      wordsPerMinute: null,
      pauses: [],
    });
  });

  it('counts time once when words overlap', () => {
    const delivery = measure(wordsAt([0, 4000], [500, 1000], [3500, 5000], [7000, 8000]));

    // 0 to 5000 and 7000 to 8000 are speech. The one silence is 5000 to 7000.
    expect(delivery.speakingMs).toBe(6000);
    expect(delivery.wordsPerMinute).toBe(40);
    expect(delivery.pauses).toEqual([{ ms: 2000, before: 'w2', after: 'w3' }]);
  });

  it('goes by the clock when the words are out of order', () => {
    const delivery = measure(wordsAt([5000, 5500], [0, 500], [600, 1000]), { quote: 'w0' });

    // In time: w1, w2, then 4000 of silence, then w0.
    expect(delivery.speakingMs).toBe(1500);
    expect(delivery.pauses).toEqual([{ ms: 4000, before: 'w2', after: 'w0' }]);
    expect(delivery.firstPoint).toEqual({ afterMs: 5000, quote: 'w0' });
  });

  it('reads a word that ends before it starts the other way round', () => {
    const delivery = measure(wordsAt([500, 0], [3500, 3000]), { quote: 'w1' });

    expect(delivery.speakingMs).toBe(1000);
    expect(delivery.pauses).toEqual([{ ms: 2500, before: 'w0', after: 'w1' }]);
    expect(delivery.firstPoint).toEqual({ afterMs: 3000, quote: 'w1' });
  });
});
