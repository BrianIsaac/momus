import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Landing } from '../../../src/screens/Landing';

afterEach(cleanup);

/**
 * Draws the landing screen.
 *
 * @param problem - Why the backend cannot be used, or null when it can.
 * @returns What is called for each of the two buttons.
 */
function show(problem: string | null) {
  const onSample = vi.fn();
  const onStart = vi.fn();
  render(<Landing problem={problem} onSample={onSample} onStart={onStart} />);
  return { onSample, onStart };
}

describe('Landing', () => {
  it('leads to the sample and to the interview', () => {
    const { onSample, onStart } = show(null);

    fireEvent.click(screen.getByRole('button', { name: 'See the sample' }));
    expect(onSample).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Start an interview' }));
    expect(onStart).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('says what is wrong instead of starting, and only when asked to start', () => {
    const { onSample, onStart } = show('The address is missing.');
    expect(screen.getByRole('alert').textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Start an interview' }));

    expect(screen.getByRole('alert').textContent).toBe('The address is missing.');
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'See the sample' }));
    expect(onSample).toHaveBeenCalledOnce();
  });
});
