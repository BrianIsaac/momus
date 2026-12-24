import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Part = 'ownPart' | 'specifics' | 'result';

/** One answer, word by word, with a person's judgement of which nudges it earns. */
interface LabelledAnswer {
  id: string;
  question: string;
  asks: Part[];
  about: string;
  origin: 'written' | 'recorded';
  answerEndsAt: number;
  said: Record<Part, { fromWord: number; toWord: number } | null>;
  expected: { kind: string; earnedAfterWord: number }[];
  words: { text: string; start: number; end: number }[];
}

const FOLDER = 'tests/fixtures/nudges';
const KINDS = ['missing_own_part', 'missing_specifics', 'missing_result', 'wrap_up'];
/** The silence, in milliseconds, that a nudge has to wait for. */
const STALL = 1200;

const answers = readdirSync(FOLDER)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(`${FOLDER}/${name}`, 'utf8')) as LabelledAnswer);
const { written, recorded } = sortByOrigin(answers);

/**
 * Keeps the ten written answers apart from the spoken ones that may stand beside them.
 *
 * @param all - Every answer.
 * @throws Error for an answer that does not say which it is.
 */
function sortByOrigin(all: readonly LabelledAnswer[]) {
  const stray = all.find(({ origin }) => origin !== 'written' && origin !== 'recorded');
  if (stray) {
    throw new Error(`${stray.id} does not say whether it is written or recorded.`);
  }
  return {
    written: all.filter(({ origin }) => origin === 'written'),
    recorded: all.filter(({ origin }) => origin === 'recorded'),
  };
}

/**
 * Finds what is wrong with the words of a spoken answer. A transcriber may let two words overlap, or
 * give a word no length, so less is asked of them than of written ones.
 *
 * @param answer - The answer.
 * @returns A sentence for each fault.
 */
function findFaults({ words, answerEndsAt }: LabelledAnswer): string[] {
  return [
    ...(words.length === 0 ? ['It has no words.'] : []),
    ...words.flatMap(({ start, end }, index) => [
      ...(end < start ? [`Word ${index} ends before it begins.`] : []),
      ...(start < (words[index - 1]?.start ?? 0) ? [`Word ${index} is out of order.`] : []),
      ...(end > answerEndsAt ? [`Word ${index} ends after the answer.`] : []),
    ]),
  ];
}

/**
 * Measures the silence after a word.
 *
 * @param answer - The answer the word belongs to.
 * @param index - Which word.
 * @returns Milliseconds until the next word, or until the answer ends.
 */
function silenceAfter(answer: LabelledAnswer, index: number): number {
  const word = answer.words[index];
  if (!word) {
    throw new Error(`${answer.id} has no word ${index}.`);
  }
  return (answer.words[index + 1]?.start ?? answer.answerEndsAt) - word.end;
}

describe('the ten labelled answers', () => {
  it('has ten, half of them earning no nudge', () => {
    expect(written).toHaveLength(10);
    expect(written.filter((answer) => answer.expected.length === 0)).toHaveLength(5);
  });

  it('covers every kind of nudge', () => {
    const covered = new Set(written.flatMap((answer) => answer.expected.map(({ kind }) => kind)));
    expect([...covered].sort()).toEqual([...KINDS].sort());
  });

  describe.each(written)('$id', (answer) => {
    it('has words in order that never overlap', () => {
      let previousEnd = 0;
      for (const word of answer.words) {
        expect(word.start).toBeGreaterThanOrEqual(previousEnd);
        expect(word.end).toBeGreaterThan(word.start);
        previousEnd = word.end;
      }
      expect(answer.answerEndsAt).toBeGreaterThan(previousEnd);
    });
  });
});

describe('the recorded answers', () => {
  const words = [
    { text: 'So,', start: 100, end: 300 },
    { text: 'um,', start: 280, end: 280 },
  ];
  const spoken = { id: 'spoken', origin: 'recorded', answerEndsAt: 900, words } as LabelledAnswer;

  it('may stand beside the ten and are not counted among them', () => {
    const sorted = sortByOrigin([...written, spoken]);

    expect(sorted.written).toEqual(written);
    expect(sorted.recorded).toEqual([spoken]);
    expect(() => sortByOrigin([{ ...spoken, origin: 'heard' as 'recorded' }])).toThrow('spoken');
  });

  it('are held to words in order, none of them turned round or after the end', () => {
    expect(findFaults(spoken)).toEqual([]);
    expect(findFaults({ ...spoken, words: [] })).toEqual(['It has no words.']);
    expect(findFaults({ ...spoken, words: [...words].reverse() })).toEqual([
      'Word 1 is out of order.',
    ]);
    expect(findFaults({ ...spoken, words: [{ text: 'So', start: 900, end: 800 }] })).toEqual([
      'Word 0 ends before it begins.',
    ]);
    expect(findFaults({ ...spoken, answerEndsAt: 290 })).toEqual(['Word 0 ends after the answer.']);
  });

  it('have no fault in any file there is', () => {
    expect(recorded.map((answer) => [answer.id, findFaults(answer)])).toEqual(
      recorded.map(({ id }) => [id, []]),
    );
  });
});

describe('the labels of every answer', () => {
  describe.each(answers)('$id', (answer) => {
    it('marks where each part is said with words that exist', () => {
      for (const span of Object.values(answer.said)) {
        if (span) {
          expect(span.fromWord).toBeLessThanOrEqual(span.toWord);
          expect(answer.words[span.toWord]).toBeDefined();
        }
      }
    });

    it('expects a nudge only at a stall long enough to earn one', () => {
      for (const { earnedAfterWord } of answer.expected) {
        expect(silenceAfter(answer, earnedAfterWord)).toBeGreaterThanOrEqual(STALL);
      }
    });

    it('expects a missing part only while it is still unsaid', () => {
      const parts: Record<string, Part> = {
        missing_own_part: 'ownPart',
        missing_specifics: 'specifics',
        missing_result: 'result',
      };
      for (const { kind, earnedAfterWord } of answer.expected) {
        const part = parts[kind];
        if (part) {
          expect(answer.asks).toContain(part);
          expect(answer.said[part]?.fromWord ?? Number.POSITIVE_INFINITY).toBeGreaterThan(
            earnedAfterWord,
          );
        }
      }
    });
  });
});
