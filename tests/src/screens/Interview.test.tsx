import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Interview } from '../../../src/screens/Interview';
import type { SessionHandle } from '../../../src/session/useSession';

afterEach(cleanup);

/**
 * Draws the second question of three.
 *
 * @param step - Where the question has got to.
 * @param busy - Whether the backend is being asked for something.
 * @returns What is called when the interview is asked to move.
 */
function show(step: 'asking' | 'answering', busy = false) {
  const move = vi.fn(async () => {});
  render(
    <Interview
      state={{ stage: 'live', question: 1, step }}
      questionCount={3}
      session={{ busy, move } as unknown as SessionHandle}
    />,
  );
  return move;
}

describe('Interview', () => {
  it.each([
    { step: 'asking', next: 'answering', progress: 'Question 2 of 3, step 1 of 4' },
    { step: 'answering', next: 'reviewing', progress: 'Question 2 of 3, step 2 of 4' },
  ] as const)('goes from $step to $next', ({ step, next, progress }) => {
    const move = show(step);
    expect(screen.getByRole('status').textContent).toBe(progress);

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));

    expect(move).toHaveBeenCalledExactlyOnceWith({ stage: 'live', question: 1, step: next });
  });

  it('waits for the backend before the next step', () => {
    show('asking', true);

    expect(screen.getByRole('button', { name: 'Next step' })).toHaveProperty('disabled', true);
  });
});
