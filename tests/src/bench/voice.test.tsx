import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../../../bench/voice.html?raw';
import { drawBench, MADE_UP_SOUND, VoiceBench } from '../../../src/bench/voice';
import { withdrawConsent } from '../../../src/session/consent';
import { FakeAudio, type FakeSpeaker, plugInSound } from '../../fixtures/speech/fakeSound';

vi.mock('convex/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAction: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

/** What was asked of the backend, by name, in order. */
let asked: [string, unknown][];
/** What the backend replies, by name. */
let replies: Record<string, () => Promise<unknown>>;
/** What the backend lists for a session that is open. */
let listed: object[] | undefined;
let speaker: FakeSpeaker;

/**
 * Stands in for a function of the backend.
 *
 * @param reference - The function.
 */
function answer(reference: Parameters<typeof getFunctionName>[0]) {
  const name = getFunctionName(reference);
  return (async (args: unknown) => {
    asked.push([name, args]);
    return await (replies[name]?.() ?? null);
  }) as never;
}

/**
 * Presses a button and lets what follows happen.
 *
 * @param name - The words on it.
 * @param place - Which of several.
 */
async function press(name: string, place = 0): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[place] ?? expect.fail(name));
  });
}

/**
 * Lets time pass, a second at a time, so that the page is drawn in between.
 *
 * @param ms - How long.
 */
async function wait(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 1000) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  }
}

/** Reads what the page says of each question. */
const lines = (): (string | null | undefined)[] =>
  screen.getAllByRole('listitem').map((item) => item.querySelector('span')?.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  speaker = plugInSound();
  // The page itself holds this element, so that its address is one of the page's own.
  const sound = document.createElement('audio');
  sound.id = MADE_UP_SOUND;
  sound.src = '/voice.wav';
  document.body.append(sound);
  asked = [];
  listed = undefined;
  replies = { 'sessions:start': async () => 'the secret' };
  vi.mocked(useAction).mockImplementation(answer);
  vi.mocked(useMutation).mockImplementation(answer);
  vi.mocked(useQuery).mockImplementation((...[, args]) => (args === 'skip' ? undefined : listed));
});

afterEach(() => {
  cleanup();
  document.getElementById(MADE_UP_SOUND)?.remove();
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the bench page of the voice, with made-up voices', () => {
  it('names a made-up sound that is there, by the name the code looks for', () => {
    const page = new DOMParser().parseFromString(html, 'text/html');

    expect(page.getElementById(MADE_UP_SOUND)?.getAttribute('src')).toBe(
      '/tests/fixtures/speech/voice.wav',
    );
  });

  it('says of each of the six questions when it had its voice, or that it has none', async () => {
    render(<VoiceBench problem="No backend." />);
    await press('Use made-up voices');
    expect(new Set(lines().map((line) => line?.slice(12)))).toEqual(
      new Set(['the voice is being made.']),
    );

    await wait(9000);
    expect(lines()).toEqual([
      'Question 1: ready after 1.0 s.',
      'Question 2: ready after 2.0 s.',
      'Question 3: no voice after 3.0 s.',
      'Question 4: ready after 6.0 s.',
      'Question 5: the voice is being made.',
      'Question 6: ready after 9.0 s.',
    ]);

    await wait(51_000);
    expect(lines()[4]).toBe('Question 5: no voice after 60.0 s.');
    expect(asked).toEqual([]);
  });

  it('asks a question with its file, and one without a file with the browser', async () => {
    render(<VoiceBench problem={null} />);
    await press('Use made-up voices');
    await wait(3000);

    await press('Ask it', 0);
    await act(async () => FakeAudio.made.at(-1)?.sound());
    expect(screen.getByText('The file is heard.')).toBeDefined();
    expect(FakeAudio.made.at(-1)?.url).toContain('voice.wav');
    expect(
      screen.getByText('Tell me about a pipeline you owned from start to finish.'),
    ).toBeDefined();

    for (const without of [2, 4]) {
      await press('Ask it', without);
      await act(async () => speaker.sound());
      expect(screen.getByText('The browser is heard.')).toBeDefined();
    }
    expect(FakeAudio.made.filter(({ isPlaying }) => isPlaying)).toEqual([]);
  });

  it('is silent once the person answers, and when the interview is ended', async () => {
    render(<VoiceBench problem={null} />);
    await press('Use made-up voices');
    await press('Ask it', 0);
    await press('Start answering');
    expect(screen.getByText('The person is answering. Nothing is heard.')).toBeDefined();
    expect(speaker.now).toBeNull();

    await press('Ask it', 1);
    expect(speaker.now).not.toBeNull();
    await press('End the interview');
    expect(speaker.now).toBeNull();
    expect(screen.getByRole('button', { name: 'Use made-up voices' })).toBeDefined();
  });
});

describe('the bench page of the voice, with the real service', () => {
  /** Agrees on the consent screen. */
  async function agree(): Promise<void> {
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    await press('Agree and continue');
  }

  it('asks for consent first, writes the questions of a made-up post, and deletes the session', async () => {
    render(<VoiceBench problem={null} />);
    await press('Use the real service');
    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
    await agree();
    expect(asked).toEqual([]);
    listed = [
      { order: 0, text: 'The first?', voice: 'ready', voiceUrl: 'https://example.com/a' },
      { order: 1, text: 'The second?', voice: 'waiting', voiceUrl: null },
    ];

    await press('Write and voice the questions');

    expect(asked).toMatchObject([
      ['sessions:start', { microphone: true }],
      ['prepare:writeQuestions', { secret: 'the secret', round: 'manager' }],
    ]);
    expect(lines()).toEqual([
      'Question 1: ready after 0.0 s.',
      'Question 2: no voice was asked for.',
    ]);
    await press('End the interview');
    expect(asked.at(-1)).toEqual(['retention:end', { secret: 'the secret' }]);
  });

  it('says what went wrong, and deletes the session that was started', async () => {
    replies['prepare:writeQuestions'] = async () => {
      throw new ConvexError('HEDRA_API_KEY is not set.');
    };
    render(<VoiceBench problem={null} />);
    await press('Use the real service');
    await agree();

    await press('Write and voice the questions');

    expect(screen.getByRole('alert').textContent).toBe('HEDRA_API_KEY is not set.');
    expect(asked.at(-1)).toEqual(['retention:end', { secret: 'the secret' }]);
  });

  it('starts nothing without a yes at the moment of the press', async () => {
    render(<VoiceBench problem={null} />);
    await press('Use the real service');
    await agree();
    withdrawConsent();

    await press('Write and voice the questions');

    expect(asked).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
  });

  it('cannot be chosen without a backend, and says why', async () => {
    const container = document.createElement('div');
    document.body.append(container);

    await act(async () => drawBench(container, {}));

    const real = screen.getByRole<HTMLButtonElement>('button', { name: 'Use the real service' });
    expect(real.disabled).toBe(true);
    expect(screen.getByText(/^VITE_CONVEX_URL is not set\./)).toBeDefined();
    container.remove();
  });
});
