import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Direction } from '../../../shared/gaze/classify';
import { CameraBench } from '../../../src/bench/camera';
import { withdrawConsent } from '../../../src/session/consent';

let seen: Direction | null;
vi.mock('../../../src/camera/faceLandmarker', () => ({
  loadFaceReader: async () => ({ read: () => seen, close: () => {} }),
}));

const getUserMedia = vi.fn(async (): Promise<MediaStream> => {
  throw Object.assign(new Error('no'), { name: 'NotFoundError' });
});

beforeEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  getUserMedia.mockReset();
  Reflect.deleteProperty(document, 'hidden');
  vi.useRealTimers();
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

  it('labels only the current camera situation during a bench answer', async () => {
    vi.useFakeTimers();
    for (let answer = 1; answer <= 2; answer++) {
      const track = Object.assign(new EventTarget(), { stop: vi.fn() });
      getUserMedia.mockResolvedValueOnce({ getTracks: () => [track] } as unknown as MediaStream);
    }
    const ahead = { across: 0, up: 0 };
    const aside = { across: 40, up: 0 };
    seen = ahead;
    render(<CameraBench />);
    tick('Microphone');
    tick('Camera');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Agree/ })));
    const video = screen.getByLabelText('Your own picture');
    let frozen = false;
    Object.defineProperties(video, {
      readyState: { value: 4 },
      currentTime: { get: () => (frozen ? 0 : performance.now() / 1000) },
    });
    /** Move the camera and read the bench label on the same clock. */
    function check(ms: number, next: Direction | null, label: string): void {
      seen = next;
      act(() => vi.advanceTimersByTime(ms));
      expect(screen.getByText(`Camera situation: ${label}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByText('Start the three seconds'));
    act(() => vi.advanceTimersByTime(4100));
    fireEvent.click(screen.getByText('Start answer 1'));
    check(35000, aside, 'none');
    check(500, ahead, 'none');
    check(4500, aside, 'repeated looks away');
    check(20000, aside, 'late drift');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    check(0, aside, 'none');
    Reflect.deleteProperty(document, 'hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    check(100, aside, 'none');
    check(3100, aside, 'late drift');
    frozen = true;
    check(1200, aside, 'none');
    frozen = false;
    check(3200, null, 'out of the picture');
    check(100, ahead, 'none');
    check(3200, aside, 'late drift');
    fireEvent.click(screen.getByText('End the answer'));
    expect(screen.queryByText(/^Camera situation:/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByText('Start answer 2')));
    check(40000, aside, 'none');
    check(20000, aside, 'late drift');
    fireEvent.click(screen.getByText('Withdraw consent'));
    check(100, aside, 'none');
  });

  it('turns nothing on after a refusal', () => {
    render(<CameraBench />);
    fireEvent.click(screen.getByRole('button', { name: 'See the sample instead' }));

    expect(screen.getByText('Nothing was turned on.')).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
