import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuestionPlayer } from '../../../src/voice/QuestionPlayer';
import type { VoiceState } from '../../../src/voice/useQuestionVoice';

const TEXT = 'What have you built?';

/**
 * Shows the player.
 *
 * @param state - What the voice is doing.
 * @param isAsking - Whether the question is being asked.
 */
function show(state: VoiceState, isAsking = true) {
  const voice = { state, play: vi.fn(), stop: vi.fn() };
  render(<QuestionPlayer text={TEXT} voice={voice} isAsking={isAsking} />);
  return voice;
}

const STATES: readonly [VoiceState, string, 'play' | 'stop', string][] = [
  [{ name: 'silent' }, 'Hear it again', 'play', ''],
  [{ name: 'beginning' }, 'Stop the voice', 'stop', ''],
  [{ name: 'speaking', source: 'file' }, 'Stop the voice', 'stop', ''],
  [{ name: 'speaking', source: 'browser' }, 'Stop the voice', 'stop', ''],
  [
    { name: 'blocked' },
    'Hear the question',
    'play',
    'Your browser plays no sound until you press the button.',
  ],
  [
    { name: 'unable' },
    'Try the voice again',
    'play',
    'The question cannot be read aloud here. Please read it above.',
  ],
];

afterEach(cleanup);

describe('QuestionPlayer', () => {
  it.each(STATES)(
    'shows the text and one button when the voice is %o',
    (state, label, does, note) => {
      const voice = show(state);

      expect(screen.getByText(TEXT)).toBeDefined();
      expect(screen.getByRole('status').textContent).toBe(note);
      expect(screen.getAllByRole('button')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(voice[does]).toHaveBeenCalledTimes(1);
      expect(voice[does === 'play' ? 'stop' : 'play']).not.toHaveBeenCalled();
    },
  );

  it.each(STATES)(
    'shows the text alone while the person answers, when the voice is %o',
    (state) => {
      show(state, false);

      expect(screen.getByText(TEXT)).toBeDefined();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.getByRole('status').textContent).toBe('');
    },
  );
});
