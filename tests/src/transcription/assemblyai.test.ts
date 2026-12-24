import { close } from '@sentry/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSCRIPTION } from '../../../shared/policy/contentPolicy';
import { startReporting } from '../../../src/errors/sentry';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { AnswerStream, type StreamState } from '../../../src/transcription/assemblyai';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';
import { listRecordings, readRecording } from '../../fixtures/transcripts/read';

const FRAME_MS = 50;
const LOUD = 0.2;

const requestToken = vi.fn<() => Promise<string>>();
let states: StreamState[];
let stream: AnswerStream;

/** Reads what was said last about the answer. */
function latest(): StreamState | undefined {
  return states.at(-1);
}

/** Reads the words so far as one text. */
function textOf(): string | undefined {
  return latest()
    ?.words.map(({ text }) => text)
    .join(' ');
}

/**
 * Lets the microphone hear something, in real time.
 *
 * @param ms - For how long.
 * @param level - How loud it is.
 */
async function hear(ms: number, level = LOUD): Promise<void> {
  for (let heard = 0; heard < ms; heard += FRAME_MS) {
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    stream.hear({ pcm: new ArrayBuffer(1600), level });
  }
}

/**
 * Gives a socket that was made.
 *
 * @param index - Which one, counted from 0.
 */
function socket(index = 0): FakeSocket {
  const made = FakeSocket.made[index];
  if (!made) {
    throw new Error(`No socket ${index} was made.`);
  }
  return made;
}

/** Starts an answer and lets its first connection be made. */
async function open(): Promise<void> {
  stream.connect();
  await vi.advanceTimersByTimeAsync(0);
  socket().accept();
}

/** The words of a turn, each with its start and end. */
type Words = readonly [string, number, number][];

/**
 * Makes a `Turn` message.
 *
 * @param order - The place of the turn.
 * @param words - Its words, each with its start and end.
 * @param isOver - Whether the turn is over.
 */
function turn(order: number, words: Words, isOver = false) {
  return {
    type: 'Turn',
    turn_order: order,
    turn_is_formatted: isOver,
    end_of_turn: isOver,
    transcript: words.map(([text]) => text).join(' '),
    words: words.map(([text, start, end]) => ({
      text,
      start,
      end,
      word_is_final: isOver,
    })),
  };
}

const TERMINATION = { type: 'Termination', audio_duration_seconds: 1, session_duration_seconds: 1 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  FakeSocket.forget();
  requestToken
    .mockReset()
    .mockImplementation(async () => `token ${requestToken.mock.calls.length}`);
  agreeTo({ microphone: true, camera: false });
  states = [];
  stream = new AnswerStream({ requestToken, onChange: (state) => states.push(state) });
});

afterEach(() => {
  stream.abandon();
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the connection of an answer', () => {
  it('goes to the address the policy allows, with the token and the shape of the sound', async () => {
    await open();

    const { origin, pathname, searchParams } = socket().url;
    expect(`${origin}${pathname}`).toBe(`${TRANSCRIPTION.stream}/v3/ws`);
    expect(Object.fromEntries(searchParams)).toEqual({
      token: 'token 1',
      speech_model: 'assemblyai-stt-3-7-realtime-agent',
      mode: 'balanced',
      encoding: 'pcm_s16le',
      sample_rate: '16000',
      inactivity_timeout: '10',
    });
    expect(latest()).toEqual({ phase: 'listening', words: [], problem: null });
  });

  it('is made once, however often it is asked for', async () => {
    stream.connect();
    await open();
    stream.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(requestToken).toHaveBeenCalledTimes(1);
    expect(FakeSocket.made).toHaveLength(1);
  });

  it('is sent the sound from before it was made, and then the sound as it comes', async () => {
    stream.connect();
    await hear(300);
    expect(socket().sounds).toHaveLength(0);
    socket().accept();
    expect(socket().sounds).toHaveLength(6);
    await hear(100);

    expect(socket().sounds).toHaveLength(8);
  });

  it('is not sent the silence from before the first word, and the times still fit', async () => {
    stream.connect();
    await hear(2000, 0);
    await hear(300);
    socket().accept();

    // 200 ms of the silence go with it, so that the start of the word is not cut.
    expect(socket().sounds).toHaveLength(10);
    socket().tell(turn(0, [['So', 200, 450]]));
    expect(latest()?.words).toEqual([{ text: 'So', start: 2000, end: 2250 }]);
  });
});

describe('the recordings', () => {
  it.each([
    ['01', 'My name is Sonny.'],
    ['02', 'I moved the billing service.'],
    ['03', 'You can call me on 9123. 4567 after six.'],
    ['08', 'First I asked. Then I wrote.'],
  ])('%s gives its words, and the socket is ended', async (number, words) => {
    await open();
    const happenings = readRecording(number).connections[0] ?? [];
    socket().play(happenings.slice(0, -1));
    const done = stream.finish();
    socket().play(happenings.slice(-1));
    await done;

    expect(textOf()).toBe(words);
    expect(latest()).toMatchObject({ phase: 'over', problem: null });
    expect(socket().said).toEqual(['Terminate', 'close']);
  });

  it.each(listRecordings())(
    '%s leaves no socket open, whenever the answer is ended',
    async (name) => {
      const { connections } = readRecording(name.slice(0, 2));
      const length = connections.flat().length;
      for (let end = 0; end <= length; end++) {
        FakeSocket.forget();
        stream = new AnswerStream({ requestToken, onChange: (state) => states.push(state) });
        stream.connect();
        let played = 0;
        for (const [index, happenings] of connections.entries()) {
          await hear(100);
          if (FakeSocket.made[index]?.readyState === FakeSocket.CONNECTING) {
            socket(index).accept();
          }
          for (const happening of happenings) {
            if (played++ === end) {
              void stream.finish();
            }
            FakeSocket.made[index]?.play([happening]);
          }
        }
        void stream.finish();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(latest()?.phase).toBe('over');
        expect(FakeSocket.open).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
      }
    },
  );
});

describe('the end of an answer', () => {
  it('asks for the last words and waits for them before it closes', async () => {
    await open();
    await hear(1200);
    const [happenings = []] = readRecording('05').connections;
    const asked = happenings.findIndex((happening) => 'after' in happening);
    socket().play(happenings.slice(0, asked));

    const done = stream.finish();
    expect(latest()?.phase).toBe('ending');
    expect(socket().said).toEqual(['Terminate']);
    socket().play(happenings.slice(asked));
    await done;

    expect(textOf()).toBe('It went live.');
    expect(latest()).toMatchObject({ phase: 'over', problem: null });
    expect(socket().said).toEqual(['Terminate', 'close']);
  });

  it('happens once, when it is asked for twice', async () => {
    await open();

    const first = stream.finish();
    expect(stream.finish()).toBe(first);
    socket().tell(TERMINATION);
    await first;
    await stream.finish();

    expect(socket().said).toEqual(['Terminate', 'close']);
    expect(states.filter(({ phase }) => phase === 'over')).toHaveLength(1);
  });

  it('does not wait for ever, and says when words may be missing', async () => {
    await open();
    await hear(1000);
    void stream.finish();

    await vi.advanceTimersByTimeAsync(9_999);
    expect(latest()?.phase).toBe('ending');
    await vi.advanceTimersByTimeAsync(1);

    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'The last words may be missing. You can type them.',
    });
    expect(socket().said).toEqual(['Terminate', 'close']);
    expect(FakeSocket.open).toEqual([]);
  });

  it('does not take a click for words that are missing', async () => {
    await open();
    await hear(200);
    await hear(1000, 0);
    void stream.finish();
    socket().drop(1000);

    expect(latest()).toMatchObject({ phase: 'over', problem: null });
  });

  it('comes by itself at three minutes', async () => {
    await open();

    await vi.advanceTimersByTimeAsync(179_999);
    expect(latest()?.phase).toBe('listening');
    await vi.advanceTimersByTimeAsync(1);

    expect(latest()?.phase).toBe('ending');
    expect(socket().said).toEqual(['Terminate']);
  });

  it('sends no sound after it', async () => {
    await open();
    await hear(100);
    void stream.finish();
    await hear(100);

    expect(socket().sounds).toHaveLength(2);
  });

  it('still brings the words when it comes before the connection is made', async () => {
    stream.connect();
    await hear(500);
    const done = stream.finish();
    expect(latest()?.phase).toBe('ending');

    socket().accept();
    expect(socket().sounds).toHaveLength(10);
    expect(socket().said).toEqual(['Terminate']);
    socket().tell(turn(0, [['Yes.', 0, 400]], true));
    socket().tell(TERMINATION);
    await done;

    expect(textOf()).toBe('Yes.');
    expect(latest()?.problem).toBeNull();
  });

  it('makes no connection when nothing was said before it', async () => {
    stream.connect();
    await stream.finish();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(FakeSocket.made).toEqual([]);
    expect(latest()).toEqual({ phase: 'over', words: [], problem: null });
  });

  it('is the end when the token allows no more time', async () => {
    await open();
    socket().tell(turn(0, [['Done.', 0, 400]], true));
    socket().tell({ type: 'Error', error_code: 3008, error: 'Session Expired' });
    socket().drop(3008);
    await vi.advanceTimersByTimeAsync(0);

    expect(latest()).toMatchObject({ phase: 'over', problem: null });
    expect(FakeSocket.made).toHaveLength(1);
  });
});

describe('a connection that drops', () => {
  it('is made again once, with a new token, and no word is lost or doubled', async () => {
    const { connections } = readRecording('04');
    await open();
    await hear(3000);
    socket().play(connections[0] ?? []);
    expect(latest()?.phase).toBe('reconnecting');
    expect(textOf()).toBe('I led the move. We cut the');
    await hear(200);
    socket(1).accept();

    expect(socket(1).url.searchParams.get('token')).toBe('token 2');
    expect(latest()?.phase).toBe('listening');
    // The last word had ended at 2,600 ms, and 3,200 ms had been said.
    expect(socket(1).sounds).toHaveLength(12);
    socket(1).play(connections[1]?.slice(0, -1) ?? []);
    expect(textOf()).toBe('I led the move. We cut the cost by half.');
    expect(latest()?.words.at(-1)).toEqual({ text: 'half.', start: 3280, end: 3700 });
  });

  it.each([1000, 1001, 1006, 1011, 3005, 3006])('with the code %i is made again', async (code) => {
    await open();
    socket().drop(code);
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeSocket.made).toHaveLength(2);
  });

  it('is made again when the transcriber ends it unasked, or gives up', async () => {
    await open();
    socket().tell(TERMINATION);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.made).toHaveLength(2);
    expect(FakeSocket.open).toEqual([socket(1)]);

    socket(1).accept();
    socket(1).play(readRecording('06').connections[0] ?? []);
    await vi.advanceTimersByTimeAsync(0);

    expect(textOf()).toBe('It went');
    expect(latest()?.phase).toBe('over');
    expect(FakeSocket.made).toHaveLength(2);
    expect(FakeSocket.open).toEqual([]);
  });

  it('a second time ends the listening, keeps the words and says so', async () => {
    await open();
    socket().tell(turn(0, [['One', 0, 300]]));
    socket().drop();
    await vi.advanceTimersByTimeAsync(0);
    socket(1).accept();
    socket(1).tell(turn(0, [['two', 0, 300]]));
    socket(1).drop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(textOf()).toBe('One two');
    expect(latest()).toMatchObject({
      phase: 'over',
      problem:
        'momus lost the connection to the transcriber. Your words so far are kept, and you can type the rest.',
    });
    expect(FakeSocket.made).toHaveLength(2);
    expect(requestToken).toHaveBeenCalledTimes(2);
  });

  it('is not made again when the transcriber refuses it', async () => {
    await open();
    socket().play(readRecording('07').connections[0] ?? []);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'The transcriber refused the connection. You can type your answer.',
    });
    expect(FakeSocket.made).toHaveLength(1);
    expect(FakeSocket.open).toEqual([]);
  });

  it('is given up when it is not made in ten seconds, and tried once more', async () => {
    stream.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.made).toHaveLength(2);
    expect(FakeSocket.open).toEqual([socket(1)]);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(latest()?.phase).toBe('over');
    expect(FakeSocket.open).toEqual([]);
  });

  it('is not made again once the answer has been ended', async () => {
    await open();
    await hear(1000);
    void stream.finish();
    socket().drop();
    await vi.advanceTimersByTimeAsync(0);

    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'The last words may be missing. You can type them.',
    });
    expect(FakeSocket.made).toHaveLength(1);
  });

  it('can be followed by the end of the answer before it is made again', async () => {
    await open();
    await hear(500);
    socket().drop();
    void stream.finish();
    await vi.advanceTimersByTimeAsync(0);
    socket(1).accept();

    expect(socket(1).sounds).toHaveLength(10);
    expect(socket(1).said).toEqual(['Terminate']);
    socket(1).tell(TERMINATION);
    expect(latest()).toMatchObject({ phase: 'over', problem: null });
  });

  it('says nothing more after it was let go', async () => {
    await open();
    socket().drop();
    await vi.advanceTimersByTimeAsync(0);
    socket().tell(turn(0, [['late', 0, 300]]));

    expect(textOf()).toBe('');
  });
});

describe('the report of a connection that fails for good', () => {
  const WORDS: Words = [['Bronagh', 0, 300]];
  const send = vi.fn<typeof fetch>();

  /** Reads what has left the page for Sentry, once its code has sent all it means to. */
  async function readReports(): Promise<string[]> {
    await vi.advanceTimersByTimeAsync(1000);
    return send.mock.calls.map(([, request]) => String(request?.body));
  }

  /** Lets the first connection hear a name and drop, and the next one be asked for. */
  async function dropOnce(): Promise<void> {
    await open();
    socket().tell(turn(0, WORDS));
    await hear(600);
    socket().drop();
    await vi.advanceTimersByTimeAsync(0);
  }

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      send.mockReset().mockImplementation(async () => new Response('{}')),
    );
    startReporting({ VITE_SENTRY_DSN: 'https://abc123@o1.ingest.example.com/42' });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await close(100);
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      'drops a second time',
      async () => {
        await dropOnce();
        socket(1).accept();
        socket(1).drop();
      },
    ],
    [
      'is not made in ten seconds, twice',
      async () => {
        stream.connect();
        await vi.advanceTimersByTimeAsync(20_000);
      },
    ],
    [
      'is refused',
      async () => {
        await open();
        socket().tell(turn(0, WORDS));
        socket().drop(1008);
      },
    ],
    [
      'is refused after the answer is ended',
      async () => {
        await open();
        socket().tell(turn(0, WORDS));
        void stream.finish();
        socket().drop(1008);
      },
    ],
    [
      'drops and gets no second token',
      async () => {
        requestToken.mockResolvedValueOnce('token 1').mockRejectedValue(new Error('Bronagh'));
        await dropOnce();
      },
    ],
    [
      'drops and waits for a second token in vain',
      async () => {
        requestToken.mockResolvedValueOnce('token 1').mockReturnValue(new Promise(() => {}));
        await dropOnce();
        await vi.advanceTimersByTimeAsync(15_000);
      },
    ],
    [
      'drops, and the answer is ended while a second token is waited for',
      async () => {
        requestToken.mockResolvedValueOnce('token 1').mockReturnValue(new Promise(() => {}));
        await dropOnce();
        void stream.finish();
        await vi.advanceTimersByTimeAsync(10_000);
      },
    ],
    [
      'cannot be made by the browser',
      async () => {
        vi.stubGlobal(
          'WebSocket',
          class {
            constructor() {
              throw new SyntaxError('Bronagh');
            }
          },
        );
        stream.connect();
        await vi.advanceTimersByTimeAsync(0);
      },
    ],
  ])('leaves once, as a code and no words, when it %s', async (_, fail) => {
    await fail();
    expect(latest()?.phase).toBe('over');

    const reports = await readReports();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('"tags":{"code":"transcription_lost"}');
    expect(reports[0]).toContain('"value":"The connection to the transcriber failed for good."');
    expect(reports[0]).not.toMatch(/Bronagh|token [12]/);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['drops', async () => socket(1).drop()],
    ['closes because it is refused', async () => socket(1).drop(1008)],
    ['sends an error', async () => socket(1).tell({ type: 'Error', error_code: 3005 })],
    ['stays silent for ten seconds', async () => vi.advanceTimersByTimeAsync(10_000)],
  ])('leaves once when a second one, after the answer is ended, %s', async (_, fail) => {
    await dropOnce();
    socket(1).accept();
    void stream.finish();
    expect(latest()?.phase).toBe('ending');
    await fail();
    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'The last words may be missing. You can type them.',
    });

    const reports = await readReports();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('"tags":{"code":"transcription_lost"}');
    expect(reports[0]).not.toMatch(/Bronagh|token [12]/);
  });

  describe.each<[string, () => Promise<unknown>]>([
    ['drops', async () => socket().drop()],
    ['closes with the code 1000', async () => socket().drop(1000)],
    ['closes because it is refused', async () => socket().drop(1008)],
    ['sends an error', async () => socket().tell({ type: 'Error', error_code: 3005 })],
    ['stays silent for ten seconds', async () => vi.advanceTimersByTimeAsync(10_000)],
  ])('of the first one, when it %s after the answer is ended', (_, fail) => {
    it.each([
      ['with speech not yet heard', 600, 'The last words may be missing. You can type them.'],
      ['with every word heard', 0, null],
    ])('leaves once %s, and no second one is tried', async (_case, unheardMs, problem) => {
      await open();
      await hear(300);
      socket().tell(turn(0, WORDS));
      await hear(unheardMs);
      void stream.finish();
      expect(latest()?.phase).toBe('ending');
      await fail();
      expect(latest()).toMatchObject({ phase: 'over', problem });

      const reports = await readReports();
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('"tags":{"code":"transcription_lost"}');
      expect(reports[0]).not.toMatch(/Bronagh|token [12]/);
      expect(requestToken).toHaveBeenCalledTimes(1);
      expect(FakeSocket.made).toHaveLength(1);
    });
  });

  it('leaves once when the first one is not made in the ten seconds after the answer is ended', async () => {
    let give = (_token: string): void => {};
    requestToken.mockReturnValue(
      new Promise((resolve) => {
        give = resolve;
      }),
    );
    stream.connect();
    await hear(600);
    void stream.finish();
    await vi.advanceTimersByTimeAsync(2000);
    give('token 1');
    await vi.advanceTimersByTimeAsync(8000);
    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'The last words may be missing. You can type them.',
    });

    const reports = await readReports();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('"tags":{"code":"transcription_lost"}');
    expect(reports[0]).not.toMatch(/token 1/);
    expect(FakeSocket.made).toHaveLength(1);
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      'drops once and is made again',
      async () => {
        await dropOnce();
        socket(1).accept();
        void stream.finish();
        socket(1).tell(TERMINATION);
      },
    ],
    [
      'has used its time',
      async () => {
        await open();
        socket().drop(3008);
      },
    ],
    [
      'has used its time after the answer is ended',
      async () => {
        await dropOnce();
        socket(1).accept();
        void stream.finish();
        socket(1).drop(3008);
      },
    ],
    [
      'ends in the ordinary way after the answer is ended',
      async () => {
        await open();
        await hear(600);
        void stream.finish();
        socket().tell(TERMINATION);
      },
    ],
    [
      'has used its time for the first time after the answer is ended',
      async () => {
        await open();
        await hear(600);
        void stream.finish();
        socket().drop(3008);
      },
    ],
    [
      'was never asked for, because no first token came after the answer was ended',
      async () => {
        requestToken.mockReturnValue(new Promise(() => {}));
        stream.connect();
        await hear(600);
        void stream.finish();
        await vi.advanceTimersByTimeAsync(10_000);
      },
    ],
    [
      'drops while the page is being left',
      async () => {
        await dropOnce();
        stream.abandon();
      },
    ],
    [
      'was never asked for, because the backend gave no first token',
      async () => {
        requestToken.mockRejectedValue(new ConvexError('momus has reached its limit.'));
        stream.connect();
        await vi.advanceTimersByTimeAsync(0);
      },
    ],
  ])('does not leave when it %s', async (_, end) => {
    await end();
    expect(latest()?.phase).toBe('over');

    expect(await readReports()).toEqual([]);
  });

  it('leaves for one answer, and not again for the next that fails in the same way', async () => {
    for (const _ of [1, 2]) {
      FakeSocket.forget();
      stream = new AnswerStream({ requestToken, onChange: (state) => states.push(state) });
      await dropOnce();
      socket(1).accept();
      socket(1).drop();
    }

    expect(await readReports()).toHaveLength(1);
  });

  it('does not leave without a yes to the microphone', async () => {
    await dropOnce();
    socket(1).accept();
    withdrawConsent();
    socket(1).drop();
    expect(latest()?.phase).toBe('over');

    expect(await readReports()).toEqual([]);
  });
});

describe('an answer that is abandoned', () => {
  it('ends its socket at once', async () => {
    await open();

    stream.abandon();

    expect(socket().said).toEqual(['Terminate', 'close']);
    expect(latest()?.phase).toBe('over');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends a socket that is still connecting, and makes none for a token that comes late', async () => {
    stream.connect();
    await vi.advanceTimersByTimeAsync(0);
    stream.abandon();
    expect(socket().said).toEqual(['close']);

    FakeSocket.forget();
    stream = new AnswerStream({ requestToken, onChange: (state) => states.push(state) });
    stream.connect();
    stream.abandon();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(FakeSocket.made).toEqual([]);
  });

  it('is not followed by a connection', async () => {
    stream.abandon();
    stream.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(requestToken).not.toHaveBeenCalled();
  });
});

describe('without a token', () => {
  it('repeats the sentence of the backend and offers typing, and does not ask again', async () => {
    requestToken.mockRejectedValue(new ConvexError('momus has reached what it may spend today.'));
    stream.connect();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'momus has reached what it may spend today. You can type your answer.',
    });
    expect(requestToken).toHaveBeenCalledTimes(1);
    expect(FakeSocket.made).toEqual([]);
  });

  it.each([
    ['fails', async () => Promise.reject(new Error('Server Error: secret detail'))],
    ['never comes', () => new Promise<string>(() => {})],
  ])('says so in plain words when it %s', async (_, reply) => {
    requestToken.mockImplementation(reply);
    stream.connect();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(latest()).toMatchObject({
      phase: 'over',
      problem: 'momus could not connect to the transcriber. You can type your answer.',
    });
  });
});

it('says so when the browser makes no socket at all', async () => {
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        throw new SyntaxError('not an address');
      }
    },
  );
  stream.connect();
  await vi.advanceTimersByTimeAsync(0);

  expect(latest()?.phase).toBe('over');
  expect(latest()?.problem).toContain('could not connect');
  expect(vi.getTimerCount()).toBe(0);
});

describe('without a yes to the microphone', () => {
  it('no socket is opened, though a token was given', async () => {
    requestToken.mockImplementation(async () => {
      withdrawConsent();
      return 'token';
    });
    stream.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeSocket.made).toEqual([]);
    expect(latest()?.phase).toBe('over');
  });

  it('no more sound is sent once the yes is taken back, and the socket is ended', async () => {
    await open();
    await hear(100);
    withdrawConsent();
    await hear(100);

    expect(socket().sounds).toHaveLength(2);
    expect(socket().said).toEqual(['Terminate', 'close']);
  });
});

describe('the timing', () => {
  it('has nothing to tell before there is sound', () => {
    expect(stream.readTiming()).toEqual({
      now: 0,
      level: 0,
      lastVoiceAt: null,
      delayMs: null,
      unheardMs: 0,
    });
  });

  it('tells the level of the last sound, and when there was last a voice', async () => {
    await open();
    await hear(500);
    await hear(300, 0.001);

    expect(stream.readTiming()).toMatchObject({ now: 800, level: 0.001, lastVoiceAt: 500 });
  });

  it('tells how late the newest words came, and not how long ago that was', async () => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Hello', 0, 600]]));
    expect(stream.readTiming().delayMs).toBe(400);
    await hear(3000, 0);

    socket().tell(turn(0, [['Hello.', 0, 610]], true));
    expect(stream.readTiming().delayMs).toBe(400);
    socket().tell(turn(1, [['There', 700, 900]]));
    expect(stream.readTiming().delayMs).toBe(3100);
  });

  it('tells how much voice has no words yet, so that a slow transcript is not a silence', async () => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Hello', 0, 900]]));
    expect(stream.readTiming().unheardMs).toBe(100);
    await hear(2500);
    expect(stream.readTiming().unheardMs).toBe(2600);
    await hear(5000, 0);
    expect(stream.readTiming().unheardMs).toBe(2600);

    socket().tell(
      turn(0, [
        ['Hello', 0, 900],
        ['there', 3000, 3500],
      ]),
    );
    expect(stream.readTiming().unheardMs).toBe(0);
  });

  it('does not take a click in a silence for a voice that has no words yet', async () => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Hello.', 0, 1000]], true));
    await hear(2500, 0);
    await hear(50, 0.05);
    await hear(4000, 0);

    expect(stream.readTiming()).toMatchObject({ lastVoiceAt: 3550, unheardMs: 0 });
  });

  it('does not add up clicks that lie apart', async () => {
    await open();
    for (let click = 0; click < 8; click++) {
      await hear(50);
      await hear(250, 0);
    }

    expect(stream.readTiming()).toMatchObject({ lastVoiceAt: 2150, unheardMs: 0 });
  });

  it('follows speech that starts, stops and starts again', async () => {
    await open();
    await hear(1300);
    socket().tell(turn(0, [['Hello', 0, 1000]]));
    expect(stream.readTiming().unheardMs).toBe(300);
    await hear(2200, 0);
    await hear(50);
    expect(stream.readTiming().unheardMs).toBe(300);
    await hear(450, 0);

    await hear(200);
    expect(stream.readTiming().unheardMs).toBe(300);
    await hear(50);
    expect(stream.readTiming().unheardMs).toBe(3250);
    await hear(1000, 0);
    await hear(50);
    expect(stream.readTiming().unheardMs).toBe(3250);
    await hear(700, 0);
    await hear(500);
    expect(stream.readTiming().unheardMs).toBe(5500);
  });

  it('takes speech with short dips in it for one stretch of speech', async () => {
    await open();
    for (let syllable = 0; syllable < 5; syllable++) {
      await hear(50);
      await hear(200, 0);
    }

    expect(stream.readTiming().unheardMs).toBe(1050);
  });

  it.each([
    [200, 250],
    [250, 0],
  ])('after speech and %i ms of quiet, a click makes it %i ms', async (quiet, unheardMs) => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Hello.', 0, 1000]], true));
    await hear(quiet, 0);
    await hear(50);

    expect(stream.readTiming().unheardMs).toBe(unheardMs);
  });

  it('takes clicks that follow speech closely, one after the other, for more of it', async () => {
    await open();
    await hear(300);
    expect(stream.readTiming().unheardMs).toBe(300);
    for (let click = 0; click < 20; click++) {
      await hear(200, 0);
      await hear(50);
    }

    expect(stream.readTiming().unheardMs).toBe(5300);
  });

  it('takes five short sounds in a silence for speech when they follow each other closely', async () => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Hello.', 0, 1000]], true));
    await hear(13_450, 0);
    for (let tap = 0; tap < 4; tap++) {
      await hear(200, 0);
      await hear(50);
    }
    expect(stream.readTiming().unheardMs).toBe(0);
    await hear(200, 0);
    await hear(50);

    expect(stream.readTiming().unheardMs).toBe(14_700);
  });

  it('tells the delay of a word that is shorter than the end of a known one may move', async () => {
    await open();
    await hear(1000);
    socket().tell(turn(0, [['Did', 0, 800]]));
    expect(stream.readTiming().delayMs).toBe(200);
    await hear(3000, 0);
    socket().tell(
      turn(0, [
        ['Did', 0, 800],
        ['I', 790, 880],
      ]),
    );

    expect(stream.readTiming().delayMs).toBe(3120);
  });

  it('tells the delay of new words after a turn came again with fewer', async () => {
    await open();
    await hear(3000);
    const digits = ['nine', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
    socket().tell(
      turn(
        0,
        digits.map((digit, index) => [digit, index * 300, index * 300 + 200]),
      ),
    );
    expect(stream.readTiming().delayMs).toBe(700);
    socket().tell(turn(0, [['91234567.', 0, 2300]], true));
    expect(stream.readTiming().delayMs).toBe(700);

    await hear(1000);
    await hear(9000, 0);
    socket().tell(
      turn(1, [
        ['After', 3000, 3300],
        ['six', 3350, 3600],
        ['please', 3650, 3900],
      ]),
    );
    expect(stream.readTiming().delayMs).toBe(9100);
  });

  it('tells the delay of a new word that stands where a dropped one stood', async () => {
    await open();
    await hear(1200);
    socket().tell(
      turn(0, [
        ['I', 0, 200],
        ['did', 250, 500],
        ['it', 550, 700],
        ['then', 750, 1000],
      ]),
    );
    expect(stream.readTiming().delayMs).toBe(200);
    socket().tell(
      turn(
        0,
        [
          ['I', 0, 200],
          ['did', 250, 500],
          ['it.', 550, 700],
        ],
        true,
      ),
    );
    expect(stream.readTiming().delayMs).toBe(200);

    await hear(5000, 0);
    socket().tell(turn(1, [['So', 760, 990]]));
    expect(stream.readTiming().delayMs).toBe(5210);
  });

  it('tells the delay of a number that has grown while it was written as one word', async () => {
    await open();
    await hear(2500);
    socket().tell(
      turn(0, [
        ['nine', 0, 400],
        ['one', 500, 900],
        ['two', 1000, 1400],
      ]),
    );
    expect(stream.readTiming().delayMs).toBe(1100);
    await hear(3000, 0);
    socket().tell(turn(0, [['91234.', 0, 2400]], true));

    expect(stream.readTiming().delayMs).toBe(3100);
  });

  it.each<[string, Words, Words[], number, number]>([
    [
      'the last word is dropped and written again',
      [
        ['it', 550, 700],
        ['then', 750, 1000],
      ],
      [
        [['it', 550, 700]],
        [
          ['it', 550, 700],
          ['then.', 750, 1000],
        ],
      ],
      100,
      2600,
    ],
    ['a short last word is moved by 40 ms', [['I', 700, 760]], [[['I.', 740, 800]]], 340, 2800],
    [
      'the turn comes without words, and then with its word again',
      [['Yes', 600, 1000]],
      [[], [['Yes.', 600, 1000]]],
      100,
      2600,
    ],
    [
      'the end of the last word goes back by 300 ms, and forward again',
      [['then', 600, 1000]],
      [[['then', 600, 700]], [['then.', 600, 1000]]],
      100,
      2600,
    ],
  ])('reads a delay that is too long when %s', async (_, first, later, before, after) => {
    await open();
    await hear(1100);
    socket().tell(turn(0, first));
    expect(stream.readTiming().delayMs).toBe(before);
    await hear(2500, 0);
    for (const words of later) {
      expect(stream.readTiming().delayMs).toBe(before);
      socket().tell(turn(0, words));
    }

    expect(stream.readTiming().delayMs).toBe(after);
  });

  it('keeps the delay when the last word is swapped for one that ends 150 ms further on', async () => {
    await open();
    await hear(1100);
    socket().tell(turn(0, [['the', 700, 1000]]));
    expect(stream.readTiming().delayMs).toBe(100);
    await hear(2500, 0);
    socket().tell(turn(0, [['then', 700, 1150]], true));

    expect(textOf()).toBe('then');
    expect(stream.readTiming().delayMs).toBe(100);
  });

  it('goes on between two sounds, and never back', async () => {
    await open();
    await hear(100);
    await vi.advanceTimersByTimeAsync(80);
    expect(stream.readTiming().now).toBe(180);

    stream.hear({ pcm: new ArrayBuffer(1600), level: LOUD });
    expect(stream.readTiming().now).toBe(180);
    await vi.advanceTimersByTimeAsync(50);
    expect(stream.readTiming().now).toBe(200);
  });
});
