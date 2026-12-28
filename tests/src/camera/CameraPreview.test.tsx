import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraPreview } from '../../../src/camera/CameraPreview';
import type { Camera, CameraState } from '../../../src/camera/useCamera';

afterEach(cleanup);

const PROBLEMS = ['refused', 'missing', 'busy', 'stopped', 'failed', 'left'] as const;

/**
 * Makes a camera that does nothing.
 *
 * @param change - What it shows, apart from being on with a face found.
 */
function makeCamera(change: Partial<Camera> = {}): Camera {
  return {
    state: 'on',
    hasFace: true,
    look: 'todo',
    isAnswering: false,
    showIn: vi.fn(),
    startLook: vi.fn(),
    tryAgain: vi.fn(),
    ...change,
  };
}

/**
 * Draws the preview and reads its line.
 *
 * @param change - What the camera shows.
 */
function say(change: Partial<Camera>): string {
  cleanup();
  render(<CameraPreview camera={makeCamera(change)} />);
  return screen.getByRole('status').textContent ?? '';
}

/** Lists the words on the buttons. */
function listButtons(): (string | null)[] {
  return screen.queryAllByRole('button').map(({ textContent }) => textContent);
}

describe('CameraPreview', () => {
  it('gives its video to the camera, silent and without a player', () => {
    const camera = makeCamera();
    render(<CameraPreview camera={camera} />);
    const video = screen.getByLabelText<HTMLVideoElement>('Your own picture');

    expect(camera.showIn).toHaveBeenCalledWith(video);
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.controls).toBe(false);
  });

  it('shows the picture only while the camera is on', () => {
    const states: CameraState[] = ['off', 'opening', 'loading', 'on', ...PROBLEMS];
    const shown = states.filter((state) => {
      say({ state });
      return !screen.getByLabelText<HTMLVideoElement>('Your own picture').hidden;
    });

    expect(shown).toEqual(['loading', 'on']);
  });

  it('asks for the three-second look, and offers it again', () => {
    const camera = makeCamera();
    render(<CameraPreview camera={camera} />);
    expect(screen.getByRole('status').textContent).toBe(
      'Look into the camera for three seconds before you answer. Your answers are compared with that look.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start the three seconds' }));
    expect(camera.startLook).toHaveBeenCalledOnce();

    expect(say({ look: 'looking' })).toBe('Look into the camera now, until this line changes.');
    expect(listButtons()).toEqual([]);
    expect(say({ look: 'done' })).toMatch(/^Done\./);
    expect(listButtons()).toEqual(['Take the three seconds again']);
  });

  it('leaves the person alone during an answer', () => {
    expect(say({ isAnswering: true, look: 'done' })).toBe(
      'The camera is on. Your picture stays on this device.',
    );
    expect(listButtons()).toEqual([]);
  });

  it('says so when no face is found', () => {
    expect(say({ hasFace: false })).toMatch(/^No face is found in the picture\./);
    expect(say({ hasFace: false, isAnswering: true })).toMatch(/^No face is found/);
  });

  it.each(PROBLEMS)('says that the interview works without the camera when it is %s', (state) => {
    const camera = makeCamera({ state });
    render(<CameraPreview camera={camera} />);

    expect(screen.getByRole('status').textContent).toMatch(
      /The interview works without (?:it|one)\.$/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try the camera again' }));
    expect(camera.tryAgain).toHaveBeenCalledOnce();
  });

  it('never judges the person', () => {
    const lines = [
      ...(['off', 'opening', 'loading', 'on', ...PROBLEMS] as const).map((state) => say({ state })),
      say({ hasFace: false }),
      say({ look: 'looking' }),
      say({ look: 'done' }),
      say({ isAnswering: true }),
    ];

    expect(new Set(lines).size).toBe(lines.length);
    expect(lines.join(' ')).not.toMatch(
      /confiden|nerv|calm|mood|emotion|express|smil|engag|attent|focus|score|should|better/i,
    );
  });

  it('turns the picture round as a mirror does, on the page alone', () => {
    expect(readFileSync('src/camera/CameraPreview.css', 'utf8')).toMatch(/transform: scaleX\(-1\)/);
  });
});

it('uses the single status for the reminder about notes', () => {
  expect(say({ isAnswering: true, look: 'done', gazeReminder: 'repeatedAway' })).toBe(
    'If you’re using notes, look up for your next point.',
  );
});
