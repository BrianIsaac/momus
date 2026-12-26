import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useAction, useMutation } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUT_NOTE, parseFeedback } from '../../../shared/feedback/parse';
import { drawBench, FeedbackBench, startBench } from '../../../src/bench/feedback';
import { withdrawConsent } from '../../../src/session/consent';
import { ANSWERS, RECORDED, recorded } from '../../fixtures/feedback/load';

vi.mock('convex/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAction: vi.fn(),
  useMutation: vi.fn(),
}));

const FIXTURES = { answers: ANSWERS, recordings: RECORDED };
const HONEST = recorded('03-no-result');
/** What was asked of the backend, by name, in order. */
let asked: [string, unknown][];
/** What the backend replies, by name. */
let replies: Record<string, () => Promise<unknown>>;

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
 */
async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

/**
 * Chooses from a list.
 *
 * @param label - The list.
 * @param value - The choice.
 */
function choose(label: string, value: string): void {
  fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
}

beforeEach(() => {
  asked = [];
  replies = {
    'sessions:start': async () => 'the secret',
    'feedback:write': async () =>
      parseFeedback(HONEST.reply, { answer: HONEST.transcript, notes: '' }),
  };
  vi.mocked(useAction).mockImplementation(answer);
  vi.mocked(useMutation).mockImplementation(answer);
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  vi.restoreAllMocks();
});

describe('the bench page of the review', () => {
  it.each(RECORDED.filter(({ shown }) => shown !== null))(
    'shows of the recorded reply $name what may be shown, with nothing asked of a backend',
    async ({ name, shown, planted }) => {
      render(<FeedbackBench fixtures={FIXTURES} problem="There is no address." />);
      choose('A recorded reply', name);
      await press('Show the review');

      const review = screen
        .getAllByRole('region')
        .map(({ textContent }) => textContent)
        .join('\n');
      for (const text of shown?.betterAnswer ?? []) {
        expect(review).toContain(text);
      }
      expect(planted.filter((text) => review.includes(text))).toEqual([]);
      expect(asked).toEqual([]);
    },
  );

  it('says that a recorded reply cannot be read', async () => {
    render(<FeedbackBench fixtures={FIXTURES} problem="There is no address." />);
    choose('A recorded reply', 'refused-01-no-json');
    await press('Show the review');

    expect(screen.getByRole('alert').textContent).toBe(
      'The reply does not hold comments and a better answer.',
    );
  });

  it('says that the better answer of a recorded reply was cut', async () => {
    const betterAnswer = Array.from({ length: 30 }, (_, index) => ({
      text: `I went on ${'and on '.repeat(index + 5)}.`,
      source: 'answer',
    }));
    const long = { ...HONEST, reply: JSON.stringify({ comments: [], betterAnswer }) };
    render(
      <FeedbackBench
        fixtures={{ answers: ANSWERS, recordings: [long] }}
        problem="There is no address."
      />,
    );
    await press('Show the review');

    expect(screen.getByText(CUT_NOTE)).toBeDefined();
  });

  it('asks for consent before it starts a session', async () => {
    render(<FeedbackBench fixtures={FIXTURES} problem={null} />);
    await press('Send it to the model');

    expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
    expect(asked).toEqual([]);
    await press('See the sample instead');
    await press('Send it to the model');
    expect(asked).toEqual([]);
  });

  it.each(['Agree and continue', 'See the sample instead'])(
    'keeps the labelled answer that was chosen when the consent screen is left by "%s"',
    async (way) => {
      render(<FeedbackBench fixtures={FIXTURES} problem={null} />);
      choose('A labelled answer', '07-ends-without-a-result');
      await press('Send it to the model');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
      await press(way);

      expect(screen.getByRole('combobox', { name: 'A labelled answer' })).toHaveProperty(
        'value',
        '07-ends-without-a-result',
      );
    },
  );

  it('sends a labelled answer in a session of its own, shows the review and how long it took', async () => {
    render(<FeedbackBench fixtures={FIXTURES} problem={null} />);
    await press('Send it to the model');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    await press('Agree and continue');
    choose('A labelled answer', '07-ends-without-a-result');
    await press('Send it to the model');
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

    const secret = 'the secret';
    const step = (name: string) => ({ secret, to: { stage: 'live', question: 0, step: name } });
    const { transcript } =
      ANSWERS.find(({ name }) => name === '07-ends-without-a-result') ?? expect.fail('no answer');
    expect(asked).toEqual([
      ['sessions:start', { microphone: true }],
      ['questions:writePlaceholders', { secret }],
      ['sessions:move', step('asking')],
      ['sessions:move', step('answering')],
      ['answers:save', { secret, question: 0, transcript, nudges: [] }],
      ['sessions:move', step('reviewing')],
      ['feedback:write', { secret, question: 0 }],
      ['retention:end', { secret }],
    ]);
    expect(screen.getByText('[how did it end for the builder?]')).toBeDefined();
    expect(screen.getByRole('status').textContent).toMatch(
      /^On the screen after \d+ ms, within five seconds\. Written by the model\.$/,
    );
  });

  it('says what the backend says when there is no review, and deletes the session', async () => {
    replies['feedback:write'] = async () => {
      throw new ConvexError(
        'momus cannot use one of its services, because it has no price for it.',
      );
    };
    render(<FeedbackBench fixtures={FIXTURES} problem={null} />);
    await press('Send it to the model');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    await press('Agree and continue');
    await press('Send it to the model');

    expect(screen.getByRole('alert').textContent).toBe(
      'momus cannot use one of its services, because it has no price for it.',
    );
    expect(asked.at(-1)).toEqual(['retention:end', { secret: 'the secret' }]);
    expect(screen.getByRole('button', { name: 'Send it to the model' })).toHaveProperty(
      'disabled',
      false,
    );
  });
});

it('is drawn with a backend, or says which setting is missing and still shows recorded replies', async () => {
  const container = document.createElement('div');
  await act(async () => drawBench(container, {}, FIXTURES));
  expect(container.textContent).toContain('No answer can be sent to the model. VITE_CONVEX_URL');
  expect(container.querySelectorAll('select')).toHaveLength(1);

  const other = document.createElement('div');
  await act(async () =>
    drawBench(other, { VITE_CONVEX_URL: 'https://example.convex.cloud' }, FIXTURES),
  );
  expect(other.querySelectorAll('select')).toHaveLength(2);
});

it('is drawn in the page that hands it its fixtures, and nowhere without a place for it', async () => {
  await act(async () => startBench(FIXTURES));
  expect(document.querySelector('h1')).toBeNull();

  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => startBench(FIXTURES));
  expect(document.querySelector('h1')?.textContent).toBe('Feedback');
  document.body.innerHTML = '';
});
