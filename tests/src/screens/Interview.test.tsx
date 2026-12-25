import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type FunctionReference, getFunctionName } from 'convex/server';
import { convexTest, type TestConvex } from 'convex-test';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import schema from '../../../convex/schema';
import type { AskedPart } from '../../../shared/interview/types';
import type { Price, Service } from '../../../shared/spend/prices';
import { App } from '../../../src/App';
import { WithErrorScreen } from '../../../src/errors/ErrorScreen';
import { reportFailure } from '../../../src/errors/sentry';
import { sayPlainly } from '../../../src/screens/Interview';
import { withdrawConsent } from '../../../src/session/consent';
import { forgetTab } from '../../../src/session/tabRecord';
import { modules } from '../../convex/modules';
import { recorded } from '../../fixtures/feedback/load';
import { hedraBody } from '../../fixtures/jobPosts/load';
import { FakeAudio, type FakeSpeaker, plugInSound } from '../../fixtures/speech/fakeSound';
import {
  FakeNode,
  FakeTrack,
  getUserMedia,
  plugIn,
} from '../../fixtures/transcripts/fakeMicrophone';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';

/**
 * These tests run the whole page against the real functions of `convex/` in memory. Made up are what is
 * outside of both: the microphone, the camera, the loudspeaker, the transcriber and Hedra.
 */
const fake = vi.hoisted(() => ({
  backend: undefined as unknown,
  /** The names of what was asked of the backend, in order. */
  asked: [] as string[],
  /** What a function does in place of running, by its name. */
  instead: {} as Record<string, () => unknown>,
  running: 0,
  /** The name of a function that takes long, which `pass` does not wait for. */
  slow: '',
  followers: new Set<() => Promise<void>>(),
}));

vi.mock('convex/react', () => {
  const run = async (kind: 'query' | 'mutation' | 'action', of: never, args: never) => {
    const name = getFunctionName(of);
    const weight = name === fake.slow ? 0 : 1;
    fake.running += weight;
    try {
      if (kind !== 'query') {
        fake.asked.push(name);
      }
      return await (fake.instead[name]
        ? fake.instead[name]()
        : (backend()[kind] as (of: never, args: never) => Promise<unknown>)(of, args));
    } finally {
      fake.running -= weight;
    }
  };
  const call = (kind: 'mutation' | 'action', of: never) => async (args: never) => {
    try {
      return await run(kind, of, args);
    } finally {
      await Promise.all([...fake.followers].map((ask) => ask()));
    }
  };
  return {
    useAction: (of: never) => call('action', of),
    useMutation: (of: never) => call('mutation', of),
    useQuery: (query: FunctionReference<'query'>, args: Record<string, unknown> | 'skip') => {
      const [state, setState] = useState<{ key: string; reply?: unknown; error?: unknown }>();
      const key = JSON.stringify(args);
      const latest = useRef(query);
      useEffect(() => {
        if (key === '"skip"') {
          return;
        }
        const ask = () =>
          run('query', latest.current as never, JSON.parse(key) as never).then(
            (reply) => setState({ key, reply }),
            (error: unknown) => setState({ key, error }),
          );
        fake.followers.add(ask);
        void ask();
        return () => void fake.followers.delete(ask);
        // A reference to a function is a new object each time it is read, so it is no sign of a change.
      }, [key]);
      if (state?.key !== key) {
        return undefined;
      }
      // The real hook throws what a query fails with while the screen is drawn.
      if (state.error) {
        throw state.error;
      }
      return state.reply;
    },
  };
});

vi.mock('../../../src/errors/sentry', () => ({ reportFailure: vi.fn() }));
vi.mock('../../../src/camera/faceLandmarker', () => ({
  loadFaceReader: async () => ({ read: () => null, close: () => {} }),
}));

/** Made-up prices, so that these tests hold whatever the real ones become. */
vi.mock('../../../shared/spend/prices', async (importOriginal) => {
  const text: Price = {
    rates: { inputToken: { micros: 1, per: 1 }, outputToken: { micros: 1, per: 1 } },
    model: 'a-model',
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  return { ...original, PRICES: { ...original.PRICES, hedra_judge: text, hedra_feedback: text } };
});

const REVIEW = recorded('03-no-result');
const [FIRST, SECOND] = [REVIEW.question, 'What would you do first in this job?'];
const NOTHING_HEARD = 'momus heard no words. You can answer again, or type your answer.';
/** Time that passes outside of the made-up clock, for what the backend does in threads of its own. */
const waitForReal = globalThis.setTimeout;

const send = vi.fn<typeof fetch>();
let speaker: FakeSpeaker;
/** Every track the page was given, and whether it was a camera's. */
let tracks: { readonly isVideo: boolean; readonly track: FakeTrack }[];
let page: ReturnType<typeof render>;

/** Gives the backend of the running test. */
function backend(): TestConvex<typeof schema> {
  return fake.backend as TestConvex<typeof schema>;
}

/**
 * Lets time pass, and everything that follows from it.
 *
 * @param ms - How long, on the made-up clock.
 */
async function pass(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  // The page is drawn at the end of each `act`, and only then asks for what it needs next.
  for (let quiet = 0, rounds = 0; quiet < 3; quiet = fake.running > 0 ? 0 : quiet + 1) {
    expect(rounds++, `still waiting for ${fake.asked.at(-1)}`).toBeLessThan(2000);
    await act(async () => {
      await new Promise((resolve) => waitForReal(resolve, 1));
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

/**
 * Presses a button.
 *
 * @param name - The words on it.
 */
async function press(name: string): Promise<void> {
  const button = screen.getByRole('button', { name });
  expect(button).toHaveProperty('disabled', false);
  act(() => void fireEvent.click(button));
  await pass();
}

/** Lists the words on the buttons. */
function listButtons(): (string | null)[] {
  return screen.getAllByRole('button').map(({ textContent }) => textContent);
}

/** Reads all the words on the page. */
function readPage(): string {
  return document.body.textContent ?? '';
}

/**
 * Counts the tracks that are open.
 *
 * @param isVideo - Whether to count those of the camera, and not those of the microphone.
 */
function countOpen(isVideo: boolean): number {
  return tracks.filter((each) => each.isVideo === isVideo && !each.track.stop.mock.calls.length)
    .length;
}

/** Counts what is heard, or about to be heard. */
function countVoices(): number {
  return FakeAudio.made.filter(({ isPlaying }) => isPlaying).length + (speaker.now ? 1 : 0);
}

/** Goes from the landing screen to the set-up. */
async function agree({ camera = false } = {}): Promise<void> {
  act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' })));
  if (camera) {
    act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Camera' })));
  }
  await press('Agree and continue');
}

/**
 * Starts an interview of two questions, the first with a voice file, and goes to its first question.
 *
 * @param given - Whether the camera is agreed to, and what the first question asks for.
 */
async function startInterview({
  camera = false,
  asks = REVIEW.asks,
}: {
  camera?: boolean;
  asks?: readonly AskedPart[];
} = {}): Promise<void> {
  page = render(
    <WithErrorScreen>
      <App problem={null} />
    </WithErrorScreen>,
  );
  await press('Start an interview');
  await agree({ camera });
  await writeQuestions(asks);
  await press('Start the interview');
}

/**
 * Writes two questions, which `prepare.writeQuestions` does with a model, and a voice for the first.
 *
 * @param asks - What the first question asks for.
 */
async function writeQuestions(asks: readonly AskedPart[]): Promise<void> {
  const session = await backend().run(async (ctx) => (await ctx.db.query('sessions').first())?._id);
  await backend().mutation(internal.questions.write, {
    session: session ?? expect.fail('there is no session'),
    questions: [
      { text: FIRST, asks: [...asks], because: '' },
      { text: SECOND, asks: [], because: '' },
    ],
  });
  await backend().run(async (ctx) => {
    const [first, second] = await ctx.db.query('questions').collect();
    const file = await ctx.storage.store(new Blob(['a voice'], { type: 'audio/mpeg' }));
    if (first && second) {
      await ctx.db.patch(first._id, { voice: { state: 'ready', file } });
      await ctx.db.patch(second._id, { voice: { state: 'failed' } });
    }
  });
  await act(async () => void (await Promise.all([...fake.followers].map((ask) => ask()))));
  await pass();
}

/** Loads the page again: what was in memory is gone, and the storage of the tab stays. */
async function reload(): Promise<void> {
  page.unmount();
  await pass(1000);
  withdrawConsent();
  forgetTab();
  tracks = [];
  getUserMedia.mockClear();
  fake.asked.length = 0;
  page = render(
    <WithErrorScreen>
      <App problem={null} />
    </WithErrorScreen>,
  );
  await pass();
}

/** Presses the button that starts the answer, and lets the transcriber accept the connection. */
async function startAnswer(name = 'Start my answer'): Promise<void> {
  await press(name);
  act(() => FakeSocket.made.at(-1)?.accept());
  await pass();
}

/**
 * Lets the microphone hear something for a while.
 *
 * @param ms - How long.
 * @param level - How loud it is.
 */
async function hear(ms: number, level: number): Promise<void> {
  await act(async () => {
    for (let at = 0; at < ms; at += 50) {
      FakeNode.made.at(-1)?.port.onmessage?.({ data: { pcm: new ArrayBuffer(1600), level } });
      await vi.advanceTimersByTimeAsync(50);
    }
  });
  await pass();
}

/**
 * Speaks, evenly, and has the words come as they are said.
 *
 * @param text - What is said.
 * @param ms - How long it takes.
 */
async function say(text: string, ms: number): Promise<void> {
  const said = text.split(' ');
  const each = ms / said.length;
  await hear(ms, 0.2);
  act(() =>
    FakeSocket.made.at(-1)?.tell({
      type: 'Turn',
      turn_order: 0,
      end_of_turn: true,
      turn_is_formatted: true,
      words: said.map((word, index) => ({
        text: word,
        start: Math.round(index * each),
        end: Math.round((index + 1) * each) - 20,
      })),
    }),
  );
  await pass();
}

/** Presses "Done", and lets the transcriber say that every word has come. */
async function finishAnswer(): Promise<void> {
  await press('Done');
  act(() => FakeSocket.made.at(-1)?.tell({ type: 'Termination' }));
  await pass();
}

/** Counts every row and file of the backend, but for the day's total, which always stays. */
async function countKept(): Promise<Record<string, number>> {
  return await backend().run(async (ctx) => ({
    sessions: (await ctx.db.query('sessions').collect()).length,
    questions: (await ctx.db.query('questions').collect()).length,
    answers: (await ctx.db.query('answers').collect()).length,
    holds: (await ctx.db.query('spendHolds').collect()).length,
    files: (await ctx.db.system.query('_storage').collect()).length,
  }));
}

const NOTHING_KEPT = { sessions: 0, questions: 0, answers: 0, holds: 0, files: 0 };

/** Reads which service a request to Hedra is for. */
function readJob(init?: RequestInit): 'review' | 'judge' {
  return String(init?.body).includes('interview_feedback') ? 'review' : 'judge';
}

/** Lets every service work: the transcriber gives tokens, the judge finds nothing said, the review is written. */
function letServicesWork(): void {
  send.mockImplementation(async (url, init) => {
    if (String(url).startsWith('https://token.assemblyai.com/')) {
      return new Response('{"token":"a token"}');
    }
    if (String(url).startsWith('https://api.hedra.com/')) {
      const said = '{"ownPart":null,"specifics":null,"result":null}';
      return new Response(hedraBody(readJob(init) === 'review' ? REVIEW.reply : said));
    }
    throw new Error('Nothing else should be asked.');
  });
}

/**
 * Takes hold of the file that the next press saves.
 *
 * @returns A function that reads its text.
 */
function catchFile(): () => Promise<string> {
  const made: Blob[] = [];
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      made.push(blob);
      return 'blob:made-here';
    },
    revokeObjectURL: () => {},
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return async () => {
    const reader = new FileReader();
    reader.readAsText(made.at(-1) ?? expect.fail('no file was made'));
    await pass(100);
    return String(reader.result);
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 26, 12) });
  sessionStorage.clear();
  fake.followers.clear();
  fake.asked.length = 0;
  fake.instead = {};
  fake.running = 0;
  fake.slow = '';
  fake.backend = convexTest(schema, modules);
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1000');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_TEXT_MODEL', 'a-model');
  vi.stubEnv('ASSEMBLYAI_API_KEY', 'YOUR_KEY_HERE');
  send.mockReset();
  letServicesWork();
  vi.stubGlobal('fetch', send);
  FakeSocket.forget();
  vi.stubGlobal('WebSocket', FakeSocket);
  plugIn();
  tracks = [];
  getUserMedia.mockImplementation(async ({ video }) => {
    const track = new FakeTrack();
    tracks.push({ isVideo: Boolean(video), track });
    return { getTracks: () => [track] };
  });
  speaker = plugInSound();
  vi.mocked(reportFailure).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  await pass(1000);
  withdrawConsent();
  forgetTab();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a whole interview', () => {
  it('asks, hears, nudges, reviews, goes on to the next question, and leaves no row and no file', async () => {
    await startInterview();

    // The voice asks.
    expect(screen.getByText(FIRST)).toBeDefined();
    expect(screen.getByText('Question 1 of 2')).toBeDefined();
    act(() => FakeAudio.made[0]?.sound());
    expect(countVoices()).toBe(1);

    // The person answers, the words arrive and a nudge shows.
    await startAnswer();
    expect(countVoices()).toBe(0);
    await say(REVIEW.transcript, 45_000);
    expect(within(screen.getByLabelText('What momus has heard')).getByText(REVIEW.transcript));
    expect(screen.queryByText('Say what you did yourself.')).toBeNull();
    await hear(1_500, 0);
    expect(screen.getByText('Say what you did yourself.')).toBeDefined();

    // The review follows.
    await finishAnswer();
    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
    await pass();
    expect(
      screen.getByText('You stopped before saying how it ended for the builder.'),
    ).toBeDefined();
    expect(screen.getByRole('heading', { name: 'A better answer' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeDefined();
    const [kept] = await backend().run((ctx) => ctx.db.query('answers').collect());
    expect(kept?.nudges).toEqual([{ kind: 'missing_own_part', shownAtMs: expect.any(Number) }]);

    // The next question comes, and the browser says it, because it has no file.
    await press('Next question');
    expect(screen.getByText(SECOND)).toBeDefined();
    expect(screen.getByText('Question 2 of 2')).toBeDefined();
    expect(speaker.now?.text).toBe(SECOND);
    await startAnswer();
    expect(countVoices()).toBe(0);
    await say('I would listen first.', 2_000);
    await finishAnswer();
    expect(listButtons()).toEqual(['Finish']);
    expect(await countKept()).toMatchObject({ sessions: 1, questions: 2, answers: 2, files: 1 });

    await press('Finish');

    expect(screen.getByRole('heading', { level: 1, name: 'Finished' })).toBeDefined();
    expect(screen.getByText("The interview is deleted from momus's server.")).toBeDefined();
    await pass(5_000);
    expect(await countKept()).toEqual(NOTHING_KEPT);
    expect(countOpen(false)).toBe(0);
    expect(FakeSocket.open).toEqual([]);
  });

  it('gives a summary of both answers that is made and saved without a request', async () => {
    await startInterview();
    for (const words of [REVIEW.transcript, 'I would listen first.']) {
      await startAnswer();
      await say(words, 20_000);
      await finishAnswer();
      await press(words === REVIEW.transcript ? 'Next question' : 'Finish');
    }
    await pass(5_000);
    const readFile = catchFile();
    const doors = [vi.fn(), vi.fn()];
    vi.stubGlobal('XMLHttpRequest', doors[0]);
    Object.assign(navigator, { sendBeacon: doors[1] });
    const sockets = FakeSocket.made.length;
    send.mockClear();
    fake.asked.length = 0;

    await press('Save the summary');
    await pass(60_000);

    const text = await readFile();
    expect(text).toMatch(/^momus interview summary, 26 December 2026\n/);
    expect(text).toContain(`Question 1: ${FIRST}\n\nYour answer\n${REVIEW.transcript}`);
    expect(text).toContain('You stopped before saying how it ended for the builder.');
    expect(text).toContain(`Question 2: ${SECOND}\n\nYour answer\nI would listen first.`);
    expect(send).not.toHaveBeenCalled();
    expect(fake.asked).toEqual([]);
    expect(FakeSocket.made).toHaveLength(sockets);
    for (const door of doors) {
      expect(door).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['is in the summary when it comes after the next question has begun', true],
    ['is lost when the interview is finished before it comes, and nothing is left behind', false],
  ])('has a review that takes long, which %s', async (_what, goesOn) => {
    let write: () => void = () => {};
    const written = new Promise<void>((resolve) => {
      write = resolve;
    });
    send.mockImplementation(async (url, init) => {
      if (String(url).startsWith('https://token.assemblyai.com/')) {
        return new Response('{"token":"a token"}');
      }
      await written;
      return new Response(hedraBody(readJob(init) === 'review' ? REVIEW.reply : '{}'));
    });
    await startInterview();
    await startAnswer();
    await say(REVIEW.transcript, 20_000);
    fake.slow = 'feedback:write';
    await finishAnswer();
    expect(readPage()).toContain('momus is writing the review.');

    await press(goesOn ? 'Next question' : 'Finish');
    write();
    await pass(100);
    if (goesOn) {
      await press('Stop the interview');
    }
    await pass(5_000);

    const readFile = catchFile();
    await press('Save the summary');
    expect(await readFile()).toContain(
      goesOn
        ? 'You stopped before saying how it ended for the builder.'
        : 'There is no review of this answer.',
    );
    expect(await countKept()).toEqual(NOTHING_KEPT);
  });

  it('keeps the switch for nudges where the person put it, from one question to the next', async () => {
    await startInterview();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show nudges while I answer' }));
    await startAnswer();
    await say(REVIEW.transcript, 45_000);
    await hear(1_500, 0);
    expect(screen.queryByText('Say what you did yourself.')).toBeNull();
    expect(fake.asked).not.toContain('nudges:judge');
    await finishAnswer();
    await press('Next question');

    expect(screen.getByRole('checkbox', { name: 'Show nudges while I answer' })).toHaveProperty(
      'checked',
      false,
    );
  });
});

describe('the end of an answer', () => {
  it('comes with "Done" at once, and then the person can answer again, type or go on', async () => {
    await startInterview();
    await startAnswer();
    await finishAnswer();

    expect(screen.getByText(NOTHING_HEARD)).toBeDefined();
    expect(countOpen(false)).toBe(0);
    expect(listButtons()).toEqual([
      'Go on without an answer',
      'Answer again',
      'Stop the interview',
    ]);
    await startAnswer('Answer again');
    await say('I would listen first.', 2_000);
    await finishAnswer();

    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
    expect(readPage()).toContain('I would listen first.');
  });

  it('leaves an answer that is given again without nudges and without a connection in reserve', async () => {
    await startInterview();
    await startAnswer();
    await hear(1_000, 0);
    await finishAnswer();
    await startAnswer('Answer again');
    await say(REVIEW.transcript, 45_000);
    await hear(1_500, 0);
    expect(screen.queryByText('Say what you did yourself.')).toBeNull();

    act(() => FakeSocket.made.at(-1)?.drop());
    await pass();

    expect(FakeSocket.made).toHaveLength(2);
    expect(readPage()).toContain('Your words so far are kept, and you can type the rest.');
  });

  it('keeps the focus on the page when the button that was pressed goes away', async () => {
    await startInterview();
    for (const work of [() => startAnswer(), finishAnswer, () => startAnswer('Answer again')]) {
      screen.getAllByRole('button')[0]?.focus();
      await work();
      expect(document.activeElement?.textContent).toBe('Interview');
    }
  });

  it('goes on without an answer, and then no review is asked for', async () => {
    await startInterview();
    await startAnswer();
    await finishAnswer();
    await press('Go on without an answer');

    expect(
      screen.getByText(
        'There are no words of this answer, so there is nothing to review. You can go on with the interview.',
      ),
    ).toBeDefined();
    expect(fake.asked).not.toContain('feedback:write');
    expect(send.mock.calls.filter(([, init]) => readJob(init) === 'review')).toEqual([]);
  });

  it('never comes with silence: it takes three minutes, and then the page says so', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    await hear(176_000, 0);
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
    expect(countOpen(false)).toBe(1);
    expect(screen.getByText('0:02 left')).toBeDefined();

    await hear(3_000, 0);
    act(() => FakeSocket.made.at(-1)?.tell({ type: 'Termination' }));
    await pass();

    expect(countOpen(false)).toBe(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
    expect(
      screen.getByText('Your three minutes were up, so momus ended this answer there.'),
    ).toBeDefined();
  });

  it('says that the time is up to a person who said nothing for three minutes', async () => {
    await startInterview();
    await startAnswer();
    await hear(181_000, 0);
    act(() => FakeSocket.made.at(-1)?.tell({ type: 'Termination' }));
    await pass();

    expect(screen.getByText(`Your three minutes are up. ${NOTHING_HEARD}`)).toBeDefined();
  });

  it('says nothing of the time to a person who pressed "Done"', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    await finishAnswer();

    expect(readPage()).not.toContain('three minutes');
  });
});

describe('the voice and the microphone', () => {
  it('never overlap: the voice is silent before the microphone is asked for', async () => {
    await startInterview();
    act(() => FakeAudio.made[0]?.sound());
    const voices: number[] = [];
    const give = getUserMedia.getMockImplementation() ?? expect.fail('there is no microphone');
    getUserMedia.mockImplementation(async (wanted) => {
      voices.push(countVoices());
      return await give(wanted);
    });

    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Start my answer' })));
    // The backend has not replied yet.
    expect(countVoices()).toBe(0);
    expect(voices).toEqual([]);
    await pass();
    act(() => FakeSocket.made.at(-1)?.accept());
    await say('I led it.', 2_000);

    expect(voices).toEqual([0]);
    expect(countVoices()).toBe(0);
    expect(FakeAudio.made).toHaveLength(1);
    expect(speaker.given).toEqual([]);
    expect(listButtons()).not.toContain('Hear it again');
  });

  it.each(['Stop the interview', 'Hear it again'])(
    'are both silent after the interview is stopped, also once "%s" could be pressed',
    async (last) => {
      await startInterview();
      if (last === 'Hear it again') {
        act(() => FakeAudio.made[0]?.sound());
        act(() => FakeAudio.made[0]?.finish());
        await press(last);
      }
      act(() => FakeAudio.made.at(-1)?.sound());
      expect(countVoices()).toBe(1);

      await press('Stop the interview');

      expect(countVoices()).toBe(0);
      expect(screen.getByRole('heading', { level: 1, name: 'Finished' })).toBeDefined();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(await countKept()).toEqual(NOTHING_KEPT);
    },
  );

  it('are not opened by a press whose screen is gone when the backend replies', async () => {
    await startInterview();
    fake.instead['sessions:move'] = () => new Promise((resolve) => setTimeout(resolve, 1_000));
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Start my answer' })));
    page.unmount();
    await pass(2_000);

    expect(getUserMedia).not.toHaveBeenCalled();
    expect(countVoices()).toBe(0);
  });

  it('are both let go when the session is gone in the middle of a question', async () => {
    await startInterview();
    act(() => FakeAudio.made[0]?.sound());
    await vi.advanceTimersByTimeAsync(0);
    await backend().mutation(api.retention.end, {
      secret: sessionStorage.getItem('momus.secret') ?? '',
    });
    await act(async () => void (await Promise.all([...fake.followers].map((ask) => ask()))));
    await pass();

    expect(readPage()).toContain('This interview has ended or its two hours are up.');
    expect(countVoices()).toBe(0);
  });
});

describe('stopping in the middle of an answer', () => {
  it('closes everything, keeps the answers before it for the summary and deletes the session', async () => {
    await startInterview({ camera: true });
    await press('Go on to the question');
    await startAnswer();
    await say('I led it.', 2_000);
    await finishAnswer();
    await press('Next question');
    await startAnswer();
    await say('I would listen first.', 2_000);

    await press('Stop the interview');
    await pass(15_000);

    expect(screen.getByRole('heading', { level: 1, name: 'Finished' })).toBeDefined();
    expect(countOpen(false) + countOpen(true)).toBe(0);
    expect(FakeSocket.open).toEqual([]);
    expect(await countKept()).toEqual(NOTHING_KEPT);
    const readFile = catchFile();
    await press('Save the summary');
    const text = await readFile();
    expect(text).toContain('I led it.');
    expect(text).not.toContain('Question 2');
  });

  it('sends nothing of that answer, also when its last words come before the backend replies', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    let refuse: (why: Error) => void = () => {};
    fake.instead['sessions:move'] = () =>
      new Promise((_, reject) => {
        refuse = reject;
      });
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Stop the interview' })));
    act(() => FakeSocket.made.at(-1)?.tell({ type: 'Termination' }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));

    expect(countOpen(false)).toBe(0);
    expect(fake.asked).not.toContain('answers:save');
    refuse(new Error('Server Error'));
    await pass();
  });

  it('leaves the interview where it was when the backend refuses, with a way on', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    fake.instead['sessions:move'] = () => Promise.reject(new Error('Server Error'));

    await press('Stop the interview');
    act(() => FakeSocket.made.at(-1)?.tell({ type: 'Termination' }));
    await pass();
    expect(readPage()).toContain('Something went wrong. Try again.');
    expect(countOpen(false)).toBe(0);
    fake.instead = {};
    await press('Go on to the review');

    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
  });
});

describe('a reload in the middle', () => {
  const TOLD =
    'This page was loaded again, so momus asks you again before it opens the microphone or the camera.';

  /** Checks that nothing was opened, started or sent since the reload. */
  function expectNothingOpened(): void {
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fake.asked).toEqual([]);
    expect(countVoices()).toBe(0);
  }

  it.each([
    ['is asked', async () => {}],
    ['is being answered', () => startAnswer()],
    [
      'is reviewed',
      async () => {
        await startAnswer();
        await say('I led it.', 2_000);
        await finishAnswer();
      },
    ],
  ])(
    'opens nothing while the first question %s, until the person has said yes again',
    async (_when, go) => {
      await startInterview({ camera: true });
      await press('Go on to the question');
      await go();
      const where = screen.getByRole('heading', { level: 1 }).textContent;
      FakeAudio.made = [];
      send.mockClear();

      await reload();

      expect(readPage()).toContain(TOLD);
      expect(readPage().includes('What you had said to this question is lost.')).toBe(
        _when === 'is being answered',
      );
      expect(send).not.toHaveBeenCalled();
      expectNothingOpened();
      await press('Go on');
      expect(screen.getByRole('heading', { name: 'Before you start' })).toBeDefined();
      expect(document.activeElement?.textContent).toBe('Before you start');
      expectNothingOpened();
      await agree();

      expect(screen.getByRole('heading', { level: 1, name: where ?? '' })).toBeDefined();
      expect(screen.getByText('Question 1 of 2')).toBeDefined();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(fake.asked).not.toContain('sessions:start');
    },
  );

  it('opens nothing for a person who refuses, who sees the sample and can come back', async () => {
    await startInterview();
    await reload();
    await press('Go on');
    await press('See the sample instead');

    expect(screen.getByRole('heading', { level: 1, name: 'Sample' })).toBeDefined();
    expectNothingOpened();
    await press('Back to the start');
    expect(readPage()).toContain(TOLD);
    expectNothingOpened();

    await press('Stop the interview');
    expect(screen.getByRole('heading', { level: 1, name: 'Finished' })).toBeDefined();
    expect(screen.getByText('This tab holds no answers, so there is no summary to save.'));
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(await countKept()).toEqual(NOTHING_KEPT);
  });

  it('gives the answers before it back to the summary, without what only the tab knew', async () => {
    await startInterview();
    await startAnswer();
    await say(REVIEW.transcript, 20_000);
    await finishAnswer();
    await press('Next question');
    await reload();
    await press('Go on');
    await agree();
    await startAnswer();
    await say('I would listen first.', 2_000);
    await finishAnswer();
    await press('Finish');
    const readFile = catchFile();
    await press('Save the summary');

    const text = await readFile();
    expect(text).toContain(`Question 1: ${FIRST}\n\nYour answer\n${REVIEW.transcript}`);
    expect(text).toContain('You stopped before saying how it ended for the builder.');
    expect(text).toContain('The timings of this answer were lost when the page was loaded again.');
    expect(text).toContain('Question 2');
  });

  it('shows the review that was written before it, and asks for no other', async () => {
    await startInterview();
    await startAnswer();
    await say(REVIEW.transcript, 20_000);
    await finishAnswer();
    await reload();
    await press('Go on');
    await agree();

    expect(
      screen.getByText('You stopped before saying how it ended for the builder.'),
    ).toBeDefined();
    expect(send.mock.calls.filter(([, init]) => readJob(init) === 'review')).toHaveLength(1);
  });

  it('takes the name out of the words again once it is given again', async () => {
    await startInterview();
    await reload();
    fireEvent.change(screen.getByLabelText('Your name, if you gave it before'), {
      target: { value: 'Wren Ode' },
    });
    await press('Go on');
    await agree();
    await startAnswer();
    await say('They call me wren and I led it.', 3_000);
    await finishAnswer();

    const [kept] = await backend().run((ctx) => ctx.db.query('answers').collect());
    expect(kept?.transcript).toBe('They call me [name] and I led it.');
  });
});

describe('the camera', () => {
  it('is checked before the first question, which is not said until the check is over', async () => {
    await startInterview({ camera: true });
    expect(countOpen(true)).toBe(1);
    expect(screen.getByRole('button', { name: 'Start the three seconds' })).toBeDefined();
    expect(screen.queryByText(FIRST)).toBeNull();
    expect(countVoices() + FakeAudio.made.length).toBe(0);

    await press('Go on to the question');

    expect(screen.getByText(FIRST)).toBeDefined();
    expect(document.activeElement?.textContent).toBe('Interview');
    expect(FakeAudio.made).toHaveLength(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('is off in the review and on again for the next question, without another check', async () => {
    await startInterview({ camera: true });
    await press('Go on to the question');
    await startAnswer();
    expect(countOpen(true)).toBe(1);
    await say('I led it.', 2_000);
    await finishAnswer();
    expect(countOpen(true)).toBe(0);
    await pass(100);
    expect(screen.getByRole('heading', { name: 'Body language' })).toBeDefined();

    await press('Next question');

    expect(countOpen(true)).toBe(1);
    expect(screen.getByText(SECOND)).toBeDefined();
  });

  it('is off and out of sight while the person types an answer', async () => {
    await startInterview({ camera: true });
    await press('Go on to the question');
    expect(screen.getByRole('region', { name: 'Camera' })).toBeDefined();
    await startAnswer();
    await finishAnswer();

    expect(screen.getByLabelText('Your answer')).toBeDefined();
    expect(countOpen(true)).toBe(0);
    expect(screen.queryByRole('region', { name: 'Camera' })).toBeNull();
  });

  it('is never asked for without a yes to it', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    await finishAnswer();

    expect(tracks.map(({ isVideo }) => isVideo)).toEqual([false]);
    expect(screen.queryByRole('heading', { name: 'Body language' })).toBeNull();
  });
});

describe('when something fails in the middle', () => {
  it('the question can be read when neither a file nor the browser can say it', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    vi.spyOn(FakeAudio, 'begin').mockRejectedValue(new Error('No sound.'));
    await startInterview();

    expect(
      screen.getByText('The question cannot be read aloud here. Please read it above.'),
    ).toBeDefined();
    expect(screen.getByText(FIRST)).toBeDefined();
    await startAnswer();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
  });

  it('the person can type when the microphone is refused', async () => {
    getUserMedia.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    await startInterview();
    await press('Start my answer');
    expect(readPage()).toContain('momus could not open the microphone.');
    expect(readPage()).not.toContain('Permission denied');

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'I led it.' } });
    await press('Go on to the review');

    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
    const [kept] = await backend().run((ctx) => ctx.db.query('answers').collect());
    expect(kept?.transcript).toBe('I led it.');
  });

  it('no name of a setting is shown when the transcriber has no key', async () => {
    vi.stubEnv('ASSEMBLYAI_API_KEY', '');
    await startInterview();
    await press('Start my answer');

    expect(
      screen.getByText(
        'momus cannot turn speech into text at the moment. You can type your answer.',
      ),
    ).toBeDefined();
    expect(readPage()).not.toContain('ASSEMBLYAI');
  });

  it('the words so far are kept when the transcriber stops, and the rest can be typed', async () => {
    await startInterview();
    await startAnswer();
    await say('I led the move', 2_000);
    act(() => FakeSocket.made.at(-1)?.drop());
    await pass();
    expect(
      screen.getByText('The connection dropped. Connecting again, and you can go on speaking.'),
    );
    act(() => FakeSocket.made.at(-1)?.drop());
    await pass();

    expect(readPage()).toContain(
      'momus lost the connection to the transcriber. Your words so far are kept, and you can type the rest.',
    );
    expect(screen.getByLabelText('What momus has heard').textContent).toBe('I led the move');
    expect(listButtons()).not.toContain('Answer again');
    fireEvent.change(screen.getByLabelText('The rest of your answer'), {
      target: { value: 'and it worked.' },
    });
    await press('Go on to the review');

    const [kept] = await backend().run((ctx) => ctx.db.query('answers').collect());
    expect(kept?.transcript).toBe('I led the move and it worked.');
    expect(vi.mocked(reportFailure).mock.calls).toEqual([['transcription_lost']]);
  });

  it('an answer without room for its nudges gets none, and the interview goes on', async () => {
    fake.instead['nudges:open'] = () => Promise.reject(new Error('No room.'));
    await startInterview();
    await startAnswer();
    await say(REVIEW.transcript, 45_000);
    await hear(1_500, 0);

    expect(screen.queryByText('Say what you did yourself.')).toBeNull();
    expect(readPage()).not.toContain('No room.');
    await finishAnswer();
    expect(screen.getByText('You stopped before saying how it ended for the builder.'));
  });

  it('the person is told when the review cannot be written, and no word of theirs is reported', async () => {
    vi.stubEnv('SENTRY_DSN', 'https://0123abc@o1.ingest.example.com/42');
    send.mockImplementation(async (url, init) =>
      String(url).startsWith('https://token.assemblyai.com/')
        ? new Response('{"token":"a token"}')
        : String(url).startsWith('https://o1.ingest.example.com/')
          ? new Response('{}')
          : new Response(`I led the zeppelin. ${String(init?.body)}`, { status: 500 }),
    );
    await startInterview();
    await startAnswer();
    await say('I led the zeppelin.', 2_000);
    await finishAnswer();

    expect(
      screen.getByText(
        'momus could not write a review of this answer, and it has one try for each. You can go on with the interview.',
      ),
    ).toBeDefined();
    const reports = send.mock.calls.filter(([url]) => String(url).includes('ingest'));
    expect(reports).toHaveLength(1);
    expect(String(reports[0]?.[1]?.body)).not.toContain('zeppelin');
    await press('Next question');
    expect(screen.getByText(SECOND)).toBeDefined();
  });

  it('an answer that could not be saved can be sent again', async () => {
    await startInterview();
    await startAnswer();
    await say('I led it.', 2_000);
    fake.instead['answers:save'] = () => Promise.reject(new Error('Server Error: I led it.'));
    await finishAnswer();
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Try again.');
    expect(screen.getByText('Your answer is not saved yet.')).toBeDefined();
    fake.instead = {};

    await press('Go on to the review');

    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeDefined();
  });

  it('an answer that could not be started opens no microphone, and can be started again', async () => {
    await startInterview();
    fake.instead['sessions:move'] = () => Promise.reject(new Error('Server Error'));
    await press('Start my answer');
    expect(getUserMedia).not.toHaveBeenCalled();
    fake.instead = {};

    await startAnswer();

    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
  });

  it('a screen that cannot be drawn gives way to the error screen, and everything is let go', async () => {
    await startInterview({ camera: true });
    await press('Go on to the question');
    await startAnswer();
    expect(countOpen(false) + countOpen(true)).toBe(2);
    fake.instead['questions:list'] = () => Promise.reject(new Error('I led it.'));
    await act(async () => void (await Promise.all([...fake.followers].map((ask) => ask()))));
    await pass();

    expect(screen.getByRole('heading', { name: 'This screen stopped working' })).toBeDefined();
    expect(readPage()).not.toContain('I led it.');
    expect(countOpen(false) + countOpen(true)).toBe(0);
    expect(FakeSocket.open).toEqual([]);
  });
});

describe('sayPlainly', () => {
  it.each([
    ['HEDRA_API_KEY is not set, so momus cannot ask the text model.', 'instead'],
    ['hedra_feedback has no price, so it cannot be called.', 'instead'],
    ['momus has reached what it may spend today.', 'momus has reached what it may spend today.'],
  ])('%s', (sentence, said) => {
    expect(sayPlainly(sentence, 'instead')).toBe(said);
  });
});
