import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraBench } from '../../../src/bench/camera';
import { withdrawConsent } from '../../../src/session/consent';

const getUserMedia = vi.fn(async () => {
  throw Object.assign(new Error('no'), { name: 'NotFoundError' });
});

beforeEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  getUserMedia.mockClear();
});

/** Ticks a box of the consent screen. */
function tick(name: string): void {
  fireEvent.click(screen.getByRole('checkbox', { name }));
}

describe('the bench page of the camera', () => {
  it('shows the consent screen first, and opens the camera only after it', async () => {
    render(<CameraBench />);
    tick('Microphone');
    tick('Camera');
    expect(getUserMedia).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Agree/ })));
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(screen.getByRole('status').textContent).toMatch(/^No camera was found\./);
    expect(screen.getByText('Faced the camera for 60% of this answer')).toBeTruthy();
  });

  it('leaves the camera alone when only the microphone was agreed to', async () => {
    render(<CameraBench />);
    tick('Microphone');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Agree/ })));
    fireEvent.click(screen.getByRole('button', { name: 'Start answer 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'End the answer' }));

    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('The camera is off.');
    expect(screen.getAllByRole('region', { name: 'Body language' })).toHaveLength(1);
  });

  it('turns nothing on after a refusal', () => {
    render(<CameraBench />);
    fireEvent.click(screen.getByRole('button', { name: 'See the sample instead' }));

    expect(screen.getByText('Nothing was turned on.')).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
