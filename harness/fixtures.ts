import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Labels } from '../shared/nudge/scriptedJudge.ts';
import type { NudgeKind, Part } from '../shared/nudge/types.ts';

/** A nudge a person says the answer earns, and the word before the pause that earns it. */
export interface ExpectedNudge {
  readonly kind: NudgeKind;
  readonly earnedAfterWord: number;
}

/** One answer, word by word, with a person's judgement of it. */
export interface LabelledAnswer extends Labels {
  readonly id: string;
  readonly question: string;
  readonly asks: readonly Part[];
  /** Written answers count towards the pass mark. Recorded ones never do. */
  readonly origin: 'written' | 'recorded';
  readonly answerEndsAt: number;
  readonly expected: readonly ExpectedNudge[];
}

/** The labelled answers, with those that count kept apart from those that do not. */
export interface LabelledAnswers {
  readonly written: readonly LabelledAnswer[];
  readonly recorded: readonly LabelledAnswer[];
}

const FOLDER = fileURLToPath(new URL('../tests/fixtures/nudges/', import.meta.url));

/**
 * Reads the labelled answers.
 *
 * @param folder - Where they are kept, one JSON file each.
 * @returns The answers in the order of their file names.
 * @throws {Error} When an answer has no known origin, or when none is written: a run over nothing
 *   would pass.
 */
export function loadAnswers(folder: string = FOLDER): LabelledAnswers {
  const answers = readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const answer = JSON.parse(readFileSync(`${folder}/${name}`, 'utf8')) as LabelledAnswer;
      if (answer.origin !== 'written' && answer.origin !== 'recorded') {
        throw new Error(`${name} does not say whether it is written or recorded.`);
      }
      return answer;
    });
  const written = answers.filter(({ origin }) => origin === 'written');
  if (written.length === 0) {
    throw new Error('There are no written answers to measure.');
  }
  return { written, recorded: answers.filter(({ origin }) => origin === 'recorded') };
}
