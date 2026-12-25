import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useAction, useMutation } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawBench, TranscriptionBench } from '../../../src/bench/transcription';
import { withdrawConsent } from '../../../src/session/consent';
import { FakeNode, getUserMedia, plugIn } from '../../fixtures/transcripts/fakeMicrophone';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';
import { readRecording } from '../../fixtures/transcripts/read';

vi.mock('convex/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAction: vi.fn(),
  useMutation: vi.fn(),
}));

/** What was asked of the backend, by name, in order. */
let asked: [string, unknown][];
/** What the backend replies, by name. */
let replies: Record<string, () => Promise<unknown>>;
const known = new Map<string, (args: unknown) => Promise<unknown>>();

/**
 * Stands in for a function of the backend.
 *
 * @param reference - The function.
 * @returns The same stand-in for the same function, as the real hooks do.
 */
function answer(reference: Parameters<typeof getFunctionName>[0]) {
  const name = getFunctionName(reference);
  const made =
    known.get(name) ??
    (async (args: unknown) => {
      asked.push([name, args]);
      return await (replies[name]?.() ?? null);
    });
  known.set(name, made);
  return made as never;
}

/**
 * Presses a button and lets what follows happen.
 *
 * @param name - The words on it.
 */
async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

/** Agrees on the consent screen. */
async function agree(): Promise<void> {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
  await press('Agree and continue');
}

/**
 * Lets the transcriber do something.
 *
 * @param work - What.
 */
async function happen(work: () => void): Promise<void> {
  await act(async () => work());
}

beforeEach(() => {
  vi.useFakeTimers();
  plugIn();
  FakeSocket.forget();
  vi.stubGlobal('WebSocket', FakeSocket);
  asked = [];
  replies = {
    'sessions:start': async () => 'the secret',
    'transcription:token': async () => 'a token',
  };
  vi.mocked(useAction).mockImplementation(answer);
  vi.mocked(useMutation).mockImplementation(answer);
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the bench page of transcription', () => {
  it('shows the consent screen first, and opens nothing before the yes', async () => {
    render(<TranscriptionBench />);

    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    await agree();
    expect(screen.getByRole('heading', { name: 'Transcription' })).toBeDefined();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it('goes back to the consent screen after a no', async () => {
    render(<TranscriptionBench />);
    await press('See the sample instead');
    expect(screen.getByText('Nothing is opened without a yes.')).toBeDefined();
    await press('Ask me again');

    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
  });

  it('takes a session of its own to its first question, and deletes it afterwards', async () => {
    render(<TranscriptionBench />);
    await agree();
    await press('Start');
    const secret = 'the secret';
    const step = (name: string) => ({ secret, to: { stage: 'live', question: 0, step: name } });
    expect(asked).toEqual([
      ['sessions:start', { microphone: true }],
      ['questions:writePlaceholders', { secret }],
      ['sessions:move', step('asking')],
      ['sessions:move', step('answering')],
      ['transcription:token', { secret }],
    ]);

    await happen(() => FakeSocket.made[0]?.accept());
    await press('Done');
    expect(screen.getByRole('status').textContent).toBe('Waiting for the last words.');
    await happen(() => FakeSocket.made[0]?.tell({ type: 'Termination' }));
    expect(screen.getByRole('status').textContent).toBe('The answer is over.');

    expect(asked.slice(5)).toEqual([['retention:end', { secret }]]);
    expect(FakeSocket.open).toEqual([]);
  });

  it('states a yes only when there is one as "Start" is pressed, and otherwise asks again', async () => {
    render(<TranscriptionBench />);
    await agree();
    withdrawConsent();
    await press('Start');

    expect(asked).toEqual([]);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
    await agree();
    await press('Start');
    expect(asked[0]).toEqual(['sessions:start', { microphone: true }]);
  });

  it('shows each word with its delay, and counts what the first proof needs', async () => {
    render(<TranscriptionBench />);
    await agree();
    await press('Start');
    await happen(() => FakeSocket.made[0]?.accept());
    await happen(() => {
      for (let sound = 0; sound < 40; sound++) {
        const data = { pcm: new ArrayBuffer(1600), level: 0.2 };
        FakeNode.made[0]?.port.onmessage?.({ data });
      }
    });
    const words = [
      { text: 'So,', start: 500, end: 900 },
      { text: 'um,', start: 1300, end: 1500 },
      { text: 'yes.', start: 1500, end: 1800 },
    ];
    const turn = { type: 'Turn', turn_order: 0, end_of_turn: false, turn_is_formatted: false };
    await happen(() => FakeSocket.made[0]?.tell({ ...turn, words }));

    expect(screen.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'So, 1100 ms',
      'um, 500 ms',
      'yes. 200 ms',
    ]);
    expect(
      screen.getByText(
        '3 words. 2 of them were shown within 700 ms, and the slowest took 1100 ms. "Um" or "uh" was heard 1 time.',
      ),
    ).toBeDefined();
  });

  it('saves the words and their timings in the shape of the labelled answers, and nothing else', async () => {
    let saved: Blob | undefined;
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (file: Blob) => {
          saved = file;
          return 'blob:made-up';
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<TranscriptionBench />);
    await agree();
    expect(screen.queryByRole('button', { name: 'Save words and timings' })).toBeNull();
    await press('Start');
    await happen(() => {
      FakeSocket.made[0]?.accept();
      FakeSocket.made[0]?.play(readRecording('01').connections[0]?.slice(0, -1) ?? []);
    });
    await press('Done');
    await happen(() => FakeSocket.made[0]?.tell({ type: 'Termination' }));
    await press('Save words and timings');

    expect(click).toHaveBeenCalledTimes(1);
    const { words, answerEndsAt, ...rest } = JSON.parse((await saved?.text()) ?? '');
    expect(words[0]).toEqual({ text: 'My', start: 1216, end: 1635 });
    expect(words).toHaveLength(4);
    expect(answerEndsAt).toBeGreaterThanOrEqual(4155);
    expect(rest).toEqual({
      id: 'recorded-answer',
      question: '',
      asks: [],
      about: '',
      origin: 'recorded',
      said: { ownPart: null, specifics: null, result: null },
      expected: [],
    });
  });

  it('lets the person type when the words may be incomplete, and shows what would be sent', async () => {
    render(<TranscriptionBench />);
    await agree();
    await press('Start');
    await happen(() => FakeSocket.made[0]?.play(readRecording('07').connections[0] ?? []));

    expect(screen.getByRole('alert').textContent).toContain('The transcriber refused');
    fireEvent.change(screen.getByRole('textbox', { name: 'Type your answer' }), {
      target: { value: 'My manager Priya agreed.' },
    });
    expect(screen.getByText('My manager [name] agreed.')).toBeDefined();
  });

  it('says what the backend says when it gives no session', async () => {
    replies['sessions:start'] = async () => {
      throw new ConvexError('Many interviews have been started in the last hour.');
    };
    render(<TranscriptionBench />);
    await agree();
    await press('Start');

    expect(screen.getByRole('alert').textContent).toBe(
      'Many interviews have been started in the last hour.',
    );
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start' })).toHaveProperty('disabled', false);
  });
});

it('is drawn with a backend, or says which setting is missing', async () => {
  const container = document.createElement('div');
  await act(async () => drawBench(container, {}));
  expect(container.textContent).toContain('VITE_CONVEX_URL is not set');

  const other = document.createElement('div');
  await act(async () => drawBench(other, { VITE_CONVEX_URL: 'https://example.convex.cloud' }));
  expect(other.querySelector('h1')?.textContent).toBe('Before you start');
});
