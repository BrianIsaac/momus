import { useSyncExternalStore } from 'react';
import type { GazeGap, GazeMeasures } from '../../shared/gaze/summarise';

/** What was counted in an answer, or why nothing was. */
type Counted = GazeMeasures | GazeGap;

/** What was counted in one interview, by the place of the question. */
type CountedAnswers = ReadonlyMap<number, Counted>;

const NOTHING: CountedAnswers = new Map();

/** Kept in memory alone. Only `OnDevice.tsx` uses it, and nothing in it leaves the tab. */
let kept: { readonly interview: number; readonly answers: CountedAnswers } = {
  interview: 0,
  answers: NOTHING,
};
const followers = new Set<() => void>();

/**
 * Follows what was counted. The count of an answer comes just after the screen it was given on is gone.
 *
 * @param interview - The number of the interview, from the record of the tab.
 */
export function useCounted(interview: number): CountedAnswers {
  return useSyncExternalStore(follow, () =>
    kept.interview === interview ? kept.answers : NOTHING,
  );
}

/**
 * Keeps what was counted in an answer. What is there of another interview is dropped.
 *
 * @param interview - The number of the interview.
 * @param question - The place of the question.
 * @param counted - What was counted, or null when the camera was never on, which drops what was there.
 */
export function keepCounted(interview: number, question: number, counted: Counted | null): void {
  const answers = new Map(kept.interview === interview ? kept.answers : NOTHING);
  answers.delete(question);
  if (counted !== null) {
    answers.set(question, counted);
  }
  tell({ interview, answers });
}

/** Forgets everything. */
export function forgetCounted(): void {
  tell({ interview: 0, answers: NOTHING });
}

/**
 * Tells a component of every change.
 *
 * @param onChange - Whom to tell.
 * @returns A function that stops it.
 */
function follow(onChange: () => void): () => void {
  followers.add(onChange);
  return () => void followers.delete(onChange);
}

/**
 * Puts another record in the place of this one, and says so.
 *
 * @param next - The record.
 */
function tell(next: typeof kept): void {
  kept = next;
  for (const onChange of followers) {
    onChange();
  }
}
