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
    expect(answers).toHaveLength(10);
    expect(answers.filter((answer) => answer.expected.length === 0)).toHaveLength(5);
  });

  it('covers every kind of nudge', () => {
    const covered = new Set(answers.flatMap((answer) => answer.expected.map(({ kind }) => kind)));
    expect([...covered].sort()).toEqual([...KINDS].sort());
  });

  describe.each(answers)('$id', (answer) => {
    it('has words in order that never overlap', () => {
      let previousEnd = 0;
      for (const word of answer.words) {
        expect(word.start).toBeGreaterThanOrEqual(previousEnd);
        expect(word.end).toBeGreaterThan(word.start);
        previousEnd = word.end;
      }
      expect(answer.answerEndsAt).toBeGreaterThan(previousEnd);
    });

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
