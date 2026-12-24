import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Review } from '../../../src/screens/Review';
import type { SessionHandle } from '../../../src/session/useSession';

afterEach(cleanup);

/**
 * Draws the review of one question of an interview with two.
 *
 * @param question - The question, counted from 0.
 * @param step - Where the question has got to.
 * @param busy - Whether the backend is being asked for something.
 * @returns What is called when the interview is asked to move.
 */
function show(question: number, step: 'reviewing' | 'done', busy = false) {
  const move = vi.fn(async () => {});
  render(
    <Review
      state={{ stage: 'live', question, step }}
      questionCount={2}
      session={{ busy, move } as unknown as SessionHandle}
    />,
  );
  return move;
}

/** Lists the words on the buttons, in order. */
function listButtons(): (string | null)[] {
  return screen.getAllByRole('button').map((button) => button.textContent);
}

describe('Review', () => {
  it('goes on to the end of the question', () => {
    const move = show(0, 'reviewing');
    expect(screen.getByRole('status').textContent).toBe('Question 1 of 2, step 3 of 4');
    expect(listButtons()).toEqual(['Next step']);

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));

    expect(move).toHaveBeenCalledExactlyOnceWith({ stage: 'live', question: 0, step: 'done' });
  });

  it('offers the next question or the end', () => {
    const move = show(0, 'done');
    expect(screen.getByRole('status').textContent).toBe('Question 1 of 2, step 4 of 4');
    expect(listButtons()).toEqual(['Next question', 'Finish']);

    fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
    expect(move).toHaveBeenLastCalledWith({ stage: 'live', question: 1, step: 'asking' });

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(move).toHaveBeenLastCalledWith({ stage: 'finished' });
  });

  it('offers only the end after the last question', () => {
    show(1, 'done');

    expect(listButtons()).toEqual(['Finish']);
  });

  it('waits for the backend before anything else', () => {
    show(0, 'done', true);

    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveProperty('disabled', true);
    }
  });
});
