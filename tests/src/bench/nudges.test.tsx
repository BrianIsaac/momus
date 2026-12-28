import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planDeliveries } from '../../../harness/replay';
import { scoreAnswer } from '../../../harness/score';
import { type BenchTools, drawBench, NudgesBench } from '../../../src/bench/nudges';
import { withdrawConsent } from '../../../src/session/consent';
import { FakeNode, getUserMedia, plugIn } from '../../fixtures/transcripts/fakeMicrophone';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';

vi.mock('convex/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAction: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

const FOLDER = 'tests/fixtures/nudges';
/** What `bench/nudges.html` hands to the page. */
const TOOLS: BenchTools = {
  answers: readdirSync(FOLDER)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(`${FOLDER}/${name}`, 'utf8'))),
  planDeliveries,
  scoreAnswer,
  jobPost: JSON.parse(readFileSync('tests/fixtures/jobPosts/01-data-engineer.json', 'utf8')),
};

const RESULT = 'You have not said the result yet.';
const QUESTIONS = ['How did you cut the delay?', 'Why this team?'].map((text, order) => ({
  text,
  order,
  asks: ['ownPart', 'specifics', 'result'],
}));

/** What was asked of the backend, by name, in order. */
let asked: [string, unknown][];
/** What the backend replies, by name. */
let replies: Record<string, () => Promise<unknown>>;
const known = new Map<string, unknown>();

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

/**
 * Lets time pass, a little at a time, because the page is drawn again only after each `act`.
 *
 * @param ms - How long.
 */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 50)));
  }
}

/**
 * Opens the page.
 *
 * @param env - The settings it was built with.
 */
function open(env: Parameters<typeof drawBench>[1]): void {
  render(<NudgesBench env={env} tools={TOOLS} />);
}

/** Reads the line of the nudge. */
function readNudge(): string | null {
  return screen.getByRole('status').textContent;
}

/**
 * Chooses a labelled answer and plays it.
 *
 * @param id - Its name.
 */
async function playAnswer(id: string): Promise<void> {
  open({});
  fireEvent.change(screen.getByRole('combobox', { name: 'Answer' }), { target: { value: id } });
  await press('Play');
}

/** Goes to answers by voice, over the consent screen. */
async function goToVoice(): Promise<void> {
  open({ VITE_CONVEX_URL: 'https://example.convex.cloud' });
  await press('Answer by voice');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
  await press('Agree and continue');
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
    'nudges:judge': async () => ({ ownPart: null, specifics: null, result: null }),
  };
  vi.mocked(useAction).mockImplementation(answer);
  vi.mocked(useMutation).mockImplementation(answer);
  vi.mocked(useQuery).mockImplementation((...[, args]) =>
    args === 'skip' || !asked.some(([name]) => name === 'prepare:writeQuestions')
      ? undefined
      : QUESTIONS,
  );
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a labelled answer on the bench page', () => {
  it('06 shows its nudge between 1.2 and 1.3 seconds after the word that earns it, for six seconds', async () => {
    const { words } = TOOLS.answers[5] ?? expect.fail('there is no sixth answer');
    const stall = words[122]?.end ?? 0;
    await playAnswer('06-stalls-before-the-result');

    await pass(stall + 1_199);
    expect(readNudge()).toBe('');
    await pass(101);
    expect(readNudge()).toBe(RESULT);
    await pass(5_800);
    expect(readNudge()).toBe(RESULT);
    await pass(300);
    expect(readNudge()).toBe('');

    await pass(10_000);
    expect(
      screen.getByText('Expected: 1. Shown at the right pause: 1. Missed: 0. False: 0.'),
    ).toBeDefined();
    expect(screen.getByText('Calls: 2')).toBeDefined();
    expect(
      screen.getByText(/^Shown: "You have not said the result yet\." after word 123, 12\d\d ms/),
    ).toBeDefined();
    expect(screen.getByText(/^Time of each call: 6\d\d ms, 6\d\d ms$/)).toBeDefined();
  });

  it('01 shows none', async () => {
    await playAnswer('01-complete-with-a-breath-before-the-result');
    for (let second = 0; second < 70; second++) {
      await pass(1_000);
      expect(readNudge()).toBe('');
    }

    expect(
      screen.getByText('Expected: 0. Shown at the right pause: 0. Missed: 0. False: 0.'),
    ).toBeDefined();
    expect(screen.getByText('Calls: 3')).toBeDefined();
  });

  it('asks no backend and opens no microphone, and needs no address', async () => {
    await playAnswer('06-stalls-before-the-result');
    await pass(65_000);

    expect(asked).toEqual([]);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(FakeSocket.made).toEqual([]);
  });

  it('can be stopped, and played again from the start', async () => {
    await playAnswer('06-stalls-before-the-result');
    await pass(20_000);
    await press('Stop');
    const said = screen.getByRole('region', { name: 'Words' }).textContent ?? '';
    await pass(60_000);
    expect(screen.getByRole('region', { name: 'Words' }).textContent).toBe(said);
    expect(screen.getByText('Calls: 0')).toBeDefined();
    await press('Play');

    expect(screen.getByRole('region', { name: 'Words' }).textContent).toBe('');
  });

  it('shows no nudge once they are switched off', async () => {
    await playAnswer('06-stalls-before-the-result');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show nudges while I answer' }));
    await pass(65_000);

    expect(screen.getByText('Calls: 0')).toBeDefined();
    expect(screen.queryByText(/^Shown:/)).toBeNull();
  });
});

describe('an answer by voice on the bench page', () => {
  it('says which setting is missing without an address of the backend', async () => {
    open({});
    await press('Answer by voice');

    expect(screen.getByRole('alert').textContent).toContain('VITE_CONVEX_URL is not set');
    expect(asked).toEqual([]);
  });

  it('comes after the consent screen, and a no leads back to the labelled answers', async () => {
    open({ VITE_CONVEX_URL: 'https://example.convex.cloud' });
    await press('Answer by voice');
    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
    await press('See the sample instead');

    expect(screen.getByRole('heading', { name: 'Nudges' })).toBeDefined();
    expect(asked).toEqual([]);
  });

  it('starts a session only with a stated yes at that moment', async () => {
    await goToVoice();
    withdrawConsent();
    await press('Write the questions');

    expect(asked).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
  });

  it('takes one question after the other in one session, with a hold for each, and deletes it', async () => {
    await goToVoice();
    await press('Write the questions');
    expect(asked[0]).toEqual(['sessions:start', { microphone: true }]);
    expect(screen.getByText('How did you cut the delay?')).toBeDefined();
    asked = asked.slice(0, 2);
    await press('Answer');
    await act(async () => FakeSocket.made[0]?.accept());
    const words = Array.from({ length: 100 }, (_, index) => ({
      text: 'then',
      start: 500 + index * 400,
      end: 800 + index * 400,
    }));
    for (let at = 0; at < 42_000; at += 50) {
      await pass(50);
      await act(async () => {
        const level = at < 40_400 ? 0.2 : 0;
        FakeNode.made[0]?.port.onmessage?.({ data: { pcm: new ArrayBuffer(1600), level } });
        if (at === 40_600) {
          const turn = { type: 'Turn', turn_order: 0, end_of_turn: false };
          FakeSocket.made[0]?.tell({ ...turn, turn_is_formatted: false, words });
        }
      });
    }
    expect(readNudge()).toBe('Say what you did yourself.');
    await press('Done');
    await act(async () => FakeSocket.made[0]?.tell({ type: 'Termination' }));
    await press('Next question');
    expect(screen.getByText('Why this team?')).toBeDefined();
    await press('Answer');
    await act(async () => FakeSocket.made[1]?.accept());
    await pass(100);
    await press('Done');
    await act(async () => FakeSocket.made[1]?.tell({ type: 'Termination' }));
    expect(screen.queryByRole('button', { name: 'Next question' })).toBeNull();
    await press('Leave');

    const about = (question: number) => ({ secret: 'the secret', question });
    const step = (question: number, name: string) => [
      'sessions:move',
      { secret: 'the secret', to: { stage: 'live', question, step: name } },
    ];
    expect(asked.slice(2)).toEqual([
      step(0, 'asking'),
      step(0, 'answering'),
      ['transcription:token', { secret: 'the secret' }],
      ['nudges:open', about(0)],
      ['nudges:judge', { ...about(0), heard: words.map(({ text }) => text).join(' ') }],
      ['nudges:close', about(0)],
      step(0, 'reviewing'),
      step(0, 'done'),
      step(1, 'asking'),
      step(1, 'answering'),
      ['transcription:token', { secret: 'the secret' }],
      ['nudges:open', about(1)],
      ['nudges:close', about(1)],
      ['retention:end', { secret: 'the secret' }],
    ]);
    expect(screen.getByRole('heading', { name: 'Nudges' })).toBeDefined();
  });

  it('says what the backend says when it writes no questions', async () => {
    replies['prepare:writeQuestions'] = async () => {
      throw new ConvexError('HEDRA_API_KEY is not set, so momus cannot ask the text model.');
    };
    await goToVoice();
    await press('Write the questions');

    expect(screen.getByRole('alert').textContent).toContain('HEDRA_API_KEY is not set');
  });

  it('says why there are no nudges when the hold is refused', async () => {
    replies['nudges:open'] = async () => {
      throw new ConvexError(
        'momus cannot use one of its services, because it has no price for it.',
      );
    };
    await goToVoice();
    await press('Write the questions');
    await press('Answer');
    await act(async () => FakeSocket.made[0]?.accept());
    await pass(100);

    expect(
      screen.getByText(
        'No more nudges: momus cannot use one of its services, because it has no price for it.',
      ),
    ).toBeDefined();
  });
});

it('is drawn without a backend', async () => {
  const container = document.createElement('div');
  await act(async () => drawBench(container, {}, TOOLS));

  expect(container.querySelector('h1')?.textContent).toBe('Nudges');
  expect(container.querySelectorAll('option')).toHaveLength(10);
});

it('puts a checked stop question in the polite line once and never reports the fixed sentence', async () => {
  const draft = 'What happened to the parser?';
  replies['nudges:open'] = async () => 'stop';
  replies['nudges:judge'] = async () => ({ ownPart: null, specifics: null, result: null, draft });
  await goToVoice();
  await press('Write the questions');
  await press('Answer');
  await act(async () => FakeSocket.made[0]?.accept());
  const line = screen.getByRole('status');
  const changes: string[] = [];
  const observer = new MutationObserver(() => changes.push(readNudge() ?? ''));
  observer.observe(line, { childList: true, subtree: true, characterData: true });
  const words = 'I rewrote the parser'.split(' ').map((text, i) => ({
    text,
    start: i * 5000,
    end: (i + 1) * 5000,
  }));
  await act(async () => {
    FakeNode.made[0]?.port.onmessage?.({ data: { pcm: new ArrayBuffer(20_000 * 32), level: 0.2 } });
    FakeSocket.made[0]?.tell({
      type: 'Turn',
      turn_order: 0,
      end_of_turn: false,
      turn_is_formatted: false,
      words,
    });
  });
  for (let at = 0; at < 5_500; at += 50) {
    await pass(50);
    await act(async () => {
      FakeNode.made[0]?.port.onmessage?.({ data: { pcm: new ArrayBuffer(1600), level: 0 } });
    });
  }
  observer.disconnect();
  expect(changes).toEqual([draft]);
  expect(screen.getByRole('status')).toBe(line);
  expect(line.firstElementChild?.childNodes[0]?.nodeType).toBe(Node.TEXT_NODE);
  expect(document.body.textContent).not.toContain(RESULT);
  await pass(6_000);
  expect(readNudge()).toBe('');
  expect(document.body.textContent).not.toContain(RESULT);
});
