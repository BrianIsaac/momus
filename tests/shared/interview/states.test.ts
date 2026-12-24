import { describe, expect, it } from 'vitest';
import { isAllowed, QUESTION_MOVES, SESSION_MOVES } from '../../../shared/interview/states';
import type { InterviewState } from '../../../shared/interview/types';

const QUESTIONS = 2;

/** Every state an interview with two questions can be in, in the order it passes through them. */
const WALK: readonly InterviewState[] = [
  { stage: 'preparing' },
  { stage: 'ready' },
  { stage: 'live', question: 0, step: 'asking' },
  { stage: 'live', question: 0, step: 'answering' },
  { stage: 'live', question: 0, step: 'reviewing' },
  { stage: 'live', question: 0, step: 'done' },
  { stage: 'live', question: 1, step: 'asking' },
  { stage: 'live', question: 1, step: 'answering' },
  { stage: 'live', question: 1, step: 'reviewing' },
  { stage: 'live', question: 1, step: 'done' },
  { stage: 'finished' },
];

/**
 * Names a state in a few words, for the titles of the tests.
 *
 * @param state - The state to name.
 */
function name(state: InterviewState): string {
  return state.stage === 'live' ? `question ${state.question} ${state.step}` : state.stage;
}

/** The moves the plan allows: one step along the walk, or stopping after a finished question. */
const ALLOWED = new Set([
  ...WALK.slice(1).map((to, index) => `${name(WALK[index] as InterviewState)} -> ${name(to)}`),
  'question 0 done -> finished',
]);

const EVERY_MOVE = WALK.flatMap((from) =>
  WALK.map((to) => ({ from, to, title: `${name(from)} -> ${name(to)}` })),
);

describe('isAllowed', () => {
  it.each(EVERY_MOVE.filter(({ title }) => ALLOWED.has(title)))('allows $title', ({ from, to }) => {
    expect(isAllowed(from, to, QUESTIONS)).toBe(true);
  });

  it.each(EVERY_MOVE.filter(({ title }) => !ALLOWED.has(title)))(
    'refuses $title',
    ({ from, to }) => {
      expect(isAllowed(from, to, QUESTIONS)).toBe(false);
    },
  );

  it('refuses to start an interview that has no questions', () => {
    expect(isAllowed({ stage: 'ready' }, { stage: 'live', question: 0, step: 'asking' }, 0)).toBe(
      false,
    );
  });

  it('refuses a question after the last one', () => {
    expect(
      isAllowed(
        { stage: 'live', question: 1, step: 'done' },
        { stage: 'live', question: 2, step: 'asking' },
        QUESTIONS,
      ),
    ).toBe(false);
  });
});

describe('the tables of moves', () => {
  it('lets nothing follow the last state', () => {
    expect(SESSION_MOVES.finished).toEqual([]);
    expect(QUESTION_MOVES.done).toEqual([]);
  });
});
