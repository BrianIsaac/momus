import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FailureBench } from '../../../src/bench/failure';
import { WithErrorScreen } from '../../../src/errors/ErrorScreen';
import { readConsent, withdrawConsent } from '../../../src/session/consent';

/** Presses a button by its name. */
const press = (name: string): void => void fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <WithErrorScreen>
      <FailureBench />
    </WithErrorScreen>,
  );
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  vi.restoreAllMocks();
});

describe('the failure bench', () => {
  it('asks for consent, then breaks the screen when its button is pressed', () => {
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    press('Agree and continue');
    expect(readConsent().microphone).toBe(true);
    expect(screen.getByText(/^You agreed/)).toBeDefined();

    press('Break this screen');

    expect(screen.getByRole('heading').textContent).toBe('This screen stopped working');
  });

  it('breaks the screen without consent too, and says that nothing is reported then', () => {
    press('See the sample instead');
    expect(readConsent().microphone).toBe(false);
    expect(screen.getByText('You did not agree, so nothing is reported.')).toBeDefined();

    press('Break this screen');

    expect(screen.getByRole('heading').textContent).toBe('This screen stopped working');
  });
});
