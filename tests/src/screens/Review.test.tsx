import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureDelivery } from '../../../shared/delivery/measure';
import type { Feedback } from '../../../shared/feedback/parse';
import type { LiveState } from '../../../shared/interview/types';
import { Review } from '../../../src/screens/Review';
import { NO_CONNECTION, PATIENCE_MS } from '../../../src/session/ConnectionLine';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import {
  forgetTab,
  type KeptAnswer,
  keepAnswer,
  useTabRecord,
} from '../../../src/session/tabRecord';
import type { SessionHandle } from '../../../src/session/useSession';

/** What the backend does, by the name of the function. A query gives a value, the others a promise. */
const backend = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  calls: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(),
  isConnected: true,
}));

vi.mock('convex/react', () => {
  const call = (of: never) => (args: never) => backend.calls(getFunctionName(of), args);
  return {
    useAction: call,
    useMutation: call,
    useQuery: (of: never, args: unknown) =>
      args === 'skip' ? undefined : backend.queries[getFunctionName(of)],
    useConvexConnectionState: () => ({ isWebSocketConnected: backend.isConnected }),
  };
});

const GO_ON = 'You can go on with the interview.';
const WAITING = 'momus is writing the review. It can take 20 seconds.';
const FEEDBACK: Feedback = {
  comments: [{ about: 'worked', text: 'You said who led it.', quote: 'I led it' }],
  betterAnswer: [{ text: 'I led it.', source: 'answer' }],
};
const ANSWER: KeptAnswer = {
  question: 0,
  text: 'What have you built?',
  transcript: 'I led it.',
  delivery: measureDelivery({
    words: ['I', 'led', 'it.'].map((text, at) => ({ text, start: at * 500, end: at * 500 + 400 })),
    specifics: 'notChecked',
    countFillers: false,
  }),
  feedback: null,
  isTimeUp: false,
  isSaved: true,
};

/** Puts an answer into the record of the tab, as the interview screen does. */
function keep(answer: KeptAnswer): void {
  render(<Opened />).unmount();
  act(() => keepAnswer('the secret', answer));
}

/** Opens the record of the tab for the session. */
function Opened(): null {
  useTabRecord('the secret');
  return null;
}

/**
 * Draws the review of one question of an interview with two.
 *
 * @param given - The question, counted from 0, its step, and whether the backend is busy.
 */
async function show({
  question = 0,
  step = 'reviewing',
  busy = false,
}: {
  question?: number;
  step?: LiveState['step'];
  busy?: boolean;
} = {}): Promise<void> {
  const session = {
    status: { name: 'open', secret: 'the secret' },
    ...{ busy, failure: null },
    attempt: async (work: () => Promise<unknown>) => void (await work().catch(() => {})),
  } as unknown as SessionHandle;
  await act(
    async () =>
      void render(
        <StrictMode>
          <Review state={{ stage: 'live', question, step }} questionCount={2} session={session} />
        </StrictMode>,
      ),
  );
}

/** Lists what was asked of the backend, with where the interview was sent. */
function listCalls(): unknown[] {
  return backend.calls.mock.calls.map(([name, { to }]) => (to ? [name, to] : name));
}

/**
 * Presses a button.
 *
 * @param name - The words on it.
 */
async function press(name: string): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })));
}

beforeEach(() => {
  backend.queries = {};
  backend.isConnected = true;
  backend.calls.mockReset().mockResolvedValue(null);
  agreeTo({ microphone: true, camera: false });
});

afterEach(() => {
  cleanup();
  forgetTab();
  withdrawConsent();
});

describe('the review', () => {
  it('is asked for once, also in strict mode, and the way on is open meanwhile', async () => {
    let write: (feedback: Feedback) => void = () => {};
    backend.calls.mockReturnValue(
      new Promise((resolve) => {
        write = resolve;
      }),
    );
    keep(ANSWER);
    await show();

    expect(screen.getByRole('status').textContent).toBe(WAITING);
    expect(listCalls()).toEqual(['feedback:write']);
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveProperty('disabled', false);
    }
    await act(async () => write(FEEDBACK));

    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getByText('You said who led it.')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'A better answer' })).toBeDefined();
  });

  it('shows the question, the words and what could be heard at once', async () => {
    backend.calls.mockReturnValue(new Promise(() => {}));
    keep(ANSWER);
    await show();

    expect(screen.getByText('What have you built?')).toBeDefined();
    expect(within(screen.getByRole('group')).getByText('I led it.')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeDefined();
    expect(document.body.textContent).not.toContain('Words such as “um”');
    expect(document.body.textContent).not.toContain('three minutes');
  });

  it.each([
    [
      'an error of the network',
      new Error('I led it.'),
      `momus could not write a review of this answer. ${GO_ON}`,
    ],
    [
      'a sentence that names a setting',
      new ConvexError('HEDRA_API_KEY is not set, so momus cannot ask the text model.'),
      `momus could not write a review of this answer. ${GO_ON}`,
    ],
    [
      'a sentence for the person',
      new ConvexError('momus has reached what it may spend today.'),
      `momus has reached what it may spend today. ${GO_ON}`,
    ],
    [
      'a sentence that says how to go on',
      new ConvexError(`momus has had its one try at a review of this answer. ${GO_ON}`),
      `momus has had its one try at a review of this answer. ${GO_ON}`,
    ],
  ])('says why there is none after %s', async (_what, error, sentence) => {
    backend.calls.mockRejectedValue(error);
    keep(ANSWER);
    await show();

    expect(screen.getByRole('status').textContent).toBe(sentence);
    expect(screen.getByRole('button', { name: 'Next question' })).toHaveProperty('disabled', false);
    expect(listCalls()).toEqual(['feedback:write']);
  });

  it('is asked for once more when the connection went while it was written', async () => {
    const cutOff = new Error('Connection lost while action was in flight');
    backend.calls.mockRejectedValueOnce(cutOff).mockResolvedValueOnce(FEEDBACK);
    keep(ANSWER);
    await show();

    expect(listCalls()).toEqual(['feedback:write', 'feedback:write']);
    expect(screen.getByText('You said who led it.')).toBeDefined();
    cleanup();

    backend.calls.mockReset().mockRejectedValue(cutOff);
    keep(ANSWER);
    await show();

    expect(listCalls()).toEqual(['feedback:write', 'feedback:write']);
    expect(screen.getByRole('status').textContent).toBe(
      `momus could not write a review of this answer. ${GO_ON}`,
    );
  });

  it.each([
    ['fails', ANSWER, 'momus could not write a review of this answer.'],
    [
      'has no words',
      { ...ANSWER, transcript: '' },
      'There are no words of this answer, so there is nothing to review.',
    ],
  ])(
    'does not speak of going on when it %s and no question is left',
    async (_what, answer, sentence) => {
      backend.calls.mockRejectedValue(new Error('Server Error'));
      keep({ ...answer, question: 1 });
      await show({ question: 1 });

      expect(screen.getByRole('status').textContent).toBe(sentence);
    },
  );

  it('is said to wait for the connection when that has gone, once, and no more when it is there', async () => {
    vi.useFakeTimers();
    try {
      backend.isConnected = false;
      let write: (feedback: Feedback) => void = () => {};
      backend.calls.mockReturnValue(
        new Promise((resolve) => {
          write = resolve;
        }),
      );
      keep(ANSWER);
      await show();
      expect(document.body.textContent).not.toContain('no connection');
      await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS));
      expect(document.body.textContent).toContain(NO_CONNECTION);

      await act(async () => write(FEEDBACK));
      expect(document.body.textContent).not.toContain(NO_CONNECTION);
      cleanup();

      // What was pressed waits as well, and App says so for it.
      backend.calls.mockReturnValue(new Promise(() => {}));
      keep(ANSWER);
      await show({ busy: true });
      expect(document.body.textContent).toContain(WAITING);
      await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS));
      expect(document.body.textContent).not.toContain(NO_CONNECTION);
    } finally {
      vi.useRealTimers();
    }
  });

  it('comes from what the backend keeps when an earlier request was still running', async () => {
    backend.calls.mockRejectedValue(new ConvexError(`One try. ${GO_ON}`));
    backend.queries['answers:get'] = { transcript: 'I led it.', feedback: FEEDBACK };
    keep(ANSWER);
    await show();

    expect(screen.getByText('You said who led it.')).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('is not said to be written before there is an answer', async () => {
    await show();

    expect(screen.getByRole('status').textContent).toBe('');
    expect(listCalls()).toEqual([]);
  });

  it('is not asked for when the backend has no words, and the person is told why', async () => {
    keep({ ...ANSWER, isSaved: false });
    await show();

    expect(screen.getByRole('status').textContent).toBe(
      `This answer was not saved when you pressed “Stop the interview”, so momus cannot review it. Only this tab has its words. ${GO_ON}`,
    );
    expect(listCalls()).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeDefined();
  });

  it('has the words of the answer under their name, when there are any', async () => {
    keep(ANSWER);
    await show();
    expect(screen.getByRole('group').textContent).toBe('The words of your answerI led it.');
    cleanup();

    keep({ ...ANSWER, transcript: '' });
    await show();

    expect(screen.queryByText('The words of your answer')).toBeNull();
  });

  it('is not asked for without words', async () => {
    keep({ ...ANSWER, transcript: ' - ' });
    await show();

    expect(screen.getByRole('status').textContent).toContain('There are no words of this answer');
    expect(listCalls()).toEqual([]);
  });
});

describe('the way on', () => {
  const done = { stage: 'live', question: 0, step: 'done' };

  beforeEach(() => keep({ ...ANSWER, feedback: FEEDBACK }));

  it('leads to the next question in one press', async () => {
    await show();
    await press('Next question');

    expect(listCalls()).toEqual([
      ['sessions:move', done],
      ['sessions:move', { stage: 'live', question: 1, step: 'asking' }],
    ]);
  });

  it('goes on from where the last try got to', async () => {
    await show({ step: 'done' });
    await press('Next question');

    expect(listCalls()).toEqual([
      ['sessions:move', { stage: 'live', question: 1, step: 'asking' }],
    ]);
  });

  it('leads to the end after any question, and shows nothing else on the way there', async () => {
    let answer: (value: unknown) => void = () => {};
    backend.calls.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await show();
    await press('Finish');
    expect(screen.getByRole('main').textContent).toBe('ReviewStopping the interview.');
    await act(async () => answer(null));

    expect(listCalls()).toEqual([
      ['sessions:move', done],
      ['sessions:move', { stage: 'finished' }],
    ]);
  });

  it('says what "Finish" does for as long as it can be pressed', async () => {
    const sentence =
      "“Finish” ends the interview and deletes it from momus's server. After that you can save a summary.";
    await show();
    expect(screen.getByText(sentence)).toBeDefined();
    backend.calls.mockReturnValueOnce(new Promise(() => {}));

    await press('Finish');

    expect(screen.queryByText(sentence)).toBeNull();
  });

  it('is open again when the end could not be reached', async () => {
    backend.calls.mockRejectedValueOnce(new Error('Server Error'));
    await show();
    await press('Finish');

    expect(screen.getByRole('button', { name: 'Finish' })).toBeDefined();
  });

  it('has no next question after the last one', async () => {
    keep({ ...ANSWER, question: 1, feedback: FEEDBACK });
    await show({ question: 1 });

    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Finish']);
  });

  it('waits while the backend is asked for something', async () => {
    await show({ busy: true });

    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveProperty('disabled', true);
    }
  });
});

it('sends nothing to be reviewed without a yes to the microphone', async () => {
  keep(ANSWER);
  withdrawConsent();
  await show();

  expect(listCalls()).toEqual([]);
  expect(screen.getByRole('button', { name: 'Go on' })).toBeDefined();
});
