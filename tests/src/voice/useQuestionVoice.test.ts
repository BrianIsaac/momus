import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AskedQuestion,
  FILE_MS,
  SPEECH_MS,
  useQuestionVoice,
} from '../../../src/voice/useQuestionVoice';
import { FakeAudio, type FakeSpeaker, plugInSound, voice } from '../../fixtures/speech/fakeSound';

const URL_OF_FILE = 'https://example.convex.cloud/api/storage/a-file';
const QUESTION: AskedQuestion = { order: 0, text: 'What have you built?', voiceUrl: null };
const WITH_FILE: AskedQuestion = { ...QUESTION, voiceUrl: URL_OF_FILE };

let speaker: FakeSpeaker;

interface Shown {
  readonly question: AskedQuestion | null;
  readonly isAsking: boolean;
}

/**
 * Shows a question.
 *
 * @param question - The question.
 * @param isAsking - Whether it is being asked.
 */
async function show(question: AskedQuestion | null, isAsking = true) {
  const view = renderHook((shown: Shown) => useQuestionVoice(shown.question, shown.isAsking), {
    initialProps: { question, isAsking },
  });
  await settle();
  return {
    ...view,
    /** Reads what the voice is doing. */
    state: () => view.result.current.state,
    /** Shows something else in its place. */
    change: async (shown: Partial<Shown>) => {
      view.rerender({ question, isAsking, ...shown });
      await settle();
    },
  };
}

/**
 * Lets something happen, and what follows from it.
 *
 * @param work - What.
 */
async function happen(work: () => void): Promise<void> {
  await act(async () => work());
}

/** Lets promises settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

/**
 * Lets time pass.
 *
 * @param ms - How long.
 */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Counts what is heard or about to be heard now. Never more than one may be. */
function countVoices(): number {
  return FakeAudio.made.filter(({ isPlaying }) => isPlaying).length + (speaker.now ? 1 : 0);
}

const file = (index = 0): FakeAudio => FakeAudio.made[index] ?? expect.fail('no file was opened');
const said = (): string[] => speaker.given.map(({ text }) => text);

beforeEach(() => {
  vi.useFakeTimers();
  speaker = plugInSound();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a question whose file is there', () => {
  it('is said by the file, once, and not by the browser', async () => {
    const { state } = await show(WITH_FILE);
    expect(state()).toEqual({ name: 'beginning' });

    await happen(() => file().sound());
    expect(state()).toEqual({ name: 'speaking', source: 'file' });
    await wait(10 * FILE_MS);
    await happen(() => file().finish());

    expect(state()).toEqual({ name: 'silent' });
    expect(FakeAudio.made.map(({ url }) => url)).toEqual([URL_OF_FILE]);
    expect(said()).toEqual([]);
  });

  it.each([
    ['cannot be opened', () => file().onerror?.()],
    [
      'cannot be opened and is refused as well',
      () => Promise.all([file().onerror?.(), file().onerror?.()]),
    ],
  ])('is said by the browser, once, when the file %s', async (_, fault) => {
    const { state } = await show(WITH_FILE);

    await happen(() => void fault());
    await happen(() => speaker.sound());

    expect(state()).toEqual({ name: 'speaking', source: 'browser' });
    expect(said()).toEqual([QUESTION.text]);
  });

  it('is said by the browser when the browser cannot play such a file', async () => {
    FakeAudio.begin = () => Promise.reject(new DOMException('No.', 'NotSupportedError'));

    await show(WITH_FILE);

    expect(said()).toEqual([QUESTION.text]);
  });

  it('is said by the browser when the file takes too long, and the file stays silent then', async () => {
    const { state } = await show(WITH_FILE);
    await wait(FILE_MS - 1);
    expect(said()).toEqual([]);

    await wait(1);
    await happen(() => speaker.sound());
    const late = file();
    expect(late.onplaying).toBeNull();
    await happen(() => late.onerror?.());

    expect(state()).toEqual({ name: 'speaking', source: 'browser' });
    expect(said()).toEqual([QUESTION.text]);
  });

  it('is not begun again by the browser when the file breaks off halfway', async () => {
    const { state } = await show(WITH_FILE);
    await happen(() => file().sound());

    await happen(() => file().onerror?.());
    await wait(10 * FILE_MS);

    expect(state()).toEqual({ name: 'silent' });
    expect(said()).toEqual([]);
  });

  it('waits for a press when the browser allows no sound yet, and is then heard', async () => {
    FakeAudio.begin = () => Promise.reject(new DOMException('No.', 'NotAllowedError'));
    const { state, result } = await show(WITH_FILE);
    expect(state()).toEqual({ name: 'blocked' });
    expect(said()).toEqual([]);

    FakeAudio.begin = async () => {};
    await happen(() => result.current.play());
    await happen(() => file(1).sound());

    expect(state()).toEqual({ name: 'speaking', source: 'file' });
  });
});

describe('a question whose file is not there', () => {
  it('is said by the browser at once', async () => {
    const { state } = await show(QUESTION);
    expect(said()).toEqual([QUESTION.text]);

    await happen(() => speaker.sound());
    expect(state()).toEqual({ name: 'speaking', source: 'browser' });
    await happen(() => speaker.finish());

    expect(state()).toEqual({ name: 'silent' });
    expect(FakeAudio.made).toEqual([]);
  });

  it.each([
    ['before the browser has begun', () => {}],
    ['while the browser speaks', () => speaker.sound()],
    ['after the browser has spoken', () => speaker.finish()],
  ])('is not said twice when the file arrives %s', async (_, reach) => {
    const { change } = await show(QUESTION);
    await happen(reach);

    await change({ question: WITH_FILE });
    // A moment later the browser is given up, if it has not begun by then.
    await wait(SPEECH_MS - 1);

    expect(FakeAudio.made).toEqual([]);
    expect(said()).toEqual([QUESTION.text]);
  });

  it('is said by a file that has arrived when it is asked for again', async () => {
    const { change, result } = await show(QUESTION);
    await happen(() => speaker.sound());
    await change({ question: WITH_FILE });

    await happen(() => result.current.play());
    expect(speaker.now).toBeNull();
    await happen(() => file().sound());

    expect(countVoices()).toBe(1);
    expect(result.current.state).toEqual({ name: 'speaking', source: 'file' });
  });

  it('waits for a press when the browser may not speak yet', async () => {
    const { state } = await show(QUESTION);

    await happen(() => speaker.now?.onerror?.({ error: 'not-allowed' }));

    expect(state()).toEqual({ name: 'blocked' });
  });

  it('is called impossible when the browser fails before a word, and over when it does after', async () => {
    const { state, result } = await show(QUESTION);
    await happen(() => speaker.now?.onerror?.({ error: 'synthesis-failed' }));
    expect(state()).toEqual({ name: 'unable' });

    await happen(() => result.current.play());
    await happen(() => speaker.sound());
    await happen(() => speaker.now?.onerror?.({ error: 'synthesis-failed' }));
    expect(state()).toEqual({ name: 'silent' });
  });

  it('is given up when the browser never begins, and is not said later', async () => {
    const { state } = await show(QUESTION);
    await wait(SPEECH_MS);

    expect(state()).toEqual({ name: 'unable' });
    expect(speaker.now).toBeNull();
  });

  it('is called impossible at once in a browser that cannot speak', async () => {
    vi.stubGlobal('speechSynthesis', undefined);

    const { state } = await show(QUESTION);

    expect(state()).toEqual({ name: 'unable' });
  });
});

describe('a question that the browser cannot say', () => {
  beforeEach(() => {
    speaker.voices = [];
  });

  it('is said by its file as soon as that arrives, because nothing was heard yet', async () => {
    const { change, state } = await show(QUESTION);
    await wait(SPEECH_MS);
    expect(state()).toEqual({ name: 'unable' });

    await change({ question: WITH_FILE });
    await happen(() => file().sound());

    expect(state()).toEqual({ name: 'speaking', source: 'file' });
    expect(FakeAudio.made).toHaveLength(1);
  });

  it('is said by a file that arrived while the browser was still being tried', async () => {
    const { change } = await show(QUESTION);
    await change({ question: WITH_FILE });
    expect(FakeAudio.made).toEqual([]);

    await wait(SPEECH_MS);

    expect(FakeAudio.made).toHaveLength(1);
  });

  it('is not tried over and over when its file cannot be played either', async () => {
    const { change, state } = await show(QUESTION);
    await wait(SPEECH_MS);
    await change({ question: WITH_FILE });

    await happen(() => file().onerror?.());
    await wait(10 * SPEECH_MS);

    expect(state()).toEqual({ name: 'unable' });
    expect(FakeAudio.made).toHaveLength(1);
  });

  it('stays unsaid when its file arrives while the person answers', async () => {
    const { change } = await show(QUESTION);
    await wait(SPEECH_MS);

    await change({ question: WITH_FILE, isAsking: false });

    expect(FakeAudio.made).toEqual([]);
  });
});

describe('the voice of the browser', () => {
  const FAR = { localService: false, default: true };

  it.each([
    ['British English first', [voice('a', 'en-US'), voice('b', 'en-GB')], 'b'],
    [
      'any English next, also as Android writes it',
      [voice('a', 'fr-FR'), voice('b', 'en_US')],
      'b',
    ],
    [
      'then the first choice of the device',
      [voice('a', 'fr-FR'), voice('b', 'de-DE', { default: true })],
      'b',
    ],
    ['then whatever there is', [voice('a', 'fr-FR'), voice('b', 'de-DE')], 'a'],
    [
      'one on this device before a better one that is not',
      [voice('a', 'en-GB', FAR), voice('b', 'en-US')],
      'b',
    ],
  ])('is %s', async (_, voices, name) => {
    speaker.voices = voices;

    await show(QUESTION);

    expect(speaker.given.map((given) => given.voice?.name)).toEqual([name]);
  });

  it('is never one that is not on this device', async () => {
    speaker.voices = [voice('a', 'en-GB', FAR)];

    const { state } = await show(QUESTION);
    await wait(SPEECH_MS);

    expect(said()).toEqual([]);
    expect(state()).toEqual({ name: 'unable' });
  });

  it('is waited for when the browser lists its voices late, and used once', async () => {
    speaker.voices = [];
    await show(QUESTION);
    expect(said()).toEqual([]);

    speaker.voices = [voice('a', 'en-GB')];
    await happen(() => speaker.dispatchEvent(new Event('voiceschanged')));
    await happen(() => speaker.dispatchEvent(new Event('voiceschanged')));

    expect(said()).toEqual([QUESTION.text]);
  });

  it('is not begun by voices that are listed after the person has begun to answer', async () => {
    speaker.voices = [];
    const { change } = await show(QUESTION);
    await change({ isAsking: false });

    speaker.voices = [voice('a', 'en-GB')];
    await happen(() => speaker.dispatchEvent(new Event('voiceschanged')));

    expect(said()).toEqual([]);
  });
});

describe('when the voice stops', () => {
  it.each([
    ['a file that is heard', WITH_FILE, () => file().sound()],
    ['a file that has not begun', WITH_FILE, () => {}],
    ['the browser', QUESTION, () => speaker.sound()],
    ['the browser before it has begun', QUESTION, () => {}],
  ])('ends %s as the person begins to answer, and nothing follows', async (_, question, reach) => {
    const { change, state, result } = await show(question);
    await happen(reach);

    await change({ question, isAsking: false });
    expect(countVoices()).toBe(0);
    expect(state()).toEqual({ name: 'silent' });
    const opened = FakeAudio.made.length + speaker.given.length;
    await happen(() => result.current.play());
    await change({ question: WITH_FILE, isAsking: false });
    await wait(10 * SPEECH_MS);

    expect(FakeAudio.made.length + speaker.given.length).toBe(opened);
    expect(countVoices()).toBe(0);
  });

  it('is silent before the change is drawn, and so before a microphone is opened for it', async () => {
    const heard: number[] = [];
    const { rerender } = renderHook(
      ({ isAsking }) => {
        // It runs before the browser draws, and before anything a screen does in `useEffect`.
        useLayoutEffect(() => {
          heard.push(isAsking ? 0 : countVoices());
        }, [isAsking]);
        return useQuestionVoice(WITH_FILE, isAsking);
      },
      { initialProps: { isAsking: true } },
    );
    await happen(() => file().sound());
    expect(countVoices()).toBe(1);

    rerender({ isAsking: false });

    expect(heard).toEqual([0, 0]);
  });

  it.each([
    ['a file', WITH_FILE, () => file().sound()],
    ['the browser', QUESTION, () => speaker.sound()],
  ])('ends %s when the screen goes', async (_, question, reach) => {
    const { unmount } = await show(question);
    await happen(reach);

    unmount();
    await wait(10 * SPEECH_MS);

    expect(countVoices()).toBe(0);
  });

  it.each([
    ['it is told to', (stop: () => void) => stop()],
    ['the page is left', () => window.dispatchEvent(new Event('pagehide'))],
  ])('ends when %s, and does not begin again by itself', async (_, end) => {
    const { result, change } = await show(QUESTION);
    await happen(() => speaker.sound());

    await happen(() => end(result.current.stop));
    await change({ question: WITH_FILE });
    await wait(10 * SPEECH_MS);

    expect(countVoices()).toBe(0);
    expect(FakeAudio.made).toEqual([]);
    expect(result.current.state).toEqual({ name: 'silent' });
  });

  it('ends the question before as the next one is asked', async () => {
    const { change } = await show(WITH_FILE);
    await happen(() => file().sound());

    await change({ question: { order: 1, text: QUESTION.text, voiceUrl: null } });

    expect(file().isPlaying).toBe(false);
    expect(said()).toEqual([QUESTION.text]);
    expect(countVoices()).toBe(1);
  });
});

describe('a question that is not asked', () => {
  it.each([
    ['there is none', null, true],
    ['it is being answered', WITH_FILE, false],
  ])('is not said when %s', async (_, question, isAsking) => {
    const { state } = await show(question, isAsking);

    expect(FakeAudio.made.length + speaker.given.length).toBe(0);
    expect(state()).toEqual({ name: 'silent' });
  });
});

describe('a screen that is drawn twice, as React does while it is developed', () => {
  it.each([
    ['a file', WITH_FILE],
    ['the browser', QUESTION],
  ])('is said by one voice when it is %s', async (_, question) => {
    renderHook(() => useQuestionVoice(question, true), { wrapper: StrictMode });
    await settle();
    await happen(() => {
      FakeAudio.made.at(-1)?.sound();
      speaker.sound();
    });

    expect(countVoices()).toBe(1);
  });
});
