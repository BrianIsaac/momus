import { act, renderHook } from '@testing-library/react';
import { useAction } from 'convex/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { redact } from '../../../shared/redact/redact';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { useTranscript } from '../../../src/transcription/useTranscript';
import {
  FakeContext,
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
      problem: 'momus could not open the microphone. You can type your answer.',
    });
  });

  it('is asked for before anything is paid for', async () => {
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const page = open();
    await page.start();

    expect(requestToken).not.toHaveBeenCalled();
    expect(page.now().problem).toContain('did not allow the microphone');
  });

  it.each([
    [
      'NotAllowedError',
      'Your browser did not allow the microphone. To answer out loud, allow it for this page and answer again.',
    ],
    ['NotFoundError', 'No microphone was found.'],
    ['NotReadableError', 'The microphone did not start. Another program may be using it.'],
    ['TypeError', 'momus could not open the microphone.'],
  ])('is told of by what the browser says: %s', async (name, sentence) => {
    getUserMedia.mockRejectedValue(new DOMException('denied', name));
    const page = open();
    await page.start();

    expect(page.now().problem).toBe(`${sentence} You can type your answer.`);
  });

  it.each(['AbortError', 'NotReadableError', 'NotAllowedError', 'NotFoundError'])(
    'is blamed on nobody when it was given and a file of the page does not load: %s',
    async (name) => {
      FakeContext.loads = async () => {
        throw new DOMException('Failed to load worklet module script', name);
      };
      const page = open();
      await page.start();

      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(page.now().problem).toBe(
        'momus could not open the microphone. You can type your answer.',
      );
      expect(track.stop).toHaveBeenCalled();
      expect(requestToken).not.toHaveBeenCalled();
    },
  );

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

  it('holds nothing of an address of mail with a mark in its domain', async () => {
    const page = open();
    await page.start();

    await page.act(() => page.now().type('Write to kwabena.tan@acme\u2011labs.com today.'));

    expect(page.now().readRedacted()).toBe('Write to [contact] today.');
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
   * @param frames - The level of each, and of each 10 ms of it and the sound itself where they matter.
   */
  function hear(
    ...frames: readonly { level: number; fineLevels?: readonly number[]; pcm?: ArrayBuffer }[]
  ): void {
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

  /**
   * Makes 50 ms of sound in which some milliseconds are loud and the others silent.
   *
   * @param loud - From when to when it is loud, in milliseconds, and how high its samples are.
   */
  function burst(...loud: readonly (readonly [number, number, number?])[]) {
    const samples = new Int16Array(800);
    for (const [from, to, height = 6_554] of loud) {
      samples.fill(height, from * 16, to * 16);
    }
    const levelOf = (some: Int16Array) =>
      Math.sqrt(some.reduce((sum, sample) => sum + (sample / 32_767) ** 2, 0) / some.length);
    const fineLevels = [0, 1, 2, 3, 4].map((part) =>
      levelOf(samples.subarray(part * 160, (part + 1) * 160)),
    );
    return { pcm: samples.buffer, level: levelOf(samples), fineLevels };
  }

  it('is no sound where 10 ms are loud and their 50 ms as a whole are not', async () => {
    const page = open();
    await page.start();
    await page.act(() =>
      hear(
        { level: 0.0099, fineLevels: [0, 0.015, 0, 0.015, 0] },
        { level: 0.0099, fineLevels: [0.015, 0, 0, 0.015, 0] },
      ),
    );

    expect(page.now().readLoudness(0)).toEqual({ heardTo: 100, loud: [] });
    expect(page.now().readTiming()).toMatchObject({ now: 100, lastVoiceAt: null });
  });

  it('reaches from loud 50 ms into the quiet 50 beside them, for as long as it is loud without a break', async () => {
    const page = open();
    await page.start();
    await page.act(() =>
      hear(
        { level: 0.009, fineLevels: [0.012, 0, 0, 0.012, 0.012] },
        { level: 0.1, fineLevels: [0.1, 0.1, 0.1, 0.1, 0.1] },
        { level: 0.009, fineLevels: [0.012, 0.012, 0, 0.012, 0] },
      ),
    );

    // The 50 ms that were loud ended at 100, as the timing has it.
    const loud = [{ from: 30, to: 120, loudTo: 100 }];
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 150, loud });
    expect(page.now().readTiming()).toMatchObject({ lastVoiceAt: 100 });
  });

  it('is not known yet of loud 10 ms at the end of quiet 50, before the next are heard', async () => {
    for (const [next, loud] of [
      [0.1, [{ from: 30, to: 100 }]],
      [0, []],
    ] as const) {
      const page = open();
      await page.start();
      await page.act(() => hear({ level: 0.009, fineLevels: [0, 0, 0, 0.012, 0.012] }));
      expect(page.now().readLoudness(0)).toEqual({ heardTo: 30, loud: [] });
      await page.act(() => hear({ level: next, fineLevels: Array(5).fill(next) }));

      expect(page.now().readLoudness(30)).toEqual({ heardTo: 100, loud });
      await page.act(() => page.now().finish());
      page.unmount();
    }
  });

  it.each([
    [[43, 50], [48, 50], 48],
    [[37, 45], [41, 50], 46],
    [[40, 50], [40, 50], undefined],
  ] as const)(
    'has the quiet before it to the millisecond, where 10 ms say something else: sounds at %j and %j',
    async (first, second, quietBefore) => {
      const page = open();
      await page.start();
      await page.act(() => hear(burst(first), burst(second)));

      const { loud } = page.now().readLoudness(0);
      expect(loud).toHaveLength(2);
      expect(loud[1]).toEqual({ from: 90, to: 100, quietBefore });
    },
  );

  it('has the quiet before it also where a sound begins or ends in 10 ms that are not loud', async () => {
    const page = open();
    await page.start();
    const samples = new Int16Array(1_600);
    // A soft sound from 20 to 31 ms and one from 79 ms on: 1 ms of each lies in 10 ms of its own.
    samples.fill(900, 20 * 16, 31 * 16);
    samples.fill(900, 79 * 16, 100 * 16);
    await page.act(() =>
      hear(
        { pcm: samples.slice(0, 800).buffer, level: 0.013, fineLevels: [0, 0, 0.027, 0.009, 0] },
        {
          pcm: samples.slice(800).buffer,
          level: 0.018,
          fineLevels: [0, 0, 0.009, 0.027, 0.027],
        },
      ),
    );

    const loud = [
      { from: 20, to: 30 },
      { from: 80, to: 100, quietBefore: 48 },
    ];
    expect(page.now().readLoudness(0)).toEqual({ heardTo: 100, loud });
  });

  it('has the quiet before it right also when the last sound is long over', async () => {
    const page = open();
    await page.start();
    for (const count of [7, 8, 9, 10, 20]) {
      const silences = Array.from({ length: count }, () => burst());
      const since = page.now().readLoudness(0).heardTo;
      // The second grows louder, so that the loudest of it is not where it begins.
      await page.act(() => hear(burst([32, 40]), ...silences, burst([0, 30], [30, 50, 20_000])));

      const [first, second] = page.now().readLoudness(since).loud;
      expect(first).toMatchObject({ from: since + 30, to: since + 40 });
      expect(second).toEqual({ from: since + 50 + count * 50, to: since + 100 + count * 50 });
      await page.act(() => hear(...silences));
    }
  });

  /**
   * Makes 50 ms of a tone of 100 Hz that dips under the level of a voice twice in every wave.
   *
   * @param from - When it begins, in milliseconds.
   * @param to - When it ends.
   * @param height - How high its samples are at most.
   * @param around - How high the samples are that are heard before and after it.
   */
  function hum(from: number, to: number, height = 700, around = 0) {
    const samples = new Int16Array(800).fill(around);
    for (let at = from * 16; at < to * 16; at++) {
      samples[at] = height * Math.sin((2 * Math.PI * (at - from * 16)) / 160);
    }
    const measured = burst();
    new Int16Array(measured.pcm).set(samples);
    const levelOf = (some: Int16Array) =>
      Math.sqrt(some.reduce((sum, sample) => sum + (sample / 32_767) ** 2, 0) / some.length);
    return {
      pcm: measured.pcm,
      level: levelOf(samples),
      fineLevels: [0, 1, 2, 3, 4].map((part) =>
        levelOf(samples.subarray(part * 160, (part + 1) * 160)),
      ),
    };
  }

  it.each([
    ['a faint low tone, which begins and ends in a dip', 700, 0, 45],
    ['a faint one in noise, which ends at its first dip', 700, 200, 47],
    ['a loud one, which ends where it is less loud than a voice', 6_000, 0, 45],
  ])('has the quiet before it, when it is %s', async (_, height, around, quietBefore) => {
    const page = open();
    await page.start();
    await page.act(() => hear(hum(0, 25, height, around), hum(20, 50, height, around)));

    const { loud } = page.now().readLoudness(0);
    expect(loud).toHaveLength(2);
    expect(loud[1]).toMatchObject({ quietBefore });
  });

  it('has the quiet before it from where a loud sound was last as loud as a voice, not from where it died away', async () => {
    const page = open();
    await page.start();
    await page.act(() => hear(burst([0, 23], [23, 32, 200]), burst([20, 50])));

    expect(page.now().readLoudness(0).loud[1]).toMatchObject({ from: 70, quietBefore: 47 });
  });

  it('has the quiet before it from a few milliseconds after a faint sound was last as loud as a voice, when that dies away slowly', async () => {
    const page = open();
    await page.start();
    // The first is loud up to 23 ms and dies away up to 40, and the second is there from 70 on.
    await page.act(() => hear(burst([0, 23, 900], [23, 40, 200]), burst([20, 50, 900])));

    expect(page.now().readLoudness(0).loud[1]).toMatchObject({ from: 70, quietBefore: 42 });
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
