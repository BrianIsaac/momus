import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useMutation } from 'convex/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Setup } from '../../../src/screens/Setup';
import type { SessionHandle } from '../../../src/session/useSession';

vi.mock('convex/react', () => ({ useMutation: vi.fn() }));

const writePlaceholders = vi.fn(async () => null);

/**
 * Draws the setup screen for a session.
 *
 * @param stage - How far the session has been prepared.
 * @param busy - Whether the backend is being asked for something.
 * @returns What is called when the interview is asked to move.
 */
function show(stage: 'preparing' | 'ready', busy = false) {
  const move = vi.fn(async () => {});
  const session = { busy, move, attempt: (work: () => Promise<unknown>) => work() };
  render(
    <Setup
      secret="the secret"
      view={{
        state: { stage },
        questionCount: 0,
        company: null,
        round: null,
        sample: false,
        expiresAt: 1,
      }}
      session={session as unknown as SessionHandle}
    />,
  );
  return move;
}

beforeEach(() => {
  writePlaceholders.mockClear();
  vi.mocked(useMutation).mockReturnValue(writePlaceholders as never);
});

afterEach(cleanup);

describe('Setup', () => {
  it('writes the placeholder questions of a session that is being prepared', () => {
    const move = show('preparing');
    expect(screen.getByRole('status').textContent).toBe('Step 1 of 2');

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));

    expect(writePlaceholders).toHaveBeenCalledExactlyOnceWith({ secret: 'the secret' });
    expect(move).not.toHaveBeenCalled();
  });

  it('opens the first question of a session that is ready', () => {
    const move = show('ready');
    expect(screen.getByRole('status').textContent).toBe('Step 2 of 2');

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));

    expect(move).toHaveBeenCalledExactlyOnceWith({ stage: 'live', question: 0, step: 'asking' });
    expect(writePlaceholders).not.toHaveBeenCalled();
  });

  it('waits for the backend before the next step', () => {
    show('ready', true);

    expect(screen.getByRole('button', { name: 'Next step' })).toHaveProperty('disabled', true);
  });
});
