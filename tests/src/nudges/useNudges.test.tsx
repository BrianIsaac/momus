import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAction, useMutation } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabelledAnswer } from '../../../harness/fixtures';
import { planDeliveries } from '../../../harness/replay';
import { scoreAnswer, scorePass } from '../../../harness/score';
import { type Counts, NudgeEngine } from '../../../shared/nudge/engine';
import { findQuote } from '../../../shared/nudge/quotes';
import { ruleFor } from '../../../shared/nudge/rules';
import { scriptedJudge } from '../../../shared/nudge/scriptedJudge';
import type { NudgeKind, Part, Said, Word } from '../../../shared/nudge/types';
import { redact } from '../../../shared/redact/redact';
import { useBackendJudge } from '../../../src/nudges/backendJudge';
import {
  type Account,
  type AnswerJudge,
  type HeardAnswer,
  SHOWN_MS,
  useNudges,
} from '../../../src/nudges/useNudges';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { useTranscript } from '../../../src/transcription/useTranscript';
import { FakeNode, plugIn } from '../../fixtures/transcripts/fakeMicrophone';
import { FakeSocket } from '../../fixtures/transcripts/fakeSocket';

/**
 * These tests play answers through all the code of the page: the made-up microphone and socket of unit
 * 7, its transcript, the hook, the engine and the judge that asks the backend. Only the backend itself
 * is made up. `tests/convex/nudges.test.ts` holds its other half.
 */
vi.mock('convex/react', () => ({ useAction: vi.fn(), useMutation: vi.fn() }));
vi.mock('../../../src/errors/sentry', () => ({ reportFailure: vi.fn() }));
vi.mock('../../../shared/redact/redact', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/redact/redact')>();
  return { ...real, redact: vi.fn(real.redact) };
});

const SOUND_MS = 50;
/** The page is also told how loud each part of a sound was, and a part lasts this long. */
const PART_MS = 10;
const ALL_PARTS: readonly Part[] = ['ownPart', 'specifics', 'result'];
const NOTHING: Said = { ownPart: null, specifics: null, result: null };
const CLEAN: Counts = {
  calls: 0,
  error: 0,
  timeout: 0,
  malformed: 0,
  late: 0,
  overSpeech: 0,
  quotesNotFound: 0,
};

/** What was asked of the backend, by name, in order. */
let asked: { name: string; args: Record<string, unknown>; at: number }[];
/** What the backend does, by name. */
let backend: Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
const known = new Map<string, unknown>();

/**
 * Stands in for a function of the backend.
 *
 * @param reference - The function.
 * @returns The same stand-in for the same function, as the real hooks do.
 */
function reach(reference: Parameters<typeof getFunctionName>[0]) {
  const name = getFunctionName(reference);
  const made =
    known.get(name) ??
    (async (args: Record<string, unknown>) => {
      asked.push({ name, args, at: performance.now() });
      return await (backend[name]?.(args) ?? null);
    });
  known.set(name, made);
  return made as never;
}

/**
 * Waits.
 *
 * @param ms - How long.
 */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Makes the backend's judge reply after a while.
 *
 * @param read - What it says of the words it is sent. It may throw.
 * @param takesMs - How long it takes.
 */
function letJudge(read: (heard: string) => Said, takesMs = 300): void {
  backend['nudges:judge'] = async ({ heard }) => {
    await wait(takesMs);
    return read(String(heard));
  };
}

/** Lists the words that were sent to be judged, call by call. */
function judged(): string[] {
  return asked.filter(({ name }) => name === 'nudges:judge').map(({ args }) => String(args.heard));
}

/**
 * Counts how often a function of the backend was called.
 *
 * @param name - The function.
 */
function countCalls(name: string): number {
  return asked.filter((call) => call.name === name).length;
}

/** How loud the words and the noises are, unless it is said. */
const LOUDNESS = 0.2;

/**
 * How the loudness of a sound goes, as a part of the loudest of it, from its age and its length.
 *
 * Three of them have an edge at each end, of 50 ms or a third of the sound. In `ramp` it rises from
 * nothing. In `half` and `third` it is that much less loud than the middle.
 */
const SHAPES = {
  flat: () => 1,
  sine: (age: number, lasts: number) => Math.sin((Math.PI * age) / lasts),
  smooth: (age: number, lasts: number) => Math.sin((Math.PI * age) / lasts) ** 2,
  ramp: (age: number, lasts: number) => Math.min(1, edgeAt(age, lasts)),
  half: (age: number, lasts: number) => (edgeAt(age, lasts) < 1 ? 1 / 2 : 1),
  third: (age: number, lasts: number) => (edgeAt(age, lasts) < 1 ? 1 / 3 : 1),
  fifth: (age: number, lasts: number) => (edgeAt(age, lasts) < 1 ? 1 / 5 : 1),
  // It falls to nothing after its first quarter, or rises from nothing up to its last.
  tail: (age: number, lasts: number) => Math.min(1, (lasts - age) / lasts / 0.75),
  swell: (age: number, lasts: number) => Math.min(1, age / lasts / 0.75),
  // Two of the same with 20 ms of quiet between them, in the time of one.
  twoSines: (age: number, lasts: number): number => inHalf(age, lasts, SHAPES.sine),
  twoSmooth: (age: number, lasts: number): number => inHalf(age, lasts, SHAPES.smooth),
};
type Shape = keyof typeof SHAPES;
const ALL_SHAPES: readonly Shape[] = ['flat', 'sine', 'smooth', 'ramp', 'half', 'third'];

/**
 * Tells how loud a sound is that is made of two, with 20 ms of quiet between them.
 *
 * @param age - How long the sound has lasted by then.
 * @param lasts - How long it lasts in all.
 * @param shape - How the loudness of each of the two goes.
 */
function inHalf(age: number, lasts: number, shape: (age: number, lasts: number) => number): number {
  const half = (lasts - 20) / 2;
  const at = age < half ? age : age - half - 20;
  return at < 0 ? 0 : shape(at, half);
}

/**
 * Tells how far a moment lies into a sound from its nearer end, in edges.
 *
 * @param age - How long the sound has lasted by then.
 * @param lasts - How long it lasts in all.
 */
function edgeAt(age: number, lasts: number): number {
  return Math.min(age, lasts - age) / Math.min(50, lasts / 3);
}

/** A sound of the microphone that is not one of the words. */
interface Noise {
  readonly from: number;
  readonly to: number;
  /** It is flat unless this is given. */
  readonly shape?: Shape;
  readonly loudness?: number;
}

/**
 * Works out how loud it is at a moment.
 *
 * @param loud - When there is something to be heard.
 * @param at - The moment.
 */
function loudnessAt(loud: readonly Noise[], at: number): number {
  return Math.max(
    0,
    ...loud
      .filter(({ from, to }) => at >= from && at < to)
      .map(
        ({ from, to, shape = 'flat', loudness = LOUDNESS }) =>
          loudness * SHAPES[shape](at - from, to - from),
      ),
  );
}

/** Works out the root mean square of some levels. */
function meanOf(levels: readonly number[]): number {
  return Math.sqrt(levels.reduce((sum, level) => sum + level * level, 0) / levels.length);
}

/**
 * Works out the levels of the five parts of 50 ms of sound, as the microphone does: the root mean
 * square of each, so a noise that fills half of a part is less loud there.
 *
 * @param loud - When there is something to be heard.
 * @param from - When the 50 ms begin.
 */
function partsAt(loud: readonly Noise[], from: number): number[] {
  const near = loud.filter((sound) => sound.to > from && sound.from < from + SOUND_MS);
  if (near.length === 0) {
    return [0, 0, 0, 0, 0];
  }
  return Array.from({ length: SOUND_MS / PART_MS }, (_, part) =>
    meanOf(
      Array.from({ length: PART_MS }, (_, ms) =>
        loudnessAt(near, from + part * PART_MS + ms + 0.5),
      ),
    ),
  );
}

/**
 * Works out the level of 50 ms of sound, as the microphone does.
 *
 * @param loud - When there is something to be heard.
 * @param from - When the 50 ms begin.
 */
function levelAt(loud: readonly Noise[], from: number): number {
  return meanOf(partsAt(loud, from));
}

/**
 * Makes the samples of 50 ms of sound, each millisecond of them as loud as it is to be.
 *
 * @param loud - When there is something to be heard.
 * @param from - When the 50 ms begin.
 */
function samplesAt(loud: readonly Noise[], from: number): ArrayBuffer {
  const samples = new Int16Array(SOUND_MS * 16);
  const near = loud.filter((sound) => sound.to > from && sound.from < from + SOUND_MS);
  for (let ms = 0; near.length > 0 && ms < SOUND_MS; ms++) {
    samples.fill(Math.round(32_767 * loudnessAt(near, from + ms + 0.5)), ms * 16, (ms + 1) * 16);
  }
  return samples.buffer;
}

/** The steady noise of a room, which is heard for as long as an answer is played. */
interface Room {
  /**
   * What is in it: a rumble under about 100 Hz, a hum under about 500 Hz, every pitch alike, or a hum of
   * one pitch with a little of every other.
   */
  readonly sounds: 'below 100 Hz' | 'below 500 Hz' | 'white' | 'a hum of 60 Hz' | 'a hum of 30 Hz';
  /** How loud it is, in the measure of `SoundFrame.level`. */
  readonly level: number;
  /** Rooms with different numbers sound alike and are not the same. */
  readonly seed: number;
}

/** How much of each sample of a room goes on into the next, at 16,000 samples a second. */
const ROOMS = { 'below 100 Hz': 0.961, 'below 500 Hz': 0.822, white: 0 };
const HUMS = { 'a hum of 60 Hz': 60, 'a hum of 30 Hz': 30 };

/**
 * Makes a source of numbers from 0 to 1 that gives the same ones for the same seed.
 *
 * @param seed - The seed.
 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * Makes the noise of a room: random samples, spread as a bell curve, of which the slower ones are kept.
 *
 * @param room - The room.
 * @returns A function that gives the next sample.
 */
function enter({ sounds, level, seed }: Room): () => number {
  const random = seeded(seed);
  const draw = (): number =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  if (sounds === 'a hum of 60 Hz' || sounds === 'a hum of 30 Hz') {
    const turn = (2 * Math.PI * HUMS[sounds]) / 16_000;
    let angle = 2 * Math.PI * random();
    return () => {
      angle += turn;
      return level * (0.995 * Math.SQRT2 * Math.sin(angle) + 0.1 * draw());
    };
  }
  const kept = ROOMS[sounds];
  let sample = draw();
  return () => {
    sample = kept * sample + Math.sqrt(1 - kept * kept) * draw();
    return level * sample;
  };
}

/** How high the tones are that go through the code of the audio thread, or that they are bursts of noise. */
type Pitch = number | 'a burst';

/** An answer to play, and how the transcriber hears it. */
interface Play {
  readonly words: readonly Word[];
  readonly until: number;
  readonly noises?: readonly Noise[];
  /** When the transcriber sends its words, and how many of them. */
  readonly deliveries?: readonly { readonly at: number; readonly count: number }[];
  /** With a room, every sound goes through the code of the audio thread as a tone in its noise. */
  readonly room?: Room | undefined;
  readonly pitch?: Pitch | undefined;
}

/**
 * Opens a page that hears one answer.
 *
 * @param asks - What the question asks for.
 * @param ownName - The name of the person, if they gave one.
 */
async function openPage(asks: readonly Part[] = ALL_PARTS, ownName?: string) {
  const { result, unmount } = renderHook(() => {
    const transcript = useTranscript();
    const newJudge = useBackendJudge({
      secret: 'the secret',
      question: 2,
      asks,
      readRedacted: transcript.readRedacted,
      ownName,
    });
    const nudges = useNudges({
      heard: transcript,
      question: { text: 'A question', asks },
      newJudge,
    });
    return { transcript, nudges };
  });
  const page = {
    /** The time on the clock of the answer. It is the sound that was heard. */
    clock: 0,
    unmount,
    transcript: () => result.current.transcript,
    nudges: () => result.current.nudges,
    account: (): Account => result.current.nudges.account,
    /** The sentence on the screen, or null. */
    seen: () => result.current.nudges.nudge?.sentence ?? null,
    act: (work: () => unknown) =>
      act(async () => {
        await work();
      }),
    /** Starts to listen. */
    async start() {
      await act(() => result.current.transcript.start('the secret'));
      await act(async () => FakeSocket.made.at(-1)?.accept());
      page.clock = 0;
    },
    /** Lets time pass without a sound from the microphone. */
    async pass(ms: number) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
    },
    /**
     * Lets one sound of the microphone be heard.
     *
     * @param fineLevels - How loud each part of it is.
     * @param level - How loud all of it is.
     * @param pcm - The sound itself, where it matters.
     */
    async hear(
      fineLevels: readonly number[],
      level = meanOf(fineLevels),
      pcm = new ArrayBuffer(1600),
    ) {
      const data = { pcm, level, fineLevels };
      await act(() => vi.advanceTimersByTimeAsync(SOUND_MS));
      await act(async () => FakeNode.made.at(-1)?.port.onmessage?.({ data }));
      page.clock += SOUND_MS;
    },
    /**
     * Lets most of an answer be heard as one long loud sound, which takes no time. What is played
     * after it is what a test is about.
     *
     * @param words - The words of the answer.
     * @param to - Up to when, on an edge of the sounds.
     */
    async skip(words: readonly Word[], to: number) {
      const data = { pcm: new ArrayBuffer(to * 32), level: LOUDNESS };
      await act(async () => FakeNode.made.at(-1)?.port.onmessage?.({ data }));
      page.clock = to;
      const count = planDeliveries(words).findLast(({ at }) => at <= to)?.count ?? 0;
      await page.tell(words.slice(0, count));
    },
    /**
     * Lets the transcriber send words, all of them in one turn.
     *
     * @param words - Every word so far.
     */
    async tell(words: readonly Word[]) {
      const turn = { type: 'Turn', turn_order: 0, end_of_turn: false, turn_is_formatted: false };
      await act(async () => FakeSocket.made.at(-1)?.tell({ ...turn, words }));
    },
    /**
     * Plays an answer up to a time, sound by sound.
     *
     * @param play - The answer.
     */
    async play({
      words,
      until,
      noises = [],
      deliveries = planDeliveries(words),
      room,
      pitch,
    }: Play) {
      const loud = [...words.map(({ start, end }) => ({ from: start, to: end })), ...noises];
      const waiting = deliveries.filter(({ at }) => at > page.clock);
      const frames = room ? await measureIn(room, loud, page.clock, until, pitch) : [];
      const from = page.clock;
      while (page.clock < until) {
        const frame = frames[(page.clock - from) / SOUND_MS];
        if (frame) {
          await page.hear(frame.fineLevels ?? [], frame.level, frame.pcm);
        } else {
          await page.hear(partsAt(loud, page.clock), undefined, samplesAt(loud, page.clock));
        }
        let count: number | null = null;
        while (waiting[0] && waiting[0].at <= page.clock) {
          count = waiting.shift()?.count ?? null;
        }
        if (count !== null) {
          await page.tell(words.slice(0, count));
        }
      }
    },
    /** Ends the answer, and lets the transcriber say goodbye. */
    async finish() {
      await act(async () => {
        void result.current.transcript.finish();
        FakeSocket.made.at(-1)?.tell({ type: 'Termination' });
      });
    },
  };
  return page;
}

type Page = Awaited<ReturnType<typeof openPage>>;

/** Words that no plain marker of a result is among. */
const TALK = 'then we talked it over and looked at the numbers again'.split(' ');

/**
 * Writes an answer of even words, each 300 ms long and 30 ms from the next, with pauses in it.
 *
 * @param spans - When the person speaks, from and to, in milliseconds.
 */
function talk(...spans: readonly (readonly [number, number])[]): Word[] {
  const words: Word[] = [];
  for (const [from, to] of spans) {
    for (let start = from; start + 300 <= to; start += 330) {
      words.push({ text: TALK[words.length % TALK.length] ?? '', start, end: start + 300 });
    }
  }
  return words;
}

/**
 * Reads when the last word of an answer ends.
 *
 * @param words - The words.
 */
function endOf(words: readonly Word[]): number {
  return words.at(-1)?.end ?? expect.fail('there are no words');
}

/** Lists the kinds of nudges that were shown, with how long after the last word each was decided. */
function listShown(page: Page): [NudgeKind, number][] {
  return page.account().shown.map(({ kind, delayMs }) => [kind, delayMs ?? Number.NaN]);
}

/**
 * Makes the backend quote what a person has marked in a labelled answer, once it has been sent.
 *
 * @param answer - The answer.
 * @returns What it says of the words it is sent.
 */
function readLabels({ words, said, asks }: LabelledAnswer): (heard: string) => Said {
  return (heard) => {
    const sent = heard.split(' ').map((text) => ({ text, start: 0, end: 0 }));
    const quote = (part: Part): string | null => {
      const span = said[part];
      const text = words
        .slice(span?.fromWord ?? 0, (span?.toWord ?? -1) + 1)
        .map((word) => word.text)
        .join(' ');
      return asks.includes(part) && findQuote(sent, text) ? text : null;
    };
    return { ownPart: quote('ownPart'), specifics: quote('specifics'), result: quote('result') };
  };
}

/**
 * Plays a labelled answer to its end, in the form in which the harness scores one.
 *
 * @param answer - The answer.
 */
async function playLabelled(answer: LabelledAnswer) {
  const page = await openPage(answer.asks);
  await page.start();
  await page.play({ words: answer.words, until: answer.answerEndsAt });
  await page.finish();
  await page.pass(3_000);
  const { shown, counts, callTimes } = page.account();
  const firstAt = answer.words[0]?.start ?? 0;
  const nudges = shown.map(({ kind, afterWord, shownAtMs }) => ({
    kind,
    afterWord,
    sentence: ruleFor(kind).sentence,
    shownAt: firstAt + shownAtMs,
  }));
  page.unmount();
  return { answer, nudges, counts, callTimes, reasons: [], shown };
}

beforeEach(() => {
  vi.useFakeTimers();
  plugIn();
  FakeSocket.forget();
  vi.stubGlobal('WebSocket', FakeSocket);
  asked = [];
  backend = { 'transcription:token': async () => 'a token' };
  letJudge(() => NOTHING);
  vi.mocked(useAction).mockImplementation(reach);
  vi.mocked(useMutation).mockImplementation(reach);
  agreeTo({ microphone: true, camera: false });
});

afterEach(() => {
  // Every page that was drawn is kept until then, with all the sound it heard.
  cleanup();
  withdrawConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A sweep plays up to 60 answers, which takes a second or two, and longer on a busy machine. */
const SWEEP_TIMEOUT_MS = 30_000;
/** Every place in 50 ms of the microphone, five milliseconds apart, where a sound is made to begin. */
const STARTS = Array.from({ length: 10 }, (_, index) => index * 5);

/** What the code of the audio thread sends the page. */
interface Frame {
  readonly pcm: ArrayBuffer;
  readonly level: number;
  readonly fineLevels?: readonly number[];
}

/** The part of that code that a browser calls. */
interface Processor {
  process(inputs: readonly (readonly Float32Array[])[]): boolean;
}

let Worklet: (new () => Processor) | null = null;
let sent: Frame[] = [];

/**
 * Plays tones to the code that runs on the audio thread of a browser.
 *
 * @param noises - When they begin and end, how loud they are and how their loudness goes.
 * @param until - How long to listen.
 * @param pitch - How high they are. A burst is the noise of every pitch alike, and always the same one.
 * @param rate - How many samples a second the device gives.
 * @param room - Gives the next sample of what else is heard.
 * @returns What it says of every 50 ms.
 */
async function measure(
  noises: readonly Noise[],
  until: number,
  pitch: Pitch = 440,
  rate = 48_000,
  room = () => 0,
): Promise<Frame[]> {
  const block = 128;
  vi.stubGlobal('sampleRate', rate);
  if (!Worklet) {
    vi.stubGlobal(
      'AudioWorkletProcessor',
      class {
        readonly port = { postMessage: (frame: Frame) => sent.push(frame) };
      },
    );
    vi.stubGlobal('registerProcessor', (_name: string, Made: new () => Processor) => {
      Worklet = Made;
    });
    await import('../../../src/transcription/pcmWorklet');
  }
  const Made = Worklet ?? expect.fail('nothing was registered');
  const made = new Made();
  const burst = enter({ sounds: 'white', level: 1, seed: Math.round(noises[0]?.from ?? 0) });
  sent = [];
  for (let first = 0; first < (until / 1_000) * rate; first += block) {
    const endsAt = ((first + block) / rate) * 1_000;
    const near = noises.filter(({ from, to }) => from < endsAt && to > (first / rate) * 1_000);
    const samples = Float32Array.from({ length: block }, (_, index) => {
      const at = ((first + index) / rate) * 1_000;
      const loudness = near.length > 0 ? loudnessAt(near, at) : 0;
      const wave =
        pitch === 'a burst' ? burst() : Math.SQRT2 * Math.sin((2 * Math.PI * pitch * at) / 1_000);
      return loudness * wave + room();
    });
    made.process([[samples]]);
  }
  return sent;
}

/**
 * Plays tones in the noise of a room to the code of the audio thread.
 *
 * @param room - The room.
 * @param loud - The tones, on the clock of the answer.
 * @param from - From when on to listen.
 * @param until - Up to when.
 * @param pitch - How high the tones are.
 * @returns What it says of every 50 ms.
 */
function measureIn(
  room: Room,
  loud: readonly Noise[],
  from: number,
  until: number,
  pitch: Pitch = 440,
): Promise<Frame[]> {
  const near = loud.filter(({ to }) => to > from).map((noise) => moveBy(noise, -from));
  // The code looks a millisecond ahead, so the last 50 ms come once a little more has been played.
  return measure(near, until - from + 10, pitch, 16_000, enter(room));
}

describe('the made-up microphone of these tests', () => {
  it.each(STARTS)(
    'gives a tone that begins %i ms into a sound the levels that the code of the page measures',
    async (start) => {
      const tone = { from: 100 + start, to: 200 + start };

      const frames = await measure([tone], 410);

      expect(frames).toHaveLength(8);
      for (const [index, { level }] of frames.entries()) {
        expect(Math.abs(level - levelAt([tone], index * SOUND_MS))).toBeLessThan(0.02);
      }
    },
  );

  it.each(ALL_SHAPES)(
    'gives a %s sound the levels of 10 ms that the code of the page measures',
    async (shape) => {
      for (const start of STARTS) {
        const noise = { from: 100 + start, to: 250 + start, shape };

        const frames = await measure([noise], 410);

        const wanted = frames.flatMap((_, index) => partsAt([noise], index * SOUND_MS));
        const levels = frames.flatMap(({ fineLevels = [] }) => fineLevels);
        expect(levels).toHaveLength(40);
        for (const [index, level] of levels.entries()) {
          expect(Math.abs(level - (wanted[index] ?? Number.NaN))).toBeLessThan(0.03);
        }
      }
    },
  );
});

describe('the ten labelled answers', () => {
  const folder = 'tests/fixtures/nudges';
  const written = readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name): LabelledAnswer => JSON.parse(readFileSync(`${folder}/${name}`, 'utf8')))
    .filter(({ origin }) => origin === 'written');

  it.each(written.map((answer) => [answer.id, answer] as const))(
    'show in %s what a person says it earns, in time, and nothing else',
    async (_id, answer) => {
      letJudge(readLabels(answer));

      const { nudges, shown, ...rest } = await playLabelled(answer);

      const score = scoreAnswer({ ...rest, nudges });
      expect(score).toMatchObject({ falseNudges: [], late: [], missed: [] });
      expect(score.hits).toHaveLength(answer.expected.length);
      for (const { delayMs } of shown) {
        expect(delayMs).toBeGreaterThanOrEqual(1_200);
        expect(delayMs).toBeLessThanOrEqual(1_300);
      }
    },
  );

  it('get their nudges as long after the last word as before a sound was heard to 10 ms', async () => {
    const delays: string[] = [];
    for (const answer of written) {
      letJudge(readLabels(answer));
      const { shown } = await playLabelled(answer);
      delays.push(...shown.map(({ kind, delayMs }) => `${answer.id}: ${kind} ${delayMs}`));
    }

    expect(delays).toEqual([
      '06-stalls-before-the-result: missing_result 1278',
      '07-ends-without-a-result: missing_result 1254',
      '08-only-ever-we: missing_own_part 1270',
      '09-vague-then-rambling: missing_specifics 1250',
      '09-vague-then-rambling: wrap_up 1280',
      '10-good-then-wanders-off: wrap_up 1264',
    ]);
  });

  it('meet every line of the pass mark together, for 15 calls', async () => {
    const replays = [];
    for (const answer of written) {
      letJudge(readLabels(answer));
      replays.push(await playLabelled(answer));
    }

    const pass = scorePass(replays);

    expect(pass).toMatchObject({ passed: true, hits: 6, missed: 0, falseNudges: 0, lost: 0 });
    // At exactly 900 ms the page can ask before the next microphone frame.
    // Answers 09 and 10 each have one such breath that the harness already hears end.
    expect(pass.counts).toEqual({ ...CLEAN, calls: 15 });
  });

  it('fail on missed nudges when the judge says that all has been said: one of six may be missed', async () => {
    const replays = [];
    for (const answer of written) {
      letJudge((heard) => {
        const text = heard.split(' ').slice(-3).join(' ');
        return { ownPart: text, specifics: text, result: text };
      });
      replays.push(await playLabelled(answer));
    }

    const pass = scorePass(replays);

    expect(pass.passed).toBe(false);
    expect(pass.lines.filter(({ met }) => !met).map(({ text }) => text)).toEqual([
      'at most 1 missed',
    ]);
  });
});

/** One answer of 44 seconds without a pause, after which every missing part may be asked for. */
const LONG = talk([600, 44_000]);
const STALL = endOf(LONG);
const OWN_PART = 'Say what you did yourself.';
const WRAP_UP = 'Time to finish: land it in one sentence.';

/**
 * Plays the long answer and the silence after it.
 *
 * @param silence - How long the silence lasts, and what is heard in it, from the end of the last word.
 */
async function playStall({ lasts = 4_000, noises = [] as Noise[] } = {}): Promise<Page> {
  const page = await openPage();
  await page.start();
  await page.play({
    words: LONG,
    until: STALL + lasts,
    noises: noises.map((noise) => moveBy(noise, STALL)),
  });
  return page;
}

/**
 * Moves a noise.
 *
 * @param noise - The noise.
 * @param ms - How much later it comes.
 */
function moveBy(noise: Noise, ms: number): Noise {
  return { ...noise, from: noise.from + ms, to: noise.to + ms };
}

/** The shortest answer at which a nudge can come. It is played often, so it is short. */
const BRIEF = talk([600, 25_700]);

/** What came of one silence with noises in it. */
interface Outcome {
  /** How long after the last word the nudge was in the page, or null when none came. */
  readonly delayMs: number | null;
  /** How long after the last word each call to the judge was made. */
  readonly calledAt: readonly number[];
  readonly counts: Counts;
}

/** Where an answer ends, whom it asks and where it is given. */
interface About {
  readonly shift?: number;
  readonly takesMs?: number;
  readonly lag?: number;
  readonly room?: Room;
  readonly pitch?: Pitch;
}

/**
 * Plays the shortest answer and a silence with noises in it, and tells what came of it.
 *
 * @param noises - What is heard in the silence, from the end of the last word.
 * @param options.shift - How far into 50 ms of the microphone the last word ends.
 * @param options.takesMs - How long the judge takes.
 * @param options.lag - How long after a sound of the microphone comes the page looks at the time, which
 *   it does every 25 ms. In a browser the two do not keep step.
 * @param options.room - The room, when it is not a silent one.
 * @param options.pitch - How high the tones in a room are.
 */
async function hearNoises(
  noises: readonly Noise[],
  { shift = 0, takesMs = 300, lag = 0, room, pitch }: About = {},
): Promise<Outcome> {
  letJudge(() => NOTHING, takesMs);
  const words = BRIEF.map(({ text, start, end }) => ({
    text,
    start: start + shift,
    end: end + shift,
  }));
  const endsAt = endOf(words);
  const page = await openPage();
  asked = [];
  await page.start();
  await page.pass((25 - lag) % 25);
  const skipped = Math.floor((endsAt - 400) / SOUND_MS) * SOUND_MS;
  const startedAt = performance.now() - skipped;
  await page.skip(words, skipped);
  await page.play({
    words,
    until: endsAt + Math.max(2_500, takesMs + 1_800),
    noises: noises.map((noise) => moveBy(noise, endsAt)),
    room,
    pitch,
  });
  const { shown, counts } = page.account();
  page.unmount();
  const calls = asked.filter(({ name }) => name === 'nudges:judge');
  return {
    delayMs: shown[0]?.delayMs ?? null,
    calledAt: calls.map(({ at }) => at - startedAt - endsAt),
    counts,
  };
}

/** A room in which there is nothing to be heard. Sounds in it go through the code of the audio thread. */
const SILENT_ROOM: Room = { sounds: 'white', level: 0, seed: 0 };

/**
 * Gives one of the two ways in which an answer can lie in the 50 ms of the microphone: a last word that
 * ends on an edge of them and a page that keeps step with them, and neither.
 *
 * @param count - Which one. They take turns.
 */
function placeOf(count: number): { readonly shift: number; readonly lag: number } {
  return count % 2 === 0 ? { shift: 0, lag: 0 } : { shift: 20, lag: 12 };
}

/**
 * Plays noises at each of the ten places in 50 ms of the microphone where they can begin: with a last
 * word that ends on an edge of those 50 ms and a page that keeps step with them, and with neither.
 *
 * @param noises - The noises, from the end of the last word, for the first of these places.
 * @param options.takesMs - How long the judge takes.
 * @param options.about - Where the last word ends and when the page looks, in place of these two.
 */
async function sweep(
  noises: readonly Noise[],
  { takesMs, about }: { takesMs?: number; about?: { shift: number; lag: number } } = {},
): Promise<(Outcome & { readonly place: string })[]> {
  const outcomes: (Outcome & { readonly place: string })[] = [];
  const both = [
    { shift: 0, lag: 0 },
    { shift: 20, lag: 12 },
  ];
  for (const { shift, lag } of about ? [about] : both) {
    for (const start of STARTS) {
      const moved = noises.map((noise) => moveBy(noise, start));
      const place = `${moved.map(({ from }) => from).join(' and ')} ms after a word that ends at ${shift}`;
      outcomes.push({ place, ...(await hearNoises(moved, { shift, lag, takesMs })) });
    }
  }
  return outcomes;
}

/**
 * Lists where noises lost the nudge, or had it come outside the times it may.
 *
 * @param outcomes - What came of them.
 */
function listLost(outcomes: readonly (Outcome & { readonly place: string })[]): string[] {
  return outcomes
    .filter(({ delayMs }) => delayMs === null || delayMs < 1_200 || delayMs > 3_400)
    .map(({ place, delayMs }) => `${place}: ${delayMs}`);
}

/**
 * Lists the starts in 50 ms at which noises lose the nudge.
 *
 * @param noises - The noises, from the end of the last word, for the first start.
 */
async function listLostStarts(noises: readonly Noise[]): Promise<number[]> {
  const lost: number[] = [];
  for (const start of STARTS) {
    const { delayMs } = await hearNoises(noises.map((noise) => moveBy(noise, start)));
    if (delayMs === null) {
      lost.push(start);
    }
  }
  return lost;
}

/**
 * Lists where a nudge came all the same, or where none could, because the judge was never asked.
 *
 * @param outcomes - What came of the noises.
 */
function listShownOver(outcomes: readonly (Outcome & { readonly place: string })[]): string[] {
  return outcomes
    .filter(({ delayMs, calledAt }) => delayMs !== null || calledAt.length === 0)
    .map(({ place, delayMs, calledAt }) => `${place}: ${delayMs}, ${calledAt.length} calls`);
}

describe('a nudge', () => {
  it('comes when the silence has lasted 1.2 seconds, and stays for six', async () => {
    const page = await openPage();
    await page.start();
    await page.play({ words: LONG, until: STALL + 1_150 });
    expect(page.seen()).toBeNull();
    await page.play({ words: LONG, until: STALL + 1_300 });
    expect(page.seen()).toBe(OWN_PART);
    const [first] = page.account().shown;

    expect(SHOWN_MS).toBe(6_000);
    await page.pass(SHOWN_MS - 150);
    expect(page.seen()).toBe(OWN_PART);
    await page.pass(150);

    expect(page.seen()).toBeNull();
    expect(first).toMatchObject({ kind: 'missing_own_part', afterWord: LONG.length - 1 });
    expect(first?.shownAtMs).toBe(STALL - 600 + (first?.delayMs ?? 0));
  });

  it('goes when the answer is ended', async () => {
    const page = await playStall({ lasts: 2_000 });
    expect(page.seen()).toBe(OWN_PART);

    await page.act(() => {
      void page.transcript().finish();
    });

    expect(page.transcript().phase).toBe('ending');
    expect(page.seen()).toBeNull();
  });

  it('does not come over the words of somebody who has gone on, and is counted', async () => {
    const page = await openPage();
    letJudge(() => NOTHING, 900);
    await page.start();
    const more = [0, 1, 2, 3].map((index) => ({
      text: 'so',
      start: STALL + 1_250 + index * 80,
      end: STALL + 1_310 + index * 80,
    }));
    const words = [...LONG, ...more];
    const deliveries = [...planDeliveries(LONG), { at: STALL + 1_650, count: words.length }];
    await page.play({ words, until: STALL + 1_900, deliveries });

    expect(page.account()).toMatchObject({
      shown: [],
      counts: { ...CLEAN, calls: 1, overSpeech: 1 },
    });
  });

  it.each([1_160, 1_180, 1_199])(
    'does not come when the person goes on %i ms after the last word, which is heard a moment later',
    async (gap) => {
      const words = [...LONG, ...talk([STALL + gap, STALL + gap + 1_000])];
      const page = await openPage();
      await page.start();
      await page.play({ words, until: STALL + 2_000 });

      expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1 } });
    },
  );

  it('that the browser would draw after the reply deadline is never seen, and counts as late', async () => {
    letJudge(() => NOTHING, 2_400);
    const page = await openPage();
    await page.start();
    await page.play({ words: LONG, until: STALL + 3_100 });
    // Decided at about 3.35 seconds, and drawn when all of this time has passed.
    await page.pass(400);

    expect(page.seen()).toBeNull();
    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1, late: 1 } });
  });

  it('is dropped and counted when the reply comes after the reply deadline', async () => {
    letJudge(() => NOTHING, 2_600);
    const page = await playStall();

    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1, late: 1 } });
  });
});

describe('somebody who stops after 25 seconds without the result', () => {
  const SHORT = talk([600, 25_600]);
  const STOP = endOf(SHORT);
  const RESULT = 'You have not said the result yet.';

  /**
   * Plays the short answer and the silence after it.
   *
   * @param lasts - How long the silence lasts.
   * @param noise - What is heard in it, from the end of the last word.
   */
  async function playStop(lasts: number, noise?: Noise): Promise<Page> {
    const page = await openPage(['result']);
    await page.start();
    const noises = noise ? [moveBy(noise, STOP)] : [];
    await page.play({ words: SHORT, until: STOP + lasts, noises });
    return page;
  }

  it('keeps a checked question through a click and clears it on a correction', async () => {
    backend['nudges:open'] = async () => 'stop';
    const draft = 'What happened to the numbers?';
    letJudge(() => ({ ...NOTHING, draft }));
    const page = await playStop(5_500, { from: 3_000, to: 3_050 });
    expect(page.seen()).toBe(draft);
    await page.tell(
      SHORT.map((word) => (word.text === 'numbers' ? { ...word, text: 'charts' } : word)),
    );
    expect(page.seen()).toBeNull();
    expect(countCalls('nudges:judge')).toBe(1);
  });

  it('sees the line once five seconds have passed and the judge has replied, for six seconds', async () => {
    const page = await playStop(5_000);
    expect(page.seen()).toBeNull();
    await page.play({ words: SHORT, until: STOP + 5_500 });
    expect(page.seen()).toBe(RESULT);
    await page.pass(SHOWN_MS);

    expect(page.seen()).toBeNull();
    expect(page.account()).toMatchObject({
      shown: [{ kind: 'missing_result', afterWord: SHORT.length - 1 }],
      counts: { ...CLEAN, calls: 1 },
    });
  });

  it.each([
    ['a cough that is no word', 400, 1],
    ['more than two seconds of speech that no words have come for', 2_500, 0],
  ])('with %s late in the silence, %i ms long, sees %i line', async (_, long, count) => {
    const page = await playStop(2_500 + long + 5_500, { from: 2_500, to: 2_500 + long });

    expect(page.transcript().readTiming().unheardMs).toBeGreaterThan(2_000);
    expect(page.account().shown).toHaveLength(count);
  });

  it('sees it also when the last words came more than two seconds late', async () => {
    const page = await openPage(['result']);
    await page.start();
    const deliveries = [
      { at: STOP - 5_000, count: SHORT.length - 18 },
      { at: STOP + 2_100, count: SHORT.length },
    ];
    await page.play({ words: SHORT, until: STOP + 5_500, deliveries });

    expect(page.transcript().readTiming().delayMs).toBeGreaterThan(2_000);
    expect(page.seen()).toBe(RESULT);
  });

  it('sees nothing after a few words that a lost connection has kept back', async () => {
    const page = await playStop(1_000);
    await page.act(() => FakeSocket.made[0]?.drop());
    const noises = [{ from: STOP + 2_500, to: STOP + 2_900 }];
    await page.play({ words: SHORT, until: STOP + 9_000, noises, deliveries: [] });

    expect(page.transcript().phase).toBe('reconnecting');
    expect(page.account()).toMatchObject({ shown: [], counts: CLEAN });
  });

  it('never sees a line that the browser would draw more than a second late', async () => {
    const page = await playStop(5_200);
    await page.pass(1_600);

    expect(page.seen()).toBeNull();
    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1, late: 1 } });
  });
});

describe('a click in the silence', () => {
  const offsets = Array.from({ length: 23 }, (_, index) => index * 50);

  it.each(offsets)('of 50 ms, %i ms after the last word, costs no nudge', async (from) => {
    const page = await playStall({ noises: [{ from, to: from + 50 }] });

    const [[kind, delay] = [], ...others] = listShown(page);
    expect([kind, others]).toEqual(['missing_own_part', []]);
    expect(delay).toBeGreaterThanOrEqual(1_200);
    expect(delay).toBeLessThanOrEqual(1_550);
    expect(countCalls('nudges:judge')).toBe(1);
  });

  it.each(offsets)('of 60 ms, %i ms after the last word, costs no nudge', async (from) => {
    const page = await playStall({ noises: [{ from, to: from + 60 }] });

    expect(listShown(page).map(([kind]) => kind)).toEqual(['missing_own_part']);
    expect(countCalls('nudges:judge')).toBe(1);
  });

  it('costs none when there are two of them, 300 ms apart', async () => {
    const noises = [300, 650].map((from) => ({ from, to: from + 50 }));
    const page = await playStall({ noises });

    expect(listShown(page).map(([kind]) => kind)).toEqual(['missing_own_part']);
  });
});

it('gives a nudge without waiting for a click that begins after it was due', async () => {
  const about = { lag: 12 };
  const { delayMs } = await hearNoises([], about);

  expect((await hearNoises([{ from: 1_205, to: 1_235 }], about)).delayMs).toBe(delayMs);
  expect((await hearNoises([{ from: 1_190, to: 1_235 }], about)).delayMs).toBeGreaterThan(1_400);
});

describe('one short sound in the silence, wherever in 50 ms of the microphone it begins', {
  timeout: SWEEP_TIMEOUT_MS,
}, () => {
  it.each(
    ALL_SHAPES.flatMap((shape) =>
      [5, 10, 20, 30, 40, 50, 60].map((lasts) => [shape, lasts] as const),
    ),
  )('costs no nudge when it is %s and lasts %i ms', async (shape, lasts) => {
    for (const from of [300, 600, 1_000]) {
      const outcomes = await sweep([{ from, to: from + lasts, shape }]);

      expect(listLost(outcomes)).toEqual([]);
    }
  });

  it.each([310, 610, 810, 910, 1_010, 1_060])(
    'costs no nudge when it lasts 60 ms and begins %i ms after the last word',
    async (from) => {
      const { delayMs, counts } = await hearNoises([{ from, to: from + 60 }]);

      expect(delayMs).toBeGreaterThanOrEqual(1_200);
      expect(delayMs).toBeLessThanOrEqual(1_550);
      expect(counts).toEqual({ ...CLEAN, calls: 1 });
    },
  );

  it.each([80, 90, 100, 110, 120, 130, 140, 150, 200, 250, 300])(
    'is a voice when it lasts %i ms, and no nudge comes over it',
    async (lasts) => {
      for (const from of [850, 1_150]) {
        const outcomes = await sweep([{ from, to: from + lasts }]);

        // An early voice can now prevent even the request.
        expect(outcomes.filter(({ delayMs }) => delayMs !== null)).toEqual([]);
        if (from >= 900) {
          expect(outcomes.every(({ calledAt }) => calledAt.length === 1)).toBe(true);
        }
      }
    },
  );

  it.each([
    ['flat', 60, 'a click', true],
    ['third', 60, 'a click', true],
    ['flat', 80, 'a voice', false],
    ['third', 110, 'a voice', false],
    ['smooth', 110, 'a voice', false],
    ['half', 150, 'a voice', false],
    ['third', 150, 'a voice', false],
    ['sine', 150, 'a voice', false],
    ['smooth', 150, 'a voice', false],
    ['smooth', 200, 'a voice', false],
  ] as const)(
    'that is %s and lasts %i ms is %s also by the levels that the code of the page measures',
    async (shape, lasts, _, comes) => {
      for (const pitch of [120, 440]) {
        for (const start of STARTS) {
          const from = 900 + start;
          const frames = await measure([{ from, to: from + lasts, shape }], 2_600, pitch);
          const page = await playStall({ lasts: 0 });
          for (const [index, { level, fineLevels = [] }] of frames.entries()) {
            await page.hear(fineLevels, level);
            if (index === 5) {
              await page.tell(LONG);
            }
          }

          const { shown, counts } = page.account();
          expect([start, shown.length, counts.calls]).toEqual([start, comes ? 1 : 0, 1]);
          page.unmount();
        }
      }
    },
  );
});

describe('a short word, wherever in 50 ms of the microphone it begins', {
  timeout: SWEEP_TIMEOUT_MS,
}, () => {
  it.each(
    ALL_SHAPES.flatMap((shape) =>
      [110, 120, 150, 180, 200, 250, 300].map((lasts) => [shape, lasts] as const),
    ),
  )('gets no nudge over it when it is %s and lasts %i ms', async (shape, lasts) => {
    for (const from of [800, 900, 1_000]) {
      const outcomes = await sweep([{ from, to: from + lasts, shape }]);

      // An early voice can now prevent even the request.
      expect(outcomes.filter(({ delayMs }) => delayMs !== null)).toEqual([]);
      if (from >= 900) {
        expect(outcomes.every(({ calledAt }) => calledAt.length === 1)).toBe(true);
      }
    }
  });

  it.each([
    ['smooth', 110, 0.1],
    ['smooth', 120, 0.05],
    ['sine', 110, 0.03],
    ['ramp', 110, 0.03],
    ['third', 110, 0.05],
  ] as const)(
    'gets no nudge over it when it is %s, lasts %i ms and is no louder than %f',
    async (shape, lasts, loudness) => {
      const outcomes = await sweep([{ from: 900, to: 900 + lasts, shape, loudness }]);

      expect(listShownOver(outcomes)).toEqual([]);
    },
  );

  it.each(
    (Object.keys(SHAPES) as Shape[]).flatMap((shape) =>
      // The edges of `fifth` would lie on the level of 0.01 itself, where it is chance what is heard.
      [shape === 'fifth' ? 0.055 : 0.05, 0.1, 0.3, 0.6].map(
        (loudness) => [shape, loudness] as const,
      ),
    ),
  )(
    'gets none over it when it is %s and up to %f loud, if 80 ms of it are as loud as 0.01 and it was that loud before the nudge was due',
    async (shape, loudness) => {
      let held = 0;
      const over: string[] = [];
      for (const lasts of [90, 100, 110, 120, 130, 150, 200, 300]) {
        const ages = Array.from({ length: lasts * 4 }, (_, index) => (index + 0.5) / 4);
        const loud = ages.filter((age) => loudness * SHAPES[shape](age, lasts) >= 0.01);
        const [first = Number.NaN] = loud;
        for (const [index, start] of [...STARTS, ...STARTS].entries()) {
          const from = (index < 10 ? 900 : 1_150) + start;
          // 10 ms of it have to be over by then, or it cannot have been heard.
          if (loud.length < 80 * 4 || from + first > 1_190) {
            continue;
          }
          held++;
          const word = { from, to: from + lasts, shape, loudness };
          const { delayMs } = await hearNoises([word], placeOf(index));
          if (delayMs !== null && delayMs < from + (loud.at(-1) ?? lasts) + 1_200) {
            over.push(`${lasts} ms at ${from}: ${delayMs}`);
          }
        }
      }

      expect(over).toEqual([]);
      expect(held).toBeGreaterThanOrEqual(40);
    },
  );

  it('gets no nudge over it when it is two short sounds with a gap between them', async () => {
    // As in "it" or "but": a vowel, the mouth closed for a moment, and the end of the word.
    for (const gap of [50, 60, 80, 100]) {
      const outcomes = await sweep([
        { from: 900, to: 970, shape: 'ramp' },
        { from: 970 + gap, to: 1_000 + gap },
      ]);

      expect(listShownOver(outcomes)).toEqual([]);
    }
  });
});

describe('short sounds that follow each other closely, wherever in 50 ms of the microphone they begin', {
  timeout: SWEEP_TIMEOUT_MS,
}, () => {
  /**
   * Writes sounds of the same length.
   *
   * @param lasts - How long each lasts.
   * @param starts - When they begin.
   */
  const sounds = (lasts: number, ...starts: readonly number[]): Noise[] =>
    starts.map((from) => ({ from, to: from + lasts }));

  it.each([
    [5, 55],
    [20, 70],
    [20, 80],
    [20, 100],
    [20, 120],
    [20, 150],
    [20, 200],
    [60, 280],
  ])(
    'cost no nudge when there are two of %i ms, the second %i ms after the first',
    async (lasts, apart) => {
      for (const from of [250, 1_000]) {
        const outcomes = await sweep(sounds(lasts, from, from + apart));

        expect(listLost(outcomes)).toEqual([]);
      }
    },
  );

  it.each([800, 1_000])(
    'cost no nudge when there are two of 20 ms, 100 ms apart, the first %i ms after the last word',
    async (from) => {
      const { delayMs } = await hearNoises(sounds(20, from, from + 100));

      expect(delayMs).not.toBeNull();
    },
  );

  it.each([
    [40, 100],
    [40, 240],
    [50, 150],
    [60, 110],
    [60, 260],
  ])(
    'are a voice when there are two of %i ms, the second %i ms after the first',
    async (lasts, apart) => {
      const outcomes = await sweep(sounds(lasts, 900, 900 + apart));

      expect(listShownOver(outcomes)).toEqual([]);
    },
  );

  it.each([
    [20, 70],
    [20, 100],
    [20, 150],
    [20, 200],
    [50, 150],
    [60, 260],
  ])(
    'are a voice when there are three of %i ms, each %i ms after the one before',
    async (lasts, apart) => {
      for (const from of [850, 1_000]) {
        const outcomes = await sweep(sounds(lasts, from, from + apart, from + 2 * apart));

        expect(listShownOver(outcomes)).toEqual([]);
      }
    },
  );

  it('cost no nudge when there are three of 20 ms with 300 ms of quiet between them', async () => {
    const outcomes = await sweep(sounds(20, 300, 620, 940));

    expect(listLost(outcomes)).toEqual([]);
  });

  /** Every row of two or three sounds, by how long each lasts and how long it is quiet between two. */
  const rows = [2, 3].flatMap((count) =>
    [5, 20, 60, 100].flatMap((lasts) =>
      [50, 100, 150, 200, 220, 230, 250, 270, 300, 400, 500].map((quiet) => {
        const isRow = quiet <= 200;
        const isVoice = lasts >= 80 || (isRow && (count === 3 || lasts * count >= 80));
        return { count, lasts, quiet, isVoice };
      }),
    ),
  );

  it.each(rows.filter(({ isVoice }) => !isVoice))(
    'are clicks and cost no nudge: $count of $lasts ms with $quiet ms of quiet between them',
    async ({ count, lasts, quiet }) => {
      for (const from of [300, 900]) {
        const starts = Array.from({ length: count }, (_, index) => from + index * (lasts + quiet));

        expect(listLost(await sweep(sounds(lasts, ...starts)))).toEqual([]);
      }
    },
  );

  it.each(rows.filter(({ isVoice }) => isVoice))(
    'are a voice and get no nudge over them: $count of $lasts ms with $quiet ms of quiet between them',
    async ({ count, lasts, quiet }) => {
      const starts = Array.from({ length: count }, (_, index) => 900 + index * (lasts + quiet));

      expect(listShownOver(await sweep(sounds(lasts, ...starts)))).toEqual([]);
    },
  );

  it('are a voice when a longer one follows a short one, which counts from the start of the first', async () => {
    const outcomes = await sweep([
      { from: 1_000, to: 1_030 },
      { from: 1_160, to: 1_400 },
    ]);

    expect(listShownOver(outcomes)).toEqual([]);
  });
});

describe('the quiet between two sounds, to the millisecond', { timeout: SWEEP_TIMEOUT_MS }, () => {
  const rows = [
    [2, 40],
    [2, 60],
    [3, 20],
    [3, 40],
    [3, 60],
  ] as const;

  /**
   * Plays a row of sounds at every millisecond of ten, through the code of the audio thread.
   *
   * @param count - How many sounds.
   * @param lasts - How long each lasts.
   * @param quiet - How long it is quiet between two.
   * @param sound - How loud they are and how high, when it is not the usual, how each begins softly
   *   before it and dies away after it, in the quiet, and at how many milliseconds it is played.
   */
  async function playRow(
    count: number,
    lasts: number,
    quiet: number,
    {
      loudness = LOUDNESS,
      pitch,
      room = SILENT_ROOM,
      begin,
      end,
      starts = 10,
    }: {
      loudness?: number;
      pitch?: Pitch;
      room?: Room;
      begin?: { readonly loudness: number; readonly lasts: number } | undefined;
      end?: { readonly loudness: number; readonly lasts: number };
      starts?: number;
    } = {},
  ) {
    const outcomes: (Outcome & { readonly place: string })[] = [];
    for (let start = 0; start < starts; start++) {
      const row = Array.from({ length: count }, (_, index): Noise[] => {
        const from = 900 + start + index * (lasts + quiet);
        const to = from + lasts;
        return [
          ...(begin ? [{ from: from - begin.lasts, to: from, loudness: begin.loudness }] : []),
          { from, to, loudness },
          ...(end ? [{ from: to, to: to + end.lasts, loudness: end.loudness }] : []),
        ];
      }).flat();
      const about = { ...placeOf(start), room, ...(pitch && { pitch }) };
      const outcome = await hearNoises(row, about);
      outcomes.push({ place: `${row[0]?.from} ms after the last word`, ...outcome });
    }
    return outcomes;
  }

  it.each(rows.flatMap((row) => [190, 200].map((quiet) => [...row, quiet] as const)))(
    'puts them in one row, so that %i of %i ms with %i ms of it get no nudge over them at any start',
    async (count, lasts, quiet) => {
      expect(listShownOver(await playRow(count, lasts, quiet))).toEqual([]);
    },
  );

  it.each(rows.flatMap((row) => [205, 210, 215, 250].map((quiet) => [...row, quiet] as const)))(
    'keeps them apart, so that %i of %i ms with %i ms of it cost no nudge at any start',
    async (count, lasts, quiet) => {
      expect(listLost(await playRow(count, lasts, quiet))).toEqual([]);
    },
  );

  /** Sounds that are little louder than a voice has to be, so that they dip under that inside. */
  const faint = [
    [2, 60, 100, 0.02],
    [2, 60, 150, 0.015],
    [3, 40, 150, 0.015],
    [3, 40, 200, 0.02],
    [2, 60, 80, 0.02],
    [2, 60, 'a burst', 0.015],
  ] as const;

  const short = faint.flatMap((row) => [190, 195, 200].map((quiet) => [...row, quiet] as const));

  // The one that is left out is the known limit below.
  it.each(short.filter((row) => row.join() !== '3,40,150,0.015,190'))(
    'puts faint ones in one row, so that %i of %i ms at %s Hz and %f with %i ms of it get no nudge over them at any start',
    async (count, lasts, pitch, loudness, quiet) => {
      expect(listShownOver(await playRow(count, lasts, quiet, { pitch, loudness }))).toEqual([]);
    },
  );

  it.each(faint.flatMap((row) => [205, 215].map((quiet) => [...row, quiet] as const)))(
    'keeps faint ones apart, so that %i of %i ms at %s Hz and %f with %i ms of it cost no nudge at any start',
    async (count, lasts, pitch, loudness, quiet) => {
      expect(listLost(await playRow(count, lasts, quiet, { pitch, loudness }))).toEqual([]);
    },
  );

  /** Faint sounds, and how each dies away: how loud, how high, how loud its end is and how long. */
  const fading = [
    [0.02, 440, 0.006, 40],
    [0.015, 440, 0.006, 40],
    [0.04, 440, 0.006, 40],
    [0.02, 440, 0.008, 30],
    [0.02, 440, 0.004, 80],
    [0.02, 150, 0.006, 40],
  ] as const;

  it.each(fading.flatMap((row) => [210, 230, 250, 280].map((quiet) => [...row, quiet] as const)))(
    'keeps faint ones apart that die away, so that two of 60 ms at %f and %i Hz, each with a soft end at %f of %i ms, and %i ms from one to the next cost no nudge at any start',
    async (loudness, pitch, softly, lasts, quiet) => {
      const sound = { loudness, pitch, end: { loudness: softly, lasts }, starts: 20 };

      expect(listLost(await playRow(2, 60, quiet, sound))).toEqual([]);
    },
  );

  it.each([
    [440, 0.02, 0.004, 200],
    [440, 0.02, 0.006, 200],
    [440, 0.02, 0.008, 150],
    ['a burst', 0.02, 0.006, 200],
  ] as const)(
    'keeps faint ones apart whose soft end is longer, so that two of 60 ms at %s Hz and %f, each with one at %f of %i ms, and 210 or 280 ms from one to the next cost no nudge at any start',
    async (pitch, loudness, softly, lasts) => {
      const sound = { loudness, pitch, end: { loudness: softly, lasts }, starts: 20 };

      expect(listLost(await playRow(2, 60, 210, sound))).toEqual([]);
      expect(listLost(await playRow(2, 60, 280, sound))).toEqual([]);
    },
  );

  it.each([40, 60])(
    'puts three faint ones of %i ms with soft ends in one row with 200 ms from one to the next, and keeps them apart with 210',
    async (lasts) => {
      const sound = { pitch: 440, loudness: 0.02, end: { loudness: 0.006, lasts: 40 }, starts: 20 };

      expect(listShownOver(await playRow(3, lasts, 200, sound))).toEqual([]);
      expect(listLost(await playRow(3, lasts, 210, sound))).toEqual([]);
    },
  );

  it.each([0.002, 0.004])(
    'keeps two faint ones with soft ends apart in white noise at %f, with 210 ms from one to the next',
    async (level) => {
      const room = { sounds: 'white', level, seed: 1 } as const;
      const end = { loudness: 0.006, lasts: 40 };
      const sound = { pitch: 440, loudness: 0.02, end, room, starts: 20 };

      expect(listLost(await playRow(2, 60, 210, sound))).toEqual([]);
    },
  );

  it('puts two of a very low tone in one row, whose dips are longer, with 200 ms of it', async () => {
    const sound = { pitch: 50, loudness: 0.015, starts: 20 };

    expect(listShownOver(await playRow(2, 60, 200, sound))).toEqual([]);
  });

  it.each([
    [210, 6],
    [230, 0],
  ])(
    'has a known limit: two faint ones of 60 ms at 150 Hz and 0.015, each with a soft end at 0.008 of 150 ms that is as loud as a voice for single milliseconds, and %i ms from one to the next cost the nudge at %i starts of 20',
    async (quiet, lost) => {
      const end = { loudness: 0.008, lasts: 150 };
      const sound = { pitch: 150, loudness: 0.015, end, starts: 20 };

      expect(listLost(await playRow(2, 60, quiet, sound))).toHaveLength(lost);
    },
  );

  it.each([
    [440, 0.02, 'ends', [201, 203, 205]],
    [440, 0.015, 'begins and ends', [201, 203, 205, 207, 210]],
    [440, 0.02, 'begins and ends', [201, 203, 205, 207, 210]],
    [440, 0.04, 'begins and ends', [201, 203, 205, 207, 210]],
    [1_000, 0.02, 'begins and ends', [201, 203, 205, 207, 210]],
  ] as const)(
    'has a known limit: two faint ones of 60 ms at %i Hz and %f, of which each %s softly, 40 ms at 0.006, cost the nudge at 20 starts of 20 with %j ms between them in which nothing is as loud as 0.01',
    async (pitch, loudness, softly, quiets) => {
      const soft = { loudness: 0.006, lasts: 40 };
      const begin = softly === 'ends' ? undefined : soft;
      const sound = { pitch, loudness, begin, end: soft, starts: 20 };

      for (const quiet of quiets) {
        expect(listLost(await playRow(2, 60, quiet, sound)), `${quiet} ms`).toHaveLength(20);
      }
    },
  );

  /**
   * Plays the same sound twice in a silent room, at each of twenty milliseconds.
   *
   * @param sound - What it is made of, from its first millisecond on.
   * @param apart - How long after the first the second begins.
   * @param pitch - How high it is.
   * @param isAlone - Whether the second is left out.
   */
  async function playTwice(sound: readonly Noise[], apart: number, pitch: number, isAlone = false) {
    const outcomes: (Outcome & { readonly place: string })[] = [];
    for (let start = 0; start < 20; start++) {
      const from = 900 + start;
      const both = (isAlone ? [from] : [from, from + apart]).flatMap((at) =>
        sound.map((part) => moveBy(part, at)),
      );
      const outcome = await hearNoises(both, { ...placeOf(start), room: SILENT_ROOM, pitch });
      outcomes.push({ place: `${from} ms after the last word`, ...outcome });
    }
    return outcomes;
  }

  /**
   * Makes a sound of 60 ms that then fades smoothly, to about a third in every 10 ms.
   *
   * @param loudness - How loud it is before that.
   */
  function fadeFrom(loudness: number): Noise[] {
    const fade = Array.from({ length: 60 }, (_, ms) => ({
      from: 60 + ms,
      to: 61 + ms,
      loudness: loudness * Math.exp(-(ms + 0.5) / 10),
    }));
    return [{ from: 0, to: 60, loudness }, ...fade];
  }

  it('has a known limit: one of 60 ms at 0.04 and 440 Hz that then fades smoothly costs the nudge by itself at 18 starts of 20', async () => {
    expect(listLost(await playTwice(fadeFrom(0.04), 0, 440, true))).toHaveLength(18);
  });

  it.each([
    [0.015, 440, 201, 20],
    [0.015, 440, 205, 18],
    [0.015, 1_000, 201, 20],
    [0.015, 1_000, 203, 20],
    [0.015, 1_000, 205, 20],
    [0.02, 440, 205, 20],
    [0.02, 1_000, 205, 20],
    [0.04, 440, 280, 18],
  ])(
    'has a known limit: two of 60 ms at %f and %i Hz that then fade smoothly, to about a third in every 10 ms, with %i ms between them in which nothing is as loud as 0.01, cost the nudge at %i starts of 20',
    async (loudness, pitch, quiet, lost) => {
      const loudFor = 60 + Math.floor(10 * Math.log(loudness / 0.01));

      expect(listLost(await playTwice(fadeFrom(loudness), loudFor + quiet, pitch))).toHaveLength(
        lost,
      );
    },
  );

  /**
   * Plays two sounds of short pulses, as a low voice makes them. Each lasts up to 60 ms.
   *
   * @param pitch - How high the tone is that the pulses are made of.
   * @param on - How long a pulse is loud.
   * @param off - How long it is not, after that.
   * @param loud - How loud it is when it is loud.
   * @param soft - How loud it is when it is not.
   * @param quiet - How long nothing is as loud as 0.01 between the two.
   */
  async function playPulses(
    pitch: number,
    on: number,
    off: number,
    loud: number,
    soft: number,
    quiet: number,
  ) {
    const count = Math.floor((60 - on) / (on + off)) + 1;
    const pulses = Array.from({ length: count }, (_, index) => {
      const from = index * (on + off);
      return [
        { from, to: from + on, loudness: loud },
        { from: from + on, to: from + on + off, loudness: soft },
      ];
    }).flat();
    return await playTwice(pulses, (count - 1) * (on + off) + on + quiet, pitch);
  }

  it.each([
    [1_000, 2, 6, 0.025, 0.005, 14],
    [1_000, 3, 7, 0.03, 0.004, 20],
    [1_000, 3, 9, 0.025, 0.005, 13],
    [440, 2, 6, 0.025, 0.005, 15],
    [150, 2, 6, 0.025, 0.005, 0],
  ])(
    'has a known limit: two faint ones made of pulses of a tone of %i Hz, %i ms loud and %i ms not, at %f and %f, with 205 ms between them in which nothing is as loud as 0.01, cost the nudge at %i starts of 20',
    async (pitch, on, off, loud, soft, lost) => {
      expect(listLost(await playPulses(pitch, on, off, loud, soft, 205))).toHaveLength(lost);
      expect(listLost(await playPulses(pitch, on, off, loud, soft, 210))).toEqual([]);
    },
  );

  it.each([
    [1_000, 2, 6, 200, 4],
    [1_000, 3, 9, 195, 9],
    [1_000, 3, 9, 200, 9],
    [150, 2, 6, 200, 14],
  ])(
    'has a known limit: two faint ones made of pulses of a tone of %i Hz, %i ms loud at 0.025 and %i ms not at 0.005, with %i ms between them in which nothing is as loud as 0.01, get a nudge over them at %i starts of 20',
    async (pitch, on, off, quiet, over) => {
      const outcomes = await playPulses(pitch, on, off, 0.025, 0.005, quiet);
      expect(listShownOver(outcomes)).toHaveLength(over);
    },
  );

  it('has a known limit: two faint ones of 60 ms at 150 Hz and 0.02, of which each begins and ends softly, 40 ms at 0.006, get a nudge over them at 20 starts of 20 with 200 ms between them in which nothing is as loud as 0.01', async () => {
    const soft = { loudness: 0.006, lasts: 40 };
    const sound = { pitch: 150, loudness: 0.02, begin: soft, end: soft, starts: 20 };

    expect(listShownOver(await playRow(2, 60, 200, sound))).toHaveLength(20);
  });

  it.each([210, 280])(
    'has a known limit in a hum of 60 Hz at 0.008: two faint ones of 60 ms, each with a soft end at 0.006 of 40 ms, and %i ms from one to the next cost the nudge at 20 starts of 20',
    async (quiet) => {
      const room = { sounds: 'a hum of 60 Hz', level: 0.008, seed: 1 } as const;
      const end = { loudness: 0.006, lasts: 40 };
      const sound = { pitch: 440, loudness: 0.02, end, room, starts: 20 };

      expect(listLost(await playRow(2, 60, quiet, sound))).toHaveLength(20);
    },
  );

  it('has a known limit: three faint ones of 40 ms at 150 Hz and 0.02, each with a soft end at 0.006 of 40 ms, and 200 ms from one to the next get a nudge over them at 10 starts of 20', async () => {
    const sound = { pitch: 150, loudness: 0.02, end: { loudness: 0.006, lasts: 40 }, starts: 20 };

    expect(listShownOver(await playRow(3, 40, 200, sound))).toHaveLength(10);
  });

  it.each([210, 250, 300])(
    'counts nothing more to a faint word that dies away: a tap %i ms after it neither costs nor moves the nudge',
    async (quiet) => {
      const play = async (from: number, hasTap: boolean) => {
        const word = { from, to: from + 150, loudness: 0.02 };
        const end = { from: word.to, to: word.to + 40, loudness: 0.006 };
        const tap = { from: word.to + quiet, to: word.to + quiet + 60, loudness: 0.02 };
        const noises = hasTap ? [word, end, tap] : [word, end];
        return await hearNoises(noises, { ...placeOf(from), room: SILENT_ROOM, pitch: 150 });
      };
      for (let from = 300; from < 310; from++) {
        const { delayMs } = await play(from, true);
        expect(delayMs).not.toBeNull();
        expect(delayMs).toBe((await play(from, false)).delayMs);
      }
    },
  );

  it('has a known limit: three faint ones of 40 ms, of which one lies half in 50 ms of the microphone and half in the next, are two clicks', async () => {
    const sound = { pitch: 150, loudness: 0.015 };

    // The second begins at 1,130 and is 0.0095 loud in each of the two 50 ms it lies in.
    expect(listShownOver(await playRow(3, 40, 190, sound))).toEqual([
      '900 ms after the last word: 1250, 1 calls',
    ]);
  });

  it.each([
    [0.002, 0],
    [0.004, 10],
  ])(
    'has a known limit in white noise at %f, where two faint ones of 60 ms with 200 ms of it get a nudge over them at %i starts of 10',
    async (level, shown) => {
      const room = { sounds: 'white', level, seed: 1 } as const;
      const outcomes = await playRow(2, 60, 200, { pitch: 150, loudness: 0.015, room });

      expect(listShownOver(outcomes)).toHaveLength(shown);
    },
  );
});

describe('a room with steady noise', { timeout: 4 * SWEEP_TIMEOUT_MS }, () => {
  /**
   * Plays a silence in a hundred rooms that sound alike.
   *
   * @param room - What the rooms sound like.
   * @param takesMs - How long the judge takes.
   * @returns How many of the silences were quiet: none of their 50 ms was as loud as 0.01 until a nudge
   *   was due. How many of these lost the nudge or had it late, and in how many of them the call was not
   *   made when it is in a silent room. And how many of the others lost it.
   */
  async function playSilences(room: Omit<Room, 'seed'>, takesMs = 300) {
    const silent = [
      await hearNoises([], { ...placeOf(0), takesMs }),
      await hearNoises([], { ...placeOf(1), takesMs }),
    ];
    const came = { quiet: 0, lost: 0, moved: 0, lostInOthers: 0 };
    for (let seed = 0; seed < 100; seed++) {
      const about = placeOf(seed);
      const { delayMs, calledAt } = await hearNoises([], {
        ...about,
        takesMs,
        room: { ...room, seed },
      });
      // Include the sound up to the reply, since a voice can now cancel it after the stall.
      const pieces = sent.slice(
        about.shift === 0 ? 8 : 9,
        Math.max(34, 8 + Math.ceil((900 + takesMs) / SOUND_MS)),
      );
      expect(pieces.length).toBeGreaterThanOrEqual(25);
      const alone = silent[seed % 2];
      if (pieces.every(({ level }) => level < 0.01)) {
        came.quiet++;
        came.lost += delayMs === null || delayMs > (alone?.delayMs ?? 0) + SOUND_MS ? 1 : 0;
        came.moved += calledAt.length === 1 && calledAt[0] === alone?.calledAt[0] ? 0 : 1;
      } else {
        came.lostInOthers += delayMs === null ? 1 : 0;
      }
    }
    return came;
  }

  it.each(
    (['below 100 Hz', 'below 500 Hz', 'white'] as const).flatMap((sounds) =>
      [0.005, 0.0065, 0.007, 0.008, 0.0085, 0.009].map((level) => [sounds, level] as const),
    ),
  )(
    'costs no nudge where its 50 ms are quiet, and puts no call off: %s at %f',
    async (sounds, level) => {
      expect(await playSilences({ sounds, level })).toMatchObject({ lost: 0, moved: 0 });
    },
  );

  it.each([
    ['below 100 Hz', 0.0065, 1_150],
    ['below 100 Hz', 0.008, 1_150],
    ['below 100 Hz', 0.008, 1_300],
    ['below 500 Hz', 0.0085, 1_150],
    ['below 500 Hz', 0.0085, 1_300],
  ] as const)(
    'costs none there with a slow judge either: %s at %f, and a judge that takes %i ms',
    async (sounds, level, takesMs) => {
      expect(await playSilences({ sounds, level }, takesMs)).toMatchObject({ lost: 0, moved: 0 });
    },
  );

  it.each([
    ['below 100 Hz', 0.0065],
    ['below 100 Hz', 0.009],
    ['below 500 Hz', 0.0085],
    ['white', 0.009],
  ] as const)(
    'brings no nudge over a short word that is spoken in it: %s at %f',
    async (sounds, level) => {
      for (const shape of ALL_SHAPES) {
        for (const lasts of [110, 150, 200]) {
          const over: string[] = [];
          for (const start of STARTS) {
            const from = 900 + start;
            const { delayMs } = await hearNoises([{ from, to: from + lasts, shape }], {
              ...placeOf(start / 5),
              room: { sounds, level, seed: from + lasts },
            });
            if (delayMs !== null) {
              over.push(`${shape}, ${lasts} ms, at ${from}: ${delayMs}`);
            }
          }
          expect(over).toEqual([]);
        }
      }
    },
  );

  /**
   * Plays a click in a hundred rooms that sound alike, from 450 to 1,145 ms after the last word.
   *
   * @param lasts - How long the click lasts.
   * @param room - What the rooms sound like.
   * @param takesMs - How long the judge takes.
   * @param quiet - How long it is quiet before another such click, if there is one.
   * @returns How many of the nudges were lost.
   */
  async function countLostToClicks(
    lasts: number,
    room: Omit<Room, 'seed'>,
    takesMs = 300,
    quiet: number | null = null,
  ) {
    let lost = 0;
    for (let seed = 0; seed < 100; seed++) {
      const from = 450 + 5 * seed + (seed % 2) * 200;
      const click = { from, to: from + lasts };
      const clicks = quiet === null ? [click] : [click, moveBy(click, lasts + quiet)];
      const { delayMs } = await hearNoises(clicks, {
        ...placeOf(seed),
        takesMs,
        room: { ...room, seed },
      });
      lost += delayMs === null ? 1 : 0;
    }
    return lost;
  }

  it.each([
    ['white', 0.009, 20, 400],
    ['white', 0.009, 60, 400],
    ['white', 0.009, 60, 1_150],
    ['below 500 Hz', 0.007, 20, 400],
    ['below 500 Hz', 0.007, 60, 400],
    ['below 500 Hz', 0.007, 60, 1_150],
    ['below 500 Hz', 0.008, 20, 400],
    ['below 100 Hz', 0.005, 20, 400],
    ['below 100 Hz', 0.0065, 20, 400],
  ] as const)(
    'costs none with a click in it: %s at %f, a click of %i ms and a judge that takes %i ms',
    async (sounds, level, lasts, takesMs) => {
      expect(await countLostToClicks(lasts, { sounds, level }, takesMs)).toBe(0);
    },
  );

  it.each([
    ['below 100 Hz', 0.008, 0, 50],
    ['below 100 Hz', 0.0085, 9, 83],
    ['below 100 Hz', 0.009, 48, 99],
    ['below 500 Hz', 0.0085, 0, 2],
    ['below 500 Hz', 0.009, 1, 43],
  ] as const)(
    'has a known limit where some of its 50 ms are as loud as 0.01: %s at %f, which costs %i of %i such silences the nudge',
    async (sounds, level, lost, count) => {
      const { quiet, lostInOthers } = await playSilences({ sounds, level });

      expect([lostInOthers, 100 - quiet]).toEqual([lost, count]);
    },
  );

  it.each([
    ['below 100 Hz', 0.0065, 50, 2],
    ['below 100 Hz', 0.0065, 60, 5],
    ['below 100 Hz', 0.008, 20, 4],
    ['below 100 Hz', 0.008, 60, 34],
    ['below 500 Hz', 0.008, 60, 7],
    ['below 500 Hz', 0.009, 60, 37],
  ] as const)(
    'has a known limit when a click is made longer by it: %s at %f, where a click of %i ms costs %i nudges of 100',
    async (sounds, level, lasts, lost) => {
      expect(await countLostToClicks(lasts, { sounds, level })).toBe(lost);
    },
  );

  it.each([
    [205, 12],
    [210, 9],
    [250, 1],
  ])(
    'has a known limit when it fills the quiet between two clicks of 40 ms: below 100 Hz at 0.0065, where %i ms of quiet cost %i nudges of 100',
    async (quiet, lost) => {
      const room = { sounds: 'below 100 Hz', level: 0.0065 } as const;

      expect(await countLostToClicks(40, room, 400, quiet)).toBe(lost);
    },
  );

  it.each([
    ['a hum of 60 Hz', 0.009, 60, null, 0],
    ['a hum of 60 Hz', 0.0095, 60, null, 51],
    ['a hum of 60 Hz', 0.0095, 40, 210, 61],
    ['a hum of 60 Hz', 0.0095, 40, 300, 23],
    ['a hum of 30 Hz', 0.0085, 60, null, 46],
    ['a hum of 30 Hz', 0.0085, 40, 210, 74],
    ['a hum of 30 Hz', 0.0085, 40, 300, 26],
    ['white', 0.0095, 40, 210, 3],
  ] as const)(
    'has a known limit in a hum just under 0.01: in %s at %f, clicks of %i ms with %j ms of quiet between two, or one alone, cost %i nudges of 100',
    async (sounds, level, lasts, quiet, lost) => {
      expect(await countLostToClicks(lasts, { sounds, level }, 400, quiet)).toBe(lost);
    },
  );
});

describe('the call to the judge, wherever in 50 ms of the microphone a click begins', {
  timeout: SWEEP_TIMEOUT_MS,
}, () => {
  it.each([400, 1_150, 1_250])(
    'is put off by 50 ms at most, and a judge that takes %i ms gives the nudge',
    async (takesMs) => {
      // The second is the worst there is: the last word fills 1 ms of a sound, and the page looks late.
      for (const about of [
        { shift: 0, lag: 0 },
        { shift: 1, lag: 24 },
      ]) {
        const [silentAt = Number.NaN] = (await hearNoises([], { takesMs, ...about })).calledAt;
        for (const [from, lasts] of [
          [100, 50],
          [450, 50],
          [500, 20],
          [500, 50],
          [500, 60],
          [550, 60],
        ] as const) {
          const outcomes = await sweep([{ from, to: from + lasts }], { takesMs, about });

          expect(listLost(outcomes)).toEqual([]);
          for (const { calledAt } of outcomes) {
            expect(calledAt).toHaveLength(1);
            expect((calledAt[0] ?? Number.NaN) - silentAt).toBeLessThanOrEqual(50);
          }
        }
      }
    },
  );

  it.each([
    [1_150, 350],
    [1_150, 450],
    [1_150, 500],
    [1_300, 350],
    [1_300, 450],
    [1_300, 500],
  ])(
    'loses nothing with a judge that takes %i ms and a click %i ms after the last word',
    async (takesMs, from) => {
      const quiet = await hearNoises([], { takesMs });
      const clicked = await hearNoises([{ from, to: from + 50 }], { takesMs });

      expect(clicked).toEqual(quiet);
      expect(clicked.counts).toEqual({ ...CLEAN, calls: 1 });
    },
  );

  it.each([
    [20, 400],
    [20, 1_150],
    [20, 1_300],
    [50, 400],
    [50, 1_150],
    [50, 1_300],
    [60, 400],
    [60, 1_150],
    [60, 1_300],
  ])(
    'is put off by 50 ms at most by a click of %i ms at every 5 ms from 300 to 600 after the last word, with a judge that takes %i ms',
    async (lasts, takesMs) => {
      for (const about of [
        { shift: 0, lag: 0 },
        { shift: 20, lag: 0 },
        { shift: 20, lag: 12 },
      ]) {
        const [silentAt = Number.NaN] = (await hearNoises([], { takesMs, ...about })).calledAt;
        for (let from = 300; from <= 600; from += 5) {
          const { calledAt, delayMs, counts } = await hearNoises([{ from, to: from + lasts }], {
            takesMs,
            ...about,
          });

          expect(calledAt).toHaveLength(1);
          expect((calledAt[0] ?? Number.NaN) - silentAt).toBeGreaterThanOrEqual(0);
          expect((calledAt[0] ?? Number.NaN) - silentAt).toBeLessThanOrEqual(50);
          expect(delayMs).toBeGreaterThanOrEqual(1_200);
          expect(counts).toEqual({ ...CLEAN, calls: 1 });
        }
      }
    },
  );

  it.each([400, 1_150, 1_300])(
    'is put off by 50 ms at most by a sound of 100 ms, or made 900 to 975 ms after it, with a judge that takes %i ms',
    async (takesMs) => {
      for (const about of [
        { shift: 0, lag: 0 },
        { shift: 20, lag: 12 },
      ]) {
        const [silentAt = Number.NaN] = (await hearNoises([], { takesMs, ...about })).calledAt;
        for (let from = 300; from <= 600; from += 5) {
          const { calledAt } = await hearNoises([{ from, to: from + 100 }], { takesMs, ...about });

          expect(calledAt).toHaveLength(1);
          const [at = Number.NaN] = calledAt;
          const isBefore = at - silentAt >= 0 && at - silentAt <= 50;
          const isAfter = at - from - 100 >= 900 && at - from - 100 <= 975;
          expect([from, isBefore || isAfter]).toEqual([from, true]);
          // It is a voice. Until it has lasted more than 50 ms the call does not wait for it.
          expect([from, from <= 450 && isBefore]).toEqual([from, false]);
        }
      }
    },
  );

  it('is put off by 50 ms at most by two sounds of 20 ms, 150 ms apart, also just after the last word', async () => {
    const about = { shift: 0, lag: 12 };
    const takesMs = 1_250;
    const [silentAt = Number.NaN] = (await hearNoises([], { takesMs, ...about })).calledAt;
    for (const from of [100, 350, 450, 550]) {
      const pair = [from, from + 150].map((at) => ({ from: at, to: at + 20 }));
      const outcomes = await sweep(pair, { takesMs, about });

      expect(listLost(outcomes)).toEqual([]);
      for (const { calledAt } of outcomes) {
        expect((calledAt[0] ?? Number.NaN) - silentAt).toBeLessThanOrEqual(50);
      }
    }
  });
});

describe('a random silence', { timeout: 10 * SWEEP_TIMEOUT_MS }, () => {
  /** What was played in one silence, and to which page. */
  interface Silence {
    readonly noises: readonly Noise[];
    readonly shift: number;
    readonly lag: number;
    readonly takesMs: number;
  }

  /**
   * Makes up a silence with one to three sounds in it.
   *
   * @param random - The source of numbers.
   */
  function makeUp(random: () => number): Silence {
    const between = (least: number, most: number): number =>
      least + Math.floor(random() * (most - least + 1));
    const pick = <Value,>(values: readonly Value[]): Value =>
      values[between(0, values.length - 1)] as Value;
    const noises: Noise[] = [];
    let from = between(0, 1_250);
    for (let count = between(1, 3); count > 0; count--) {
      // Half of them are too short for a word, or there would be few silences with clicks alone.
      const to = from + (random() < 0.5 ? between(5, 60) : between(5, 300));
      noises.push({ from, to, shape: pick(ALL_SHAPES), loudness: pick([0.1, 0.2, 0.5]) });
      from = to + between(50, 500);
    }
    return {
      noises,
      shift: between(0, 49),
      lag: between(0, 24),
      takesMs: pick([300, 400, 700, 1_000, 1_150, 1_250]),
    };
  }

  /** Sounds that belong together, and what they are when nothing is known but what was played. */
  interface Row extends Noise {
    readonly is: 'a voice' | 'clicks' | 'either';
  }

  /**
   * Works out when a sound reaches the level at which it is heard, and when it leaves it.
   *
   * @param noise - The sound.
   */
  function audible(noise: Noise): Noise {
    const steps = Array.from(
      { length: (noise.to - noise.from) * 4 },
      (_, at) => noise.from + at / 4,
    );
    const heard = steps.filter((at) => loudnessAt([noise], at) >= 0.01);
    return { from: heard[0] ?? noise.from, to: (heard.at(-1) ?? noise.to) + 1 / 4 };
  }

  /**
   * Tells what the sounds of a silence are, from what was played alone. This is the rule, with what is
   * known of the measure: 10 ms count as loud when any of them is, so a sound can be measured up to 20 ms
   * longer than it is, and the quiet beside it that much shorter.
   *
   * @param noises - The sounds, from the end of the last word.
   */
  function judgeRows(noises: readonly Noise[]): Row[] {
    const rows: { sounds: Noise[]; isSure: boolean }[] = [];
    let heardTo = 0;
    for (const noise of noises) {
      const sound = audible(noise);
      const quiet = sound.from - heardTo;
      const last = rows.at(-1);
      if (last && quiet < 220 && !isVoice(last.sounds)) {
        last.isSure &&= quiet <= 200;
        last.sounds.push(sound);
      } else {
        // One that follows the last word this closely is part of it.
        rows.push({ sounds: [sound], isSure: last !== undefined || quiet >= 50 });
      }
      heardTo = sound.to;
    }
    return rows.map(({ sounds, isSure }) => {
      const from = sounds[0]?.from ?? Number.NaN;
      if (!isSure) {
        return { from, to: from, is: 'either' };
      }
      // What follows a voice begins a new row, so no more is sure than up to where it can be one.
      const upTo = sounds.findIndex((_, index) => mayBeVoice(sounds.slice(0, index + 1)));
      const to = sounds[upTo]?.to ?? Number.NaN;
      return { from, to, is: isVoice(sounds) ? 'a voice' : upTo === -1 ? 'clicks' : 'either' };
    });
  }

  /** Tells whether sounds that belong together are a voice beyond doubt. */
  function isVoice(sounds: readonly Noise[]): boolean {
    const measuredAtLeast = sounds.reduce((sum, { from, to }) => sum + to - from - 10, 0);
    return sounds.length >= 3 || measuredAtLeast >= 80;
  }

  /** Tells whether sounds that belong together can be measured as a voice. */
  function mayBeVoice(sounds: readonly Noise[]): boolean {
    const measuredAtMost = sounds.reduce((sum, { from, to }) => sum + to - from + 20, 0);
    return sounds.length >= 3 || measuredAtMost > 80;
  }

  it('gives a nudge when there were only clicks in it, and none over a voice that began before it was due: 6000 of them', async () => {
    const random = seeded(8);
    const seen = { clicks: 0, voices: 0 };
    const wrong: string[] = [];
    for (let count = 0; count < 6_000; count++) {
      const silence = makeUp(random);
      const { delayMs } = await hearNoises(silence.noises, silence);
      const rows = judgeRows(silence.noises);
      const isWord = silence.noises.some(({ from, to }) => to - from >= 110);
      if (rows.every(({ is }) => is === 'clicks')) {
        seen.clicks++;
        if (isWord || delayMs === null || delayMs < 1_200 || delayMs > 3_400) {
          wrong.push(`lost: ${delayMs}, ${JSON.stringify(silence)}`);
        }
      }
      let quietFrom = 0;
      let isCounted = false;
      const voices = [
        ...rows.filter(({ is }) => is === 'a voice'),
        ...silence.noises.filter(({ from, to }) => to - from >= 110).map(audible),
      ].sort((one, other) => one.from - other.from || other.to - one.to);
      for (const { from, to } of voices) {
        if (from > quietFrom + 1_190) {
          // The nudge was due before this voice began, or before it had been heard for 10 ms.
          break;
        }
        isCounted = true;
        if (delayMs !== null && delayMs >= from && delayMs < to + 1_200) {
          wrong.push(`over a voice: ${delayMs}, ${JSON.stringify(silence)}`);
        }
        quietFrom = Math.max(quietFrom, to);
      }
      seen.voices += isCounted ? 1 : 0;
    }

    expect(wrong).toEqual([]);
    expect(seen).toEqual({ clicks: 1_785, voices: 2_908 });
  });
});

describe('a voice in the silence', () => {
  it.each([850, 900, 950, 1_000, 1_050, 1_100])(
    'of 150 ms, %i ms after the last word and without a word yet, is no silence',
    async (from) => {
      const page = await playStall({ noises: [{ from, to: from + 150 }] });

      expect(listShown(page)).toEqual([]);
    },
  );

  it('of 150 ms early in it puts the nudge off until 1.2 seconds after the voice', async () => {
    const page = await playStall({ noises: [{ from: 300, to: 450 }] });

    const [[, delay] = []] = listShown(page);
    expect(delay).toBeGreaterThanOrEqual(1_650);
    expect(delay).toBeLessThanOrEqual(1_750);
  });

  it('of three quick taps is taken for a voice, and costs the nudge', async () => {
    const noises = [800, 950, 1_100].map((from) => ({ from, to: from + 50 }));

    expect(listShown(await playStall({ noises }))).toEqual([]);
  });

  it('is waited out by the call as well, which is made 900 ms after it', async () => {
    const page = await openPage();
    await page.start();
    const noises = [{ from: STALL + 400, to: STALL + 600 }];
    await page.play({ words: LONG, until: STALL + 1_450, noises });
    expect(countCalls('nudges:judge')).toBe(0);
    await page.play({ words: LONG, until: STALL + 1_600, noises });

    expect(countCalls('nudges:judge')).toBe(1);
  });
});

describe('the known limits of the silence', () => {
  it('are that a judge that takes 2400 ms is too slow when a sound puts the call off after a last word that ends early in 50 ms', async () => {
    const about = { shift: 1, lag: 24 };
    const takesMs = 2_400;
    expect((await hearNoises([], { takesMs, ...about })).delayMs).not.toBeNull();

    const outcomes = await sweep([{ from: 850, to: 910 }], { takesMs, about });

    expect(outcomes.some(({ delayMs }) => delayMs === null)).toBe(true);
    for (const { delayMs, counts } of outcomes) {
      expect(counts).toEqual({ ...CLEAN, calls: 1, late: delayMs === null ? 1 : 0 });
    }
  });

  it('are that a voice starting 1300 ms after the last word cancels a nudge in the extended window', async () => {
    const { delayMs } = await hearNoises([{ from: 1_300, to: 2_300 }], { takesMs: 1_250 });

    expect(delayMs).toBeNull();
  });

  it.each([
    [60, []],
    [70, [5, 15, 25, 35, 45]],
    [75, [0, 5, 10, 15, 20, 25, 30, 35, 40, 45]],
  ])('are that a flat sound of %i ms costs the nudge at some starts: %j', async (lasts, lost) => {
    expect(await listLostStarts([{ from: 1_000, to: 1_000 + lasts }])).toEqual(lost);
  });

  it.each([
    [200, STARTS],
    [205, []],
    [210, []],
    [215, []],
    [220, []],
  ])(
    'are that three sounds of 20 ms with %i ms of quiet between them cost the nudge at some starts: %j',
    async (quiet, lost) => {
      const apart = 20 + quiet;
      const three = [900, 900 + apart, 900 + 2 * apart].map((from) => ({ from, to: from + 20 }));

      expect(await listLostStarts(three)).toEqual(lost);
    },
  );

  it.each([
    [30, [5, 15, 25, 35, 45]],
    [40, [5, 15, 25, 35, 45]],
    [45, []],
    [50, []],
  ])(
    'are that two sounds of 20 ms with %i ms of quiet between them cost the nudge at some starts: %j',
    async (quiet, lost) => {
      const two = [1_000, 1_020 + quiet].map((from) => ({ from, to: from + 20 }));

      expect(await listLostStarts(two)).toEqual(lost);
    },
  );

  it('are that a knock of 100 ms, 300 ms after the last word, leaves room for a reply after 1150 ms and after 400 ms', async () => {
    const knock = { from: 300, to: 400 };

    expect(listLost(await sweep([knock], { takesMs: 400 }))).toEqual([]);
    expect(listLost(await sweep([knock], { takesMs: 1_150 }))).toEqual([]);
  });

  it(
    'are that a knock of 100 ms, at every 5 ms from 300 to 600 after the last word, costs no nudges of 244 when the judge takes 1150 ms',
    async () => {
      let lost = 0;
      for (const shift of [0, 20]) {
        for (const lag of [0, 12]) {
          for (let from = 300; from <= 600; from += 5) {
            const knock = { from, to: from + 100 };
            const { delayMs } = await hearNoises([knock], { shift, lag, takesMs: 1_150 });
            lost += delayMs === null ? 1 : 0;
          }
        }
      }

      expect(lost).toBe(0);
    },
    SWEEP_TIMEOUT_MS,
  );

  it('are that a click of 60 ms puts the call off by 100 ms when it begins within 40 ms of the last word, and not when it begins 40 ms after it', async () => {
    const { calledAt: silent } = await hearNoises([]);
    const putOffBy = async (from: number) =>
      (await hearNoises([{ from, to: from + 60 }])).calledAt.map((at) => at - (silent[0] ?? 0));

    expect(await putOffBy(0)).toEqual([100]);
    expect(await putOffBy(20)).toEqual([100]);
    expect(await putOffBy(39)).toEqual([100]);
    expect(await putOffBy(40)).toEqual([0]);
  });

  it('are that a sound of 40 ms, 150 ms after a voice, is a click, so the nudge comes 1.2 seconds after the voice', async () => {
    const voice = { from: 300, to: 400 };

    const alone = await hearNoises([voice]);
    const followed = await hearNoises([voice, { from: 550, to: 590 }]);

    expect(alone.delayMs).toBe(1_650);
    expect(followed.delayMs).toBe(1_650);
  });

  it('are that a word is a click when less than 80 ms of it are as loud as 0.01', async () => {
    const outcomes = await sweep([{ from: 900, to: 1_050, shape: 'third', loudness: 0.025 }]);

    expect(listLost(outcomes)).toEqual([]);
  });

  it.each([
    ['twoSmooth', 224, 0.015, [0, 25, 30]],
    ['twoSmooth', 236, 0.015, [45]],
    ['twoSmooth', 250, 0.015, []],
    ['twoSines', 300, 0.012, [20, 30]],
    ['twoSmooth', 400, 0.012, [5, 45]],
  ] as const)(
    'are that a faint word of which little more than 80 ms are as loud as 0.01 can get a nudge over it: %s, %i ms long and up to %f loud, at some starts: %j',
    async (shape, lasts, loudness, starts) => {
      const lost = await listLostStarts([{ from: 900, to: 900 + lasts, shape, loudness }]);

      expect(STARTS.filter((start) => !lost.includes(start))).toEqual(starts);
    },
  );

  it.each([
    [500, 0.011, 213, 17],
    [600, 0.011, 254, 20],
    [600, 0.012, 233, 10],
  ])(
    'are that a faint word of two smooth parts, %i ms long and up to %f loud, with %i ms in it in which nothing is as loud as 0.01, gets a nudge over it at %i starts of 20',
    async (lasts, loudness, quiet, shown) => {
      const ages = Array.from({ length: lasts * 4 }, (_, index) => (index + 0.5) / 4);
      const loud = ages.filter((age) => loudness * SHAPES.twoSmooth(age, lasts) >= 0.01);
      const [first = 0, last = 0] = [loud[0], loud.at(-1)];
      const gaps = loud.slice(1).map((age, index) => age - (loud[index] ?? age));
      let over = 0;
      for (const from of [700, 900].flatMap((base) => STARTS.map((start) => base + start))) {
        const word = { from, to: from + lasts, shape: 'twoSmooth', loudness } as const;
        const about = { ...placeOf((from % 50) / 5), room: SILENT_ROOM };
        const { delayMs } = await hearNoises([word], about);
        const isOver = delayMs !== null && delayMs >= from + first && delayMs < from + last + 1_200;
        over += isOver ? 1 : 0;
      }

      expect(Math.round(Math.max(...gaps))).toBe(quiet);
      expect(over).toBe(shown);
    },
  );

  it.each([
    [80, [0, 20, 30, 40]],
    [90, [0, 10, 15, 20, 25, 30, 35, 40, 45]],
    [100, STARTS],
  ])(
    'are that a flat word of %i ms that is no louder than 0.0105 gets a nudge over it, but for some starts: %j',
    async (lasts, lost) => {
      const word = { from: 900, to: 900 + lasts, loudness: 0.0105 };

      expect(await listLostStarts([word])).toEqual(lost);
    },
  );

  it.each([
    [201, [0, 1, 2, 3, 4, 5, 7, 8, 9]],
    [202, [0, 1, 2, 3, 8, 9]],
    [203, []],
  ])(
    'are that two sounds of 60 ms as loud as 0.6, with %i ms of quiet between them, cost the nudge at some of ten starts, 1 ms apart: %j',
    async (quiet, lost) => {
      const starts: number[] = [];
      for (let start = 0; start < 10; start++) {
        const row = [900, 960 + quiet].map(
          (from): Noise => ({ from: from + start, to: from + start + 60, loudness: 0.6 }),
        );
        if ((await hearNoises(row, { room: SILENT_ROOM })).delayMs === null) {
          starts.push(start);
        }
      }

      expect(starts).toEqual(lost);
    },
  );

  it('are that a word that has not reached 0.01 when the nudge is due gets a nudge over it', async () => {
    const word = (from: number): Noise => ({ from, to: from + 200, shape: 'smooth' });

    expect((await hearNoises([word(1_195)])).delayMs).toBe(1_250);
    expect((await hearNoises([word(1_180)])).delayMs).toBeNull();
  });

  it.each([
    ['sine', 1_180],
    ['swell', 1_160],
    ['swell', 1_180],
    ['ramp', 1_190],
  ] as const)(
    'are that a %s word of 300 ms that begins %i ms after the last word gets a nudge over it when its rise is soft enough',
    async (shape, from) => {
      const word = (loudness: number): Noise => ({ from, to: from + 300, shape, loudness });

      expect((await hearNoises([word(0.05)])).delayMs).toBe(1_250);
      expect((await hearNoises([word(0.6)])).delayMs).toBeNull();
    },
  );

  it('are that a call is made when a voice began less than 50 ms before it, and is lost', async () => {
    const page = await playStall({ noises: [{ from: 875, to: 1_100 }] });

    expect(countCalls('nudges:judge')).toBe(1);
    expect(listShown(page)).toEqual([]);
  });

  it.each([
    [700, 1],
    [850, 0],
  ])(
    'are that a voice up to %i ms after the last word leaves room for %i nudge',
    async (to, count) => {
      const page = await playStall({ noises: [{ from: 300, to }] });

      expect(listShown(page)).toHaveLength(count);
    },
  );
});

describe('a transcriber that is behind', () => {
  it('gets no call and no nudge when the last words come 2.1 seconds late', async () => {
    const page = await openPage();
    await page.start();
    const deliveries = [
      { at: STALL - 5_000, count: LONG.length - 18 },
      { at: STALL + 2_100, count: LONG.length },
    ];
    await page.play({ words: LONG, until: STALL + 6_000, deliveries });

    expect(page.transcript().words).toHaveLength(LONG.length);
    expect(page.transcript().readTiming().delayMs).toBeGreaterThan(2_000);
    expect(page.account()).toMatchObject({ shown: [], counts: CLEAN });
  });

  it('gets none while speech has gone on for more than two seconds without words', async () => {
    const page = await openPage();
    await page.start();
    const noises = [{ from: STALL, to: STALL + 2_500 }];
    await page.play({ words: LONG, until: STALL + 7_000, noises });

    expect(page.transcript().readTiming().unheardMs).toBeGreaterThan(2_000);
    expect(page.account()).toMatchObject({ shown: [], counts: CLEAN });
  });

  it('that fails for good ends the nudges of the answer, without a sentence about them', async () => {
    const page = await openPage();
    await page.start();
    await page.play({ words: LONG, until: STALL });
    await page.act(() => FakeSocket.made[0]?.drop());
    expect(page.transcript().phase).toBe('reconnecting');
    await page.act(() => FakeSocket.made[1]?.drop());
    await page.pass(20_000);

    expect(page.transcript().phase).toBe('over');
    expect(page.transcript().problem).not.toMatch(/nudge/i);
    expect(page.seen()).toBeNull();
    expect(countCalls('nudges:judge')).toBe(0);
    expect(countCalls('nudges:close')).toBe(1);
  });

  it('that drops while a nudge is due does not lose it', async () => {
    const page = await openPage();
    await page.start();
    await page.play({ words: LONG, until: STALL + 700 });
    await page.act(() => FakeSocket.made[0]?.drop());
    await page.play({ words: LONG, until: STALL + 1_400, deliveries: [] });

    expect(page.transcript().phase).toBe('reconnecting');
    expect(page.seen()).toBe(OWN_PART);
  });
});

describe('a reply that comes while the transcriber is behind', () => {
  /**
   * Plays an answer with three long pauses. In the second the judge is asked, and while it thinks the
   * person speaks on for three seconds without a word of it being written down, so the second reply
   * comes while the transcriber is behind. The third reply quotes nothing.
   *
   * @param first - What the first reply says.
   * @param isQuoting - Whether the second reply quotes the own part.
   */
  async function playBehind(first: 'nothing' | 'a failure', isQuoting: boolean) {
    const page = await openPage();
    const behindBy: number[] = [];
    let calls = 0;
    backend['nudges:judge'] = async ({ heard }) => {
      calls++;
      if (calls !== 2) {
        await wait(400);
        if (calls === 1 && first === 'a failure') {
          throw new Error('No network.');
        }
        return NOTHING;
      }
      await wait(2_800);
      behindBy.push(page.transcript().readTiming().unheardMs);
      const quote = String(heard).split(' ').slice(0, 6).join(' ');
      return isQuoting ? { ...NOTHING, ownPart: quote } : NOTHING;
    };
    await page.start();
    const words = talk([600, 44_000], [48_000, 70_000], [71_000, 74_000]);
    const secondAt = words.filter(({ end }) => end <= 70_000).length;
    const deliveries = planDeliveries(words.slice(0, secondAt));
    await page.play({
      words,
      until: 79_000,
      deliveries: [...deliveries, { at: 74_100, count: words.length }],
    });

    expect(behindBy).toHaveLength(1);
    expect(behindBy[0]).toBeGreaterThan(2_000);
    expect(page.account().counts).toMatchObject({ quotesNotFound: 0, timeout: 0 });
    return { kinds: listShown(page).map(([kind]) => kind), calls: page.account().counts.calls };
  }

  it('is believed: a quote of the own part lets the nudge for an example come, once that for the own part was shown', async () => {
    expect(await playBehind('nothing', true)).toEqual({
      kinds: ['missing_own_part', 'missing_specifics'],
      calls: 3,
    });
  });

  it('brings no second nudge when it quotes nothing', async () => {
    expect(await playBehind('nothing', false)).toEqual({ kinds: ['missing_own_part'], calls: 3 });
  });

  it('is believed: a quote of the own part silences the nudge for it, which comes without the quote', async () => {
    expect((await playBehind('a failure', true)).kinds).toEqual(['missing_specifics']);
    expect((await playBehind('a failure', false)).kinds).toEqual(['missing_own_part']);
  });
});

describe('the answers of the owner on the engine', () => {
  it('spend no call on pauses that could earn nothing', async () => {
    const page = await openPage();
    await page.start();
    // Pauses at 12 and 21 seconds, one just after a nudge at 45, and long ones after two nudges.
    const words = talk(
      [600, 12_000],
      [15_000, 21_000],
      [24_000, 44_000],
      [48_000, 60_000],
      [63_000, 75_000],
      [78_000, 95_000],
    );
    await page.play({ words, until: 100_000 });

    expect(listShown(page).map(([kind]) => kind)).toEqual(['missing_own_part', 'wrap_up']);
    // Not at 12 and 21 seconds, too early, nor at 60, less than 18 seconds after a nudge.
    expect(judged().map((heard) => heard.split(' ').length)).toEqual(
      [44_000, 75_000, 95_000].map((at) => words.filter(({ end }) => end <= at).length),
    );
  });

  it('tell somebody to finish after 90 seconds also when the question asks for no result', async () => {
    const page = await openPage(['specifics']);
    letJudge((heard) => ({ ...NOTHING, specifics: heard.split(' ').slice(0, 6).join(' ') }));
    await page.start();
    const words = talk([600, 95_000], [99_000, 120_000], [124_000, 140_000]);
    await page.play({ words, until: 145_000 });

    const [[kind, delay] = [], ...others] = listShown(page);
    expect([kind, others]).toEqual(['wrap_up', []]);
    expect(delay).toBeGreaterThanOrEqual(1_200);
    expect(delay).toBeLessThanOrEqual(1_300);
    expect(countCalls('nudges:judge')).toBe(1);
  });

  it('tell nobody to finish before the silence has lasted 1.2 seconds', async () => {
    const page = await openPage(['specifics']);
    await page.start();
    const words = talk([600, 95_000], [96_050, 105_000]);
    await page.play({ words, until: 105_000 });

    expect(listShown(page)).toEqual([]);
    await page.play({ words, until: 107_000 });
    expect(page.seen()).toBe(WRAP_UP);
  });

  it('do not promise it at the first such pause: a call that is lost there leaves it for the next', async () => {
    const page = await openPage(['specifics']);
    let calls = 0;
    letJudge(() => {
      calls++;
      if (calls === 1) {
        throw new Error('No network.');
      }
      return NOTHING;
    });
    await page.start();
    const words = talk([600, 28_000], [28_300, 95_000], [99_000, 110_000]);
    await page.play({ words, until: 98_900 });
    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1, error: 1 } });
    await page.play({ words, until: 113_000 });

    expect(listShown(page).map(([kind]) => kind)).toEqual(['wrap_up']);
  });

  it('tell nobody to finish who has been shown two nudges, and make no call for it', async () => {
    const page = await openPage();
    let calls = 0;
    letJudge((heard) => {
      calls++;
      return calls === 1
        ? NOTHING
        : { ...NOTHING, ownPart: heard.split(' ').slice(0, 6).join(' ') };
    });
    await page.start();
    const words = talk([600, 44_000], [48_000, 70_000], [74_000, 100_000]);
    await page.play({ words, until: 105_000 });

    expect(listShown(page).map(([kind]) => kind)).toEqual([
      'missing_own_part',
      'missing_specifics',
    ]);
    expect(countCalls('nudges:judge')).toBe(2);
  });

  it('tell nobody to finish once the fifteen calls are used up, and make no sixteenth', async () => {
    const page = await openPage();
    letJudge(() => {
      throw new Error('No network.');
    });
    await page.start();
    const breaths = Array.from({ length: 20 }, (_, index) => 24_000 + index * 4_000);
    const words = talk(
      [600, 24_000],
      ...breaths.map((from) => [from + 1_050, from + 4_000] as const),
    );
    await page.play({ words, until: 110_000 });

    expect(countCalls('nudges:judge')).toBe(15);
    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 15, error: 15 } });
  });

  it('believe the first reply that quotes a part while its words are there, and not after', async () => {
    const page = await openPage(['ownPart']);
    let calls = 0;
    letJudge(() => {
      calls++;
      return calls === 1 ? { ...NOTHING, ownPart: 'I rebuilt it alone' } : NOTHING;
    });
    await page.start();
    const words = talk([600, 30_000], [33_000, 50_000], [53_000, 60_000]).map((word, index) => ({
      ...word,
      text: ['I', 'rebuilt', 'it', 'alone,'][index] ?? word.text,
    }));
    await page.play({ words, until: 52_900 });
    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1 } });

    const rewritten = words.map((word, index) => (index < 4 ? { ...word, text: 'eh' } : word));
    await page.play({ words: rewritten, until: 63_000 });

    expect(listShown(page).map(([kind]) => kind)).toEqual(['missing_own_part']);
    expect(countCalls('nudges:judge')).toBe(2);
  });

  it('end the nudges and not the answer when the new day has no room for what is left', async () => {
    const page = await openPage();
    letJudge(() => {
      const why = 'momus has reached what it may spend today.';
      throw new ConvexError({ kind: 'error', isFinal: true, why });
    });
    await page.start();
    const words = talk([600, 44_000], [48_000, 70_000]);
    await page.play({ words, until: 74_000 });

    expect(countCalls('nudges:judge')).toBe(1);
    expect(page.account()).toMatchObject({
      shown: [],
      counts: { ...CLEAN, calls: 1, error: 1 },
      why: 'momus has reached what it may spend today.',
    });
    expect(page.transcript()).toMatchObject({ phase: 'listening', problem: null });
    expect(page.transcript().words).toHaveLength(words.length);
  });
});

describe('a call that is lost', () => {
  const refuse = (kind: string) => () => {
    throw new ConvexError({ kind, isFinal: false, why: 'Hedra refused the call.' });
  };

  it.each<[string, keyof Counts, (heard: string) => Said, number]>([
    ['an error the backend names', 'error', refuse('error'), 400],
    ['a timeout the backend names', 'timeout', refuse('timeout'), 400],
    ['a malformed reply the backend names', 'malformed', refuse('malformed'), 400],
    [
      'a backend that is not there',
      'error',
      () => {
        throw new Error('Connection lost.');
      },
      400,
    ],
    ['no reply in three seconds', 'timeout', () => NOTHING, 3_000],
    ['no reply at all', 'timeout', () => NOTHING, 1_000_000],
    ['an empty reply', 'malformed', () => null as unknown as Said, 400],
    ['a quote nobody said', 'quotesNotFound', () => ({ ...NOTHING, result: 'we won' }), 400],
  ])('is counted by its kind and shows nothing: %s', async (_, kind, read, takesMs) => {
    letJudge(read, takesMs);
    const page = await playStall();

    expect(page.account()).toMatchObject({ shown: [], counts: { ...CLEAN, calls: 1, [kind]: 1 } });
    expect(page.account().callTimes).toHaveLength(1);
    expect(page.seen()).toBeNull();
    expect(page.transcript().problem).toBeNull();
  });

  it('is counted also when the answer ends before its reply comes', async () => {
    letJudge(refuse('malformed'), 1_000);
    const page = await playStall({ lasts: 1_000 });
    await page.finish();
    expect(page.transcript().phase).toBe('over');
    expect(countCalls('nudges:close')).toBe(0);
    await page.pass(1_000);

    expect(page.account().counts).toEqual({ ...CLEAN, calls: 1, malformed: 1 });
    expect(countCalls('nudges:close')).toBe(1);
  });

  it('is given up three seconds after it was made, also when the answer has ended', async () => {
    letJudge(() => NOTHING, 1_000_000);
    const page = await playStall({ lasts: 1_000 });
    await page.finish();
    await page.pass(3_000);

    expect(page.account().counts).toEqual({ ...CLEAN, calls: 1, timeout: 1 });
    expect(countCalls('nudges:close')).toBe(1);
  });
});

describe('the hold', () => {
  it('is taken once when the answer starts, before any call, and closed once at its end', async () => {
    const page = await openPage();
    await page.start();
    await page.pass(100);
    const about = { secret: 'the secret', question: 2 };
    expect(asked.map(({ name, args }) => [name, args])).toEqual([
      ['transcription:token', { secret: 'the secret' }],
      ['nudges:open', about],
    ]);

    await page.play({ words: talk([600, 44_000], [48_000, 95_000]), until: 100_000 });
    await page.finish();
    await page.pass(10_000);

    expect(countCalls('nudges:judge')).toBe(2);
    expect(countCalls('nudges:open')).toBe(1);
    expect(asked.filter(({ name }) => name === 'nudges:close').map(({ args }) => args)).toEqual([
      about,
    ]);
  });

  it('that is refused means no call and no nudge, and says why to nobody but the account', async () => {
    backend['nudges:open'] = async () => {
      throw new ConvexError('HEDRA_API_KEY is not set, so no nudge can be given.');
    };
    const page = await playStall();

    expect(countCalls('nudges:judge')).toBe(0);
    expect(page.seen()).toBeNull();
    expect(page.account()).toMatchObject({
      counts: CLEAN,
      why: 'HEDRA_API_KEY is not set, so no nudge can be given.',
    });
    expect(page.transcript().problem).toBeNull();
  });

  it('is waited for: no call is made before it is there', async () => {
    backend['nudges:open'] = () => wait(STALL + 800);
    const page = await playStall({ lasts: 750 });
    expect(countCalls('nudges:judge')).toBe(0);
    await page.play({ words: LONG, until: STALL + 1_400 });

    expect(countCalls('nudges:judge')).toBe(1);
    expect(page.seen()).toBe(OWN_PART);
  });

  it('is closed also when it comes after the end of the answer', async () => {
    backend['nudges:open'] = () => wait(5_000);
    const page = await openPage();
    await page.start();
    await page.pass(1_000);
    await page.finish();
    expect(countCalls('nudges:close')).toBe(0);
    await page.pass(5_000);

    expect(countCalls('nudges:close')).toBe(1);
  });

  it('is not needed for a question that asks for no part, about which no call is made', async () => {
    const page = await openPage([]);
    await page.start();
    await page.play({ words: talk([600, 95_000]), until: 98_000 });
    await page.finish();

    expect(page.account().shown.map(({ kind }) => kind)).toEqual(['wrap_up']);
    expect(asked.map(({ name }) => name)).toEqual(['transcription:token']);
  });
});

describe('the switch', () => {
  it('turned off before the answer means no hold, no call and no nudge', async () => {
    const page = await openPage();
    await page.act(() => page.nudges().setOn(false));
    await page.start();
    await page.play({ words: LONG, until: STALL + 4_000 });
    await page.finish();

    expect(page.nudges().isOn).toBe(false);
    expect(page.account()).toMatchObject({ shown: [], counts: CLEAN });
    expect(asked.map(({ name }) => name)).toEqual(['transcription:token']);
  });

  it('turned off during an answer takes the nudge away and brings no other', async () => {
    const page = await openPage();
    await page.start();
    const words = talk([600, 44_000], [48_000, 95_000]);
    await page.play({ words, until: 45_500 });
    expect(page.seen()).toBe(OWN_PART);
    await page.act(() => page.nudges().setOn(false));
    expect(page.seen()).toBeNull();
    await page.play({ words, until: 100_000 });

    expect(page.account().shown).toHaveLength(1);
    expect(countCalls('nudges:judge')).toBe(1);
  });

  it('turned on during an answer takes the hold then, and the nudges come', async () => {
    const page = await openPage();
    await page.act(() => page.nudges().setOn(false));
    await page.start();
    await page.play({ words: LONG, until: 20_000 });
    expect(countCalls('nudges:open')).toBe(0);
    await page.act(() => page.nudges().setOn(true));
    await page.play({ words: LONG, until: STALL + 1_400 });

    expect(countCalls('nudges:open')).toBe(1);
    expect(page.seen()).toBe(OWN_PART);
  });
});

describe('what is sent', () => {
  it('is the redacted answer in whole turns, and nothing else', async () => {
    const page = await openPage(ALL_PARTS, 'Quill');
    await page.start();
    await page.play({ words: LONG, until: STALL });
    await page.act(() => {
      const turn = { type: 'Turn', end_of_turn: true, turn_is_formatted: true };
      const say = (text: string, from: number) =>
        text.split(' ').map((word, index) => ({
          text: word,
          start: from + index * 60,
          end: from + 50 + index * 60,
        }));
      const socket = FakeSocket.made[0];
      socket?.tell({ ...turn, turn_order: 0, words: LONG });
      socket?.tell({
        ...turn,
        turn_order: 1,
        words: say('My manager Priya told Quill to call 9123.', STALL),
      });
      socket?.tell({ ...turn, turn_order: 2, words: say('4567 after six.', STALL + 600) });
    });
    await page.play({ words: LONG, until: STALL + 3_000, deliveries: [] });

    const [heard, ...others] = judged();
    expect(others).toEqual([]);
    expect(heard).toBe(
      `${LONG.map(({ text }) => text).join(' ')} My manager [name] told [name] to call [contact] after six.`,
    );
    expect(JSON.stringify(asked)).not.toMatch(/Priya|Quill|9123|4567/);
  });

  it('is redacted once for each call, and not for the words as they come', async () => {
    vi.mocked(redact).mockClear();
    const page = await openPage();
    await page.start();
    await page.play({ words: talk([600, 44_000], [48_000, 95_000]), until: 98_000 });

    expect(countCalls('nudges:judge')).toBe(2);
    expect(redact).toHaveBeenCalledTimes(2);
  });

  it('is nothing once the yes to the microphone is taken back', async () => {
    const page = await openPage();
    await page.start();
    await page.play({ words: LONG, until: STALL });
    withdrawConsent();
    await page.play({ words: LONG, until: STALL + 3_000 });

    expect(judged()).toEqual([]);
    expect(page.seen()).toBeNull();
  });
});

describe('one answer after the other', () => {
  it('each has its own hold, its own account and its own two nudges', async () => {
    const page = await openPage();
    for (const _answer of [1, 2]) {
      await page.start();
      expect(page.account()).toMatchObject({ shown: [], counts: CLEAN, callTimes: [] });
      await page.play({ words: LONG, until: STALL + 1_400 });
      expect(page.seen()).toBe(OWN_PART);
      await page.finish();
      expect(page.seen()).toBeNull();
      expect(page.account().shown).toHaveLength(1);
    }

    expect(countCalls('nudges:open')).toBe(2);
    expect(countCalls('nudges:close')).toBe(2);
  });

  it('leaves no clock running when the screen goes in the middle of one', async () => {
    letJudge(() => NOTHING, 0);
    const page = await playStall({ lasts: 1_400 });
    expect(page.seen()).toBe(OWN_PART);

    page.unmount();

    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {});
    expect(countCalls('nudges:close')).toBe(1);
  });
});

it('gives up the call that is open when the screen goes, and leaves no clock running', async () => {
  // This reply never comes, so whatever clock is left is the page's own.
  backend['nudges:judge'] = () => new Promise(() => {});
  const page = await playStall({ lasts: 1_000 });
  expect(countCalls('nudges:judge')).toBe(1);

  page.unmount();
  await act(async () => {});

  expect(vi.getTimerCount()).toBe(0);
  expect(countCalls('nudges:close')).toBe(1);
});

it('tells the engine a time that never runs back, whatever is heard', async () => {
  const tick = vi.spyOn(NudgeEngine.prototype, 'tick');
  await playStall({
    noises: [
      { from: 690, to: 750 },
      { from: 1_090, to: 1_150 },
    ],
  });

  const times = tick.mock.calls.map(([now]) => now);
  tick.mockRestore();
  expect(times.length).toBeGreaterThan(1_000);
  expect(times).toEqual(times.toSorted((one, other) => one - other));
});

describe('useNudges without a backend', () => {
  /**
   * Hears an answer that is played without a microphone or a transcriber, as the sample does.
   *
   * @param behind - What the figures of the timing say.
   */
  async function playAlone(behind: { delayMs?: number; unheardMs?: number } = {}) {
    const startedAt = performance.now();
    const readTiming: HeardAnswer['readTiming'] = () => {
      const now = performance.now() - startedAt;
      const spoken = Math.min(now, STALL);
      return { now, level: 0, lastVoiceAt: spoken, delayMs: 0, unheardMs: 0, ...behind };
    };
    const labels = { words: LONG, said: { ownPart: null, specifics: null, result: null } };
    const judge: AnswerJudge = {
      ...scriptedJudge(labels, { takesMs: 300 }),
      isReady: true,
      why: null,
      begin: vi.fn(),
      end: vi.fn(),
    };
    const question = { text: 'A question', asks: ALL_PARTS };
    const { result, unmount } = renderHook(() =>
      useNudges({
        heard: { phase: 'listening', words: LONG, readTiming },
        question,
        newJudge: () => judge,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(STALL + 1_300));
    const { nudge, account } = result.current;
    unmount();
    return { nudge, account, judge };
  }

  /**
   * Hears the long answer and one noise after it, while something is late for 250 ms.
   *
   * @param from - When the noise begins, from the end of the last word.
   * @param lasts - How long the noise lasts.
   * @param late - What is late: the page, which then looks at nothing, or the sounds, which then come
   *   all at once.
   * @param options.isFine - Whether it is known to 10 ms when it was loud. The sample does not know it.
   * @param options.lateFrom - When something begins to be late, from the end of the last word.
   * @param options.behindMs - How long after its end every sound comes.
   * @returns How many nudges were shown.
   */
  async function hearLate(
    from: number,
    lasts: number,
    late: 'nothing' | 'the page' | 'the sounds',
    { isFine = true, lateFrom = 880, behindMs = 0 } = {},
  ) {
    const startedAt = performance.now();
    const noise = { from: STALL + from, to: STALL + from + lasts };
    const loud = [...LONG.map(({ start, end }) => ({ from: start, to: end })), noise];
    const stopsAt = STALL + lateFrom;
    const parts = Array.from({ length: Math.ceil((STALL + 3_000) / SOUND_MS) }, (_, index) =>
      partsAt(loud, index * SOUND_MS),
    ).flat();
    /** Reads the clock, and up to when the sounds have come. */
    const look = () => {
      const time = performance.now() - startedAt;
      const isLate = late !== 'nothing' && time >= stopsAt && time < stopsAt + 250;
      const heardTo = Math.floor(((isLate ? stopsAt : time) - behindMs) / SOUND_MS) * SOUND_MS;
      return { time, isLate, heardTo };
    };
    const readLoudness = (since: number) => {
      const { heardTo } = look();
      const known = parts.slice(0, heardTo / PART_MS).map((level, index) => ({
        from: index * PART_MS,
        to: (index + 1) * PART_MS,
        level,
      }));
      return { heardTo, loud: known.filter(({ from, level }) => from >= since && level >= 0.01) };
    };
    const readTiming: HeardAnswer['readTiming'] = () => {
      const { time, isLate, heardTo } = look();
      let voiceTo = heardTo;
      while (voiceTo > 0 && levelAt(loud, voiceTo - SOUND_MS) < 0.01) {
        voiceTo -= SOUND_MS;
      }
      return {
        now: isLate && late === 'the page' ? stopsAt : time,
        level: levelAt(loud, heardTo - SOUND_MS),
        lastVoiceAt: voiceTo > 0 ? voiceTo : null,
        delayMs: 0,
        unheardMs: 0,
      };
    };
    const labels = { words: LONG, said: { ownPart: null, specifics: null, result: null } };
    const judge: AnswerJudge = {
      ...scriptedJudge(labels, { takesMs: 300 }),
      isReady: true,
      why: null,
      begin: vi.fn(),
      end: vi.fn(),
    };
    const { result, unmount } = renderHook(() =>
      useNudges({
        heard: {
          phase: 'listening',
          words: LONG,
          readTiming,
          ...(isFine ? { readLoudness } : {}),
        },
        question: { text: 'A question', asks: ALL_PARTS },
        newJudge: () => judge,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(STALL));
    for (let passed = 0; passed < 2_500; passed += SOUND_MS) {
      await act(() => vi.advanceTimersByTimeAsync(SOUND_MS));
    }
    const { shown } = result.current.account;
    unmount();
    return shown.length;
  }

  it.each([
    ['nothing', 900, 50, 1],
    ['nothing', 1_050, 50, 1],
    ['nothing', 900, 200, 0],
    ['the page', 900, 50, 1],
    ['the page', 1_050, 50, 1],
    ['the page', 900, 200, 0],
    ['the page', 760, 110, 0],
    ['the sounds', 900, 50, 1],
    ['the sounds', 900, 200, 0],
    ['the sounds', 1_050, 50, 1],
  ] as const)(
    'loses nothing and shows nothing wrong with %s late for 250 ms: a sound %i ms after the last word that lasts %i ms leaves room for %i nudge',
    async (late, from, lasts, count) => {
      expect(await hearLate(from, lasts, late)).toBe(count);
    },
  );

  it('waits for sounds that are late when it is due, and does not come over a voice among them', async () => {
    expect(await hearLate(1_110, 200, 'the sounds', { lateFrom: 1_080 })).toBe(0);
    expect(await hearLate(1_110, 50, 'the sounds', { lateFrom: 1_080 })).toBe(1);
  });

  it.each([
    [10, 50, 1],
    [30, 50, 1],
    [10, 100, 0],
    [30, 100, 0],
    [10, 200, 0],
    [30, 200, 0],
  ])(
    'hears every sound that comes %i ms after its end also when it is told of no 10 ms: one that lasts %i ms leaves room for %i nudge',
    async (behindMs, lasts, count) => {
      expect(await hearLate(900, lasts, 'nothing', { isFine: false, behindMs })).toBe(count);
    },
  );

  it.each([
    ['nothing', 900, 50, 1],
    ['nothing', 900, 200, 0],
    ['the page', 900, 50, 0],
    ['the page', 900, 200, 0],
    ['the sounds', 900, 50, 1],
    ['the sounds', 900, 200, 1],
  ] as const)(
    'has a known limit when it is told of no 10 ms, as in the sample: with %s late for 250 ms, a sound %i ms after the last word that lasts %i ms leaves room for %i nudge',
    async (late, from, lasts, count) => {
      expect(await hearLate(from, lasts, late, { isFine: false })).toBe(count);
    },
  );

  it('shows a nudge with a scripted judge, and calls nobody', async () => {
    const { nudge, judge } = await playAlone();

    expect(nudge?.sentence).toBe(OWN_PART);
    expect(judge.begin).toHaveBeenCalledOnce();
    expect(judge.end).toHaveBeenCalledOnce();
    expect(asked).toEqual([]);
  });

  it.each([
    [{ delayMs: 2_000 }, 1],
    [{ delayMs: 2_001 }, 0],
    [{ unheardMs: 2_000 }, 1],
    [{ unheardMs: 2_001 }, 0],
  ])('with the timing at %o makes %i call and shows as many nudges', async (behind, count) => {
    const { account } = await playAlone(behind);

    expect(account.counts.calls).toBe(count);
    expect(account.shown).toHaveLength(count);
  });
});

describe('the early stop from the hold to the screen', () => {
  const text = 'I rewrote the parser';
  const words = text
    .split(' ')
    .map((word, i) => ({ text: word, start: i * 5000, end: (i + 1) * 5000 }));
  const draft = 'What happened to the parser?';
  const fixed = 'You have not said the result yet.';
  const about = { secret: 'the secret', question: 0 };

  /** Make the decision in one tick and let React draw on a separately controlled clock. */
  async function show(
    offer: string | null,
    reply: string | undefined,
    draw = 26_900,
    redacted = text,
  ) {
    backend['nudges:open'] = async () => offer;
    let now = 25_000;
    backend['nudges:judge'] = async () => {
      now = 26_900;
      return { ...NOTHING, ...(reply === undefined ? {} : { draft: reply }) };
    };
    const asks = ['result'] as const;
    const { result, unmount } = renderHook(() =>
      useNudges({
        newJudge: useBackendJudge({ ...about, asks, readRedacted: () => redacted }),
        question: { text: 'What changed?', asks },
        heard: {
          phase: 'listening',
          words,
          readTiming: () => ({ now, level: 0, lastVoiceAt: null, delayMs: 0, unheardMs: 0 }),
        },
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      now = draw;
    });
    const shown = result.current;
    unmount();
    await act(async () => {});
    return shown;
  }

  it.each([null, 'stop'])(
    'keeps the original times and save fields for offer %s',
    async (offer) => {
      const { nudge, account } = await show(offer, draft);
      expect(asked).toEqual([
        { name: 'nudges:open', args: about, at: 25 },
        {
          name: 'nudges:judge',
          args: { ...about, heard: text, ...(offer ? { earlyStop: true } : {}) },
          at: 50,
        },
        { name: 'nudges:close', args: about, at: 50 },
      ]);
      expect(nudge).toEqual({
        kind: 'missing_result',
        sentence: offer ? draft : fixed,
        afterWord: 3,
        shownAt: 26_900,
      });
      expect(account.shown).toEqual([
        { kind: 'missing_result', afterWord: 3, shownAtMs: 26_900, delayMs: 6900 },
      ]);
      expect(JSON.stringify(account)).not.toContain(draft);
    },
  );

  it.each([
    [draft, 27_000, text, draft],
    [draft, 27_001, text, fixed],
    [draft, 27_901, text, null],
    [undefined, 26_900, text, fixed],
    ['What happened to <b>the parser</b>?', 26_900, text, fixed],
    [draft, 26_900, 'I rewrote [name]', fixed],
  ] as const)('checks %s at draw time %i against %s', async (reply, draw, redacted, expected) => {
    const { nudge, account } = await show('stop', reply, draw, redacted);
    expect(nudge?.sentence ?? null).toBe(expected);
    expect(account.shown).toHaveLength(expected ? 1 : 0);
    expect(judged()).toEqual([redacted]);
  });
});

describe('a camera opportunity on the drawing clock', () => {
  it.each([
    [42_000, null, true],
    [42_001, null, false],
    [41_300, 41_300, false],
  ] as const)('at %i with last voice at %s', async (draw, voice, shown) => {
    const words = Array.from({ length: 50 }, (_, index) => ({
      text: ['in', 'the', 'end'][index - 47] ?? 'then',
      start: index * 800,
      end: (index + 1) * 800,
    }));
    const asks = ['result'] as const;
    let now = 41_250;
    let lastVoiceAt: number | null = null;
    const { result } = renderHook(() =>
      useNudges({
        cameraReminders: true,
        newJudge: useBackendJudge({ secret: 'test', question: 0, asks, readRedacted: () => '' }),
        question: { text: 'What changed?', asks },
        heard: {
          phase: 'listening',
          words,
          readTiming: () => ({ now, level: 0, lastVoiceAt, delayMs: 0, unheardMs: 0 }),
        },
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      now = draw;
      lastVoiceAt = voice;
    });
    expect(Boolean(result.current.opportunity)).toBe(shown);
    expect(result.current.account.shown).toEqual([]);
    expect(judged()).toEqual([]);
  });
});
