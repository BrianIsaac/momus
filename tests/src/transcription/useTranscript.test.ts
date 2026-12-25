import { act, renderHook } from '@testing-library/react';
import { useAction } from 'convex/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { redact } from '../../../shared/redact/redact';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { useTranscript } from '../../../src/transcription/useTranscript';
import {
  FakeNode,
  type FakeTrack,
  getUserMedia,
  plugIn,
} from '../../fixtures/transcripts/fakeMicrophone';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';
import { readRecording } from '../../fixtures/transcripts/read';

vi.mock('convex/react', () => ({ useAction: vi.fn() }));
vi.mock('../../../shared/redact/redact', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/redact/redact')>();
  return { ...real, redact: vi.fn(real.redact) };
});

const requestToken = vi.fn<(args: unknown) => Promise<string>>();
let track: FakeTrack;

/** Draws the hook, with short names for what the tests do to it. */
function open() {
  const { result, unmount } = renderHook(useTranscript);
  return {
    unmount,
    now: () => result.current,
    text: () => result.current.words.map(({ text }) => text).join(' '),
    start: () => act(() => result.current.start('the secret')),
    act: (work: () => unknown) =>
      act(async () => {
        await work();
      }),
  };
}

/**
 * Lets the microphone hear a voice.
 *
 * @param count - For how many fiftieths of a thousand milliseconds.
 */
function speak(count: number): void {
  for (let index = 0; index < count; index++) {
    FakeNode.made.at(-1)?.port.onmessage?.({ data: { pcm: new ArrayBuffer(1600), level: 0.2 } });
  }
}

/**
 * Plays a recording on the first socket.
 *
 * @param number - Its number.
 */
function play(number: string): void {
  FakeSocket.made[0]?.play(readRecording(number).connections[0] ?? []);
}

beforeEach(() => {
  vi.useFakeTimers();
  track = plugIn();
  FakeSocket.forget();
  vi.stubGlobal('WebSocket', FakeSocket);
  requestToken.mockReset().mockResolvedValue('a token');
  vi.mocked(useAction).mockReturnValue(requestToken as never);
  vi.mocked(redact).mockClear();
  agreeTo({ microphone: true, camera: false });
});

afterEach(() => {
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useTranscript', () => {
  it('does nothing until it is started', () => {
    const page = open();

    expect(page.now()).toMatchObject({ phase: 'idle', words: [], problem: null, typed: '' });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(requestToken).not.toHaveBeenCalled();
    expect(page.now().readRedacted()).toBe('');
    expect(page.now().readTiming()).toMatchObject({ now: 0, delayMs: null });
  });

  it('hears an answer from start to finish', async () => {
    const page = open();
    await page.start();
    expect(requestToken.mock.calls).toEqual([[{ secret: 'the secret' }]]);
    await page.act(() => FakeSocket.made[0]?.accept());
    expect(page.now().phase).toBe('listening');

    await page.act(() => speak(100));
    expect(FakeSocket.made[0]?.sounds).toHaveLength(100);
    await page.act(() => play('05'));
    expect(page.text()).toBe('It went');
    await page.act(() => {
      void page.now().finish();
    });
    expect(page.now().phase).toBe('ending');
    expect(track.stop).toHaveBeenCalled();
    await page.act(() => play('05'));

    expect(page.now()).toMatchObject({ phase: 'over', problem: null });
    expect(page.text()).toBe('It went live.');
    expect(FakeSocket.open).toEqual([]);
  });

  it('is started once, however often it is asked for', async () => {
    const page = open();
    await page.act(() => Promise.all([page.now().start('one'), page.now().start('two')]));
    await page.start();

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(requestToken).toHaveBeenCalledTimes(1);
    expect(FakeSocket.made).toHaveLength(1);
  });

  it('starts the next answer empty', async () => {
    const page = open();
    await page.start();
    await page.act(() => {
      FakeSocket.made[0]?.accept();
      play('01');
    });
    await page.act(() => page.now().type('typed'));
    await page.act(() => {
      void page.now().finish();
      FakeSocket.made[0]?.tell({ type: 'Termination' });
    });
    expect(page.now().phase).toBe('over');

    await page.start();

    expect(page.now()).toMatchObject({ phase: 'starting', words: [], typed: '' });
  });
});

describe('the microphone', () => {
  it('is not opened, and nothing is paid for, without a yes', async () => {
    withdrawConsent();
    const page = open();
    await page.start();

    expect(getUserMedia).not.toHaveBeenCalled();
    expect(requestToken).not.toHaveBeenCalled();
    expect(page.now()).toMatchObject({
      phase: 'over',
      problem:
        'momus could not open the microphone. Allow it in your browser and start again. You can type your answer.',
    });
  });

  it('is asked for before anything is paid for', async () => {
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const page = open();
    await page.start();

    expect(requestToken).not.toHaveBeenCalled();
    expect(page.now().problem).toContain('could not open the microphone');
  });

  it.each([
    ['is ended', (page: ReturnType<typeof open>) => page.now().finish()],
    ['is left', (page: ReturnType<typeof open>) => page.unmount()],
  ])('is let go when the answer %s while the browser still asks for it', async (_, end) => {
    let allow: (stream: unknown) => void = () => {};
    getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        allow = resolve;
      }),
    );
    const page = open();
    await page.act(() => {
      void page.now().start('the secret');
    });
    await page.act(() => end(page));
    await page.act(() => allow({ getTracks: () => [track] }));

    expect(track.stop).toHaveBeenCalled();
    expect(requestToken).not.toHaveBeenCalled();
    expect(FakeSocket.made).toEqual([]);
  });

  it('ends the socket properly when it is unplugged, and says so', async () => {
    const page = open();
    await page.start();
    await page.act(() => FakeSocket.made[0]?.accept());
    await page.act(() => track.dispatchEvent(new Event('ended')));
    expect(FakeSocket.made[0]?.said).toEqual(['Terminate']);
    await page.act(() => play('01'));

    expect(page.text()).toBe('My name is Sonny.');
    expect(page.now()).toMatchObject({
      phase: 'over',
      problem: 'The microphone stopped. Your words so far are kept, and you can type the rest.',
    });
    expect(FakeSocket.open).toEqual([]);
  });

  it('is let go when the connection is lost for good', async () => {
    const page = open();
    await page.start();
    await page.act(() => FakeSocket.made[0]?.drop());
    expect(track.stop).not.toHaveBeenCalled();
    await page.act(() => FakeSocket.made[1]?.drop());

    expect(page.now().phase).toBe('over');
    expect(track.stop).toHaveBeenCalled();
  });
});

describe('a page that is left', () => {
  it('ends the socket and lets the microphone go when the tab is closed', async () => {
    const page = open();
    await page.start();
    await page.act(() => FakeSocket.made[0]?.accept());

    await page.act(() => window.dispatchEvent(new Event('pagehide')));

    expect(FakeSocket.made[0]?.said).toEqual(['Terminate', 'close']);
    expect(track.stop).toHaveBeenCalled();
    expect(page.now().problem).toBe(
      'momus stopped listening when you left the page. You can type your answer.',
    );
  });

  it('does the same when the screen goes, and leaves nothing behind', async () => {
    const page = open();
    await page.start();
    await page.act(() => FakeSocket.made[0]?.accept());

    page.unmount();

    expect(FakeSocket.made[0]?.said).toEqual(['Terminate', 'close']);
    expect(track.stop).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the redacted text', () => {
  it('is made of whole turns and of what was typed, and only when it is asked for', async () => {
    const page = open();
    await page.start();
    await page.act(() => {
      FakeSocket.made[0]?.accept();
      play('03');
    });
    expect(redact).not.toHaveBeenCalled();

    expect(page.now().readRedacted()).toBe('You can call me on [contact] after six.');
    await page.act(() => page.now().type('My manager Priya agreed.'));
    expect(page.now().readRedacted()).toBe(
      'You can call me on [contact] after six. My manager [name] agreed.',
    );
    expect(page.now().readRedacted()).toContain('[name]');
    expect(redact).toHaveBeenCalledTimes(2);
  });

  it("takes out the person's own name when the page knows it", async () => {
    const page = open();
    await page.act(() => page.now().type('Then Quill left.'));

    expect(page.now().readRedacted()).toBe('Then Quill left.');
    expect(page.now().readRedacted('Quill')).toBe('Then [name] left.');
  });
});

it('keeps its functions, so that an effect may name them', async () => {
  const page = open();
  const { start, finish, type, readTiming, readRedacted } = page.now();
  await page.start();
  await page.act(() => page.now().type('one'));

  expect(page.now()).toMatchObject({ start, finish, type, readTiming, readRedacted });
});

describe('when it was loud', () => {
  /**
   * Lets the microphone hear some sounds of 50 ms.
   *
   * @param frames - The level of each, and of each 10 ms of it when that is known.
   */
  function hear(...frames: readonly { level: number; fineLevels?: readonly number[] }[]): void {
    for (const frame of frames) {
      const data = { pcm: new ArrayBuffer(1600), ...frame };
      FakeNode.made.at(-1)?.port.onmessage?.({ data });
    }
  }

  it('is known to 10 ms, from the level at which a sound is taken for a voice', async () => {
    const page = open();
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 0, loud: [] });
    await page.start();
    await page.act(() =>
      hear(
        { level: 0.1, fineLevels: [0, 0.0099, 0.01, 0.2, 0.2] },
        { level: 0.1, fineLevels: [0.2, 0, 0, 0.2, 0] },
        { level: 0, fineLevels: [0, 0, 0, 0, 0] },
      ),
    );

    const loud = [
      { from: 20, to: 60 },
      { from: 80, to: 90 },
    ];
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 150, loud });
    expect(page.now().readLoudness(50)).toEqual({
      heardTo: 150,
      loud: [{ from: 50, to: 60 }, loud[1]],
    });
    expect(page.now().readLoudness(90)).toEqual({ heardTo: 150, loud: [] });
  });

  it('is said of all of a sound whose 10 ms are not known', async () => {
    const page = open();
    await page.start();
    await page.act(() => hear({ level: 0 }, { level: 0.01 }, { level: 0.2 }, { level: 0.009 }));

    const loud = [{ from: 50, to: 150 }];
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 200, loud });
  });

  it('begins anew with the next answer, and is on the clock of its words', async () => {
    const page = open();
    await page.start();
    await page.act(() => hear({ level: 0.2 }, { level: 0.2 }));
    await page.act(() => page.now().finish());
    await page.start();
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 0, loud: [] });
    await page.act(() => hear({ level: 0 }, { level: 0.2 }));

    expect(page.now().readLoudness(0)).toEqual({ heardTo: 100, loud: [{ from: 50, to: 100 }] });
    expect(page.now().readTiming()).toMatchObject({ now: 100, lastVoiceAt: 100 });
  });

  it('is read by the same function throughout, so that an effect may name it', async () => {
    const page = open();
    const { readLoudness } = page.now();
    await page.start();
    await page.act(() => page.now().type('one'));

    expect(page.now().readLoudness).toBe(readLoudness);
  });
});
