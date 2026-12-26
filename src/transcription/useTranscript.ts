import { useAction } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { redact } from '../../shared/redact/redact';
import type { DeviceProblem } from '../session/deviceProblem';
import { AnswerStream, type Phase, type StreamState, type Timing, VOICE_LEVEL } from './assemblyai';
import { type Microphone, MicrophoneNotGiven, openMicrophone } from './microphone';
import type { SoundFrame } from './pcmWorklet';
import { joinTexts } from './turns';

/** Why there is no microphone. What the person can do instead is said after it. */
const NO_MICROPHONE: Readonly<Record<DeviceProblem, string>> = {
  refused:
    'Your browser did not allow the microphone. To answer out loud, allow it for this page and answer again.',
  missing: 'No microphone was found.',
  busy: 'The microphone did not start. Another program may be using it.',
  failed: 'momus could not open the microphone.',
};
const MICROPHONE_LOST = 'The microphone stopped.';
const PAGE_LEFT = 'momus stopped listening when you left the page.';

const NO_TIMING: Timing = { now: 0, level: 0, lastVoiceAt: null, delayMs: null, unheardMs: 0 };

/** 16,000 samples a second, of two bytes each. */
const BYTES_PER_MS = 32;
const LOUDEST = 32_767;
/** How long each part of a sound is whose level comes with it. */
const PART_MS = 10;
/** A sound whose loudest millisecond is less loud than this can dip under the level of a voice inside. */
const FAINT_LEVEL = 5 * VOICE_LEVEL;
/** What is less loud than this is silence. */
const SILENT_LEVEL = 0.3 * VOICE_LEVEL;
/** How far a faint sound is followed after it was last loud, which is over a dip of a tone of 50 Hz. */
const DIP_MS = 5;
/** Of how many milliseconds the levels are kept. Sounds that are further apart are not one voice. */
const KEPT_MS = 500;

/** A stretch of time on the clock of the answer. */
export interface Stretch {
  readonly from: number;
  readonly to: number;
}

/** A sound, from the 10 ms it begins in to the 10 ms it ends in. */
export interface LoudStretch extends Stretch {
  /** When the last loud 50 ms of it ended, if it goes on after them. */
  readonly loudTo?: number | undefined;
  /** How long it was quiet before it, to the millisecond, if the 10 ms say something else. */
  readonly quietBefore?: number | undefined;
}

/** When there was a sound as loud as a voice, whatever made it. */
export interface Loudness {
  /** Up to when it is known whether there was one. */
  readonly heardTo: number;
  /** The sounds, in order. */
  readonly loud: readonly LoudStretch[];
}

/**
 * Notes when it was loud in one answer. It counts time as `AnswerStream` does, by the sound.
 *
 * There is a sound only where 50 ms as a whole are as loud as a voice. The levels of 10 ms say where it
 * begins and ends, which may be in the quiet 50 ms beside them. In steady noise that is a little less
 * loud than a voice, single 10 ms are often as loud as one, and that is no sound.
 */
class LoudnessLog {
  #heardTo = 0;
  readonly #loud: LoudStretch[] = [];
  /** The loud 10 ms that nothing quiet has followed yet, and whether they are a sound. */
  #run: { readonly from: number; readonly isSound: boolean } | null = null;
  /** When the last loud 50 ms ended. */
  #loudTo = 0;
  /** How loud each of the last milliseconds was, up to `#heardTo`. */
  #levels: readonly number[] = [];

  /**
   * Takes the next sound of the microphone.
   *
   * @param frame - The sound. Without the levels of its parts, all of it is as loud as it is.
   */
  hear({ pcm, level, fineLevels = [level] }: SoundFrame): void {
    const from = this.#heardTo;
    const lasts = pcm.byteLength / BYTES_PER_MS / fineLevels.length;
    const isLoud = level >= VOICE_LEVEL;
    this.#heardTo += lasts * fineLevels.length;
    this.#loudTo = isLoud ? this.#heardTo : this.#loudTo;
    this.#levels = [...this.#levels, ...measureEach(pcm.slice(-KEPT_MS * BYTES_PER_MS))].slice(
      -KEPT_MS,
    );
    for (const [index, part] of fineLevels.entries()) {
      if (part < VOICE_LEVEL) {
        this.#run = null;
        continue;
      }
      this.#run ??= { from: from + index * lasts, isSound: false };
      if (isLoud || this.#run.isSound) {
        this.#note(this.#run, from + (index + 1) * lasts);
        this.#run = { ...this.#run, isSound: true };
      }
    }
  }

  /**
   * Reads when it was loud.
   *
   * @param since - From when on.
   */
  read(since: number): Loudness {
    const loud = this.#loud
      .slice(this.#loud.findLastIndex(({ to }) => to <= since) + 1)
      .map((sound) => ({ ...sound, from: Math.max(sound.from, since) }));
    // Loud 10 ms at the end of quiet 50 are the beginning of a sound if the next 50 are loud.
    return { heardTo: this.#run?.isSound === false ? this.#run.from : this.#heardTo, loud };
  }

  /**
   * Notes a sound, or that the last one goes on.
   *
   * @param run - The loud 10 ms that it is made of.
   * @param to - Up to when it is known.
   */
  #note({ from, isSound }: { readonly from: number; readonly isSound: boolean }, to: number): void {
    const known = isSound ? this.#loud.pop() : undefined;
    this.#loud.push({
      from,
      to,
      loudTo: this.#loudTo < to ? this.#loudTo : undefined,
      quietBefore: known ? known.quietBefore : this.#measureQuiet(from),
    });
  }

  /**
   * Measures how long it was quiet between the last sound and a new one.
   *
   * @param from - When the 10 ms begin in which the new one does.
   * @returns The milliseconds, if the 10 ms say something else.
   */
  #measureQuiet(from: number): number | undefined {
    const last = this.#loud.at(-1);
    if (!last) {
      return undefined;
    }
    const quiet = this.#findEdge(from, -1) - this.#findEdge(last.to - PART_MS, 1) - 1;
    return quiet === from - last.to ? undefined : quiet;
  }

  /**
   * Finds the first or the last millisecond of a sound that is loudest in some 10 ms.
   *
   * A loud sound ends where it is first less loud than a voice. A faint one dips under that inside, as
   * a low tone does twice in every wave, and may begin or end in a dip. So it is followed over its dips,
   * and for as long as one after it was last loud, but no further down a soft end. That is done only
   * where 10 ms of silence come after it. In a room with noise they may not, and then it ends as a loud
   * one does.
   *
   * @param from - When the 10 ms begin.
   * @param step - Minus one for the first millisecond, one for the last.
   * @returns The first or the last of the 10 when none of them is loud.
   */
  #findEdge(from: number, step: -1 | 1): number {
    const startedAt = this.#heardTo - this.#levels.length;
    const levelAt = (ms: number): number | undefined => this.#levels[ms - startedAt];
    const levels = Array.from({ length: PART_MS }, (_, ms) => levelAt(from + ms) ?? 0);
    const loudness = Math.max(...levels);
    if (loudness < VOICE_LEVEL) {
      return step < 0 ? from : from + PART_MS - 1;
    }
    const loudest = from + levels.indexOf(loudness);
    const follow = (level: number, longest = Number.POSITIVE_INFINITY): number => {
      let edge = loudest;
      let lastLoud = loudest;
      while ((levelAt(edge + step) ?? 0) >= level && Math.abs(edge - lastLoud) < longest) {
        edge += step;
        lastLoud = (levelAt(edge) ?? 0) >= VOICE_LEVEL ? edge : lastLoud;
      }
      return edge;
    };
    if (loudness < FAINT_LEVEL) {
      const edge = follow(SILENT_LEVEL);
      // What is not known, because it is long over or not heard yet, is not taken for silence.
      const isSilentBeyond = levels.every(
        (_, ms) => (levelAt(edge + step * (ms + 1)) ?? 1) < SILENT_LEVEL,
      );
      if (isSilentBeyond) {
        return follow(SILENT_LEVEL, DIP_MS);
      }
    }
    return follow(VOICE_LEVEL);
  }
}

/**
 * Measures how loud each millisecond of a sound is, by the measure of `SoundFrame.level`.
 *
 * @param pcm - The sound.
 */
function measureEach(pcm: ArrayBuffer): number[] {
  const samples = new DataView(pcm);
  return Array.from({ length: pcm.byteLength / BYTES_PER_MS }, (_, ms) => {
    let squares = 0;
    for (let at = ms * BYTES_PER_MS; at < (ms + 1) * BYTES_PER_MS; at += 2) {
      squares += (samples.getInt16(at, true) / LOUDEST) ** 2;
    }
    return Math.sqrt(squares / (BYTES_PER_MS / 2));
  });
}

/** What is known about an answer, also before there is one. */
interface Heard extends Omit<StreamState, 'phase'> {
  /** `idle` before the first answer, `over` once an answer has ended. */
  readonly phase: 'idle' | Phase;
}

const NOTHING_HEARD: Heard = { phase: 'idle', words: [], problem: null };

/** The words of one answer, and what can be done with it. */
export interface Transcript extends Heard {
  /** What the person typed, because their voice could not be heard to the end. */
  readonly typed: string;
  /**
   * Opens the microphone and starts to listen, unless an answer is being heard already. It never
   * rejects: what goes wrong is in `problem`.
   *
   * @param secret - The secret of the session, whose question has to be at `answering`.
   */
  start(secret: string): Promise<void>;
  /** Ends the answer. Settled when the last words have come. Asking twice does nothing more. */
  finish(): Promise<void>;
  /**
   * Keeps what the person types.
   *
   * @param text - All of it. It stands after the words that were heard.
   */
  type(text: string): void;
  /** Reads how late the words are and how loud the voice is. Call it as often as needed. */
  readTiming(): Timing;
  /**
   * Reads when it was loud, more finely than `readTiming` says it. Call it as often as needed.
   *
   * @param since - From when on, on the clock of the answer.
   */
  readLoudness(since: number): Loudness;
  /**
   * Reads the answer without names and contact details, where they can be found. It is the only form
   * in which an answer may leave the page. It takes some milliseconds, so do not call it for every
   * word that comes.
   *
   * @param ownName - The person's name, if they gave one.
   */
  readRedacted(ownName?: string): string;
}

/**
 * Hears answers, one after the other. Needs a Convex provider above it.
 *
 * The microphone and the socket are open while an answer is being heard and at no other time. Both are
 * let go when the answer ends, the screen goes or the page is left.
 */
export function useTranscript(): Transcript {
  const requestToken = useAction(api.transcription.token);
  const [heard, setHeard] = useState<Heard>(NOTHING_HEARD);
  const [typed, setTyped] = useState('');
  const stream = useRef<AnswerStream | null>(null);
  const loudness = useRef<LoudnessLog | null>(null);
  const typedNow = useRef('');
  const redacted = useRef({ text: '', ownName: undefined as string | undefined, result: '' });

  useEffect(() => {
    const leave = (): void => stream.current?.abandon(PAGE_LEFT);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      const left = stream.current;
      stream.current = null;
      left?.abandon();
    };
  }, []);

  const type = useCallback((text: string): void => {
    typedNow.current = text;
    setTyped(text);
  }, []);

  const start = useCallback(
    async (secret: string): Promise<void> => {
      if (stream.current && stream.current.state.phase !== 'over') {
        return;
      }
      let microphone: Microphone | null = null;
      const answer = new AnswerStream({
        requestToken: () => requestToken({ secret }),
        onChange: (state) => {
          if (state.phase === 'ending' || state.phase === 'over') {
            microphone?.stop();
          }
          if (stream.current === answer) {
            setHeard(state);
          }
        },
      });
      stream.current = answer;
      const log = new LoudnessLog();
      loudness.current = log;
      setHeard(answer.state);
      type('');
      try {
        microphone = await openMicrophone({
          onSound: (frame) => {
            answer.hear(frame);
            log.hear(frame);
          },
          onLost: () => void answer.finish(MICROPHONE_LOST),
        });
      } catch (error) {
        answer.abandon(
          NO_MICROPHONE[error instanceof MicrophoneNotGiven ? error.problem : 'failed'],
        );
        return;
      }
      if (answer.state.phase === 'starting') {
        answer.connect();
      } else {
        microphone.stop();
      }
    },
    [requestToken, type],
  );

  const finish = useCallback(async (): Promise<void> => {
    await stream.current?.finish();
  }, []);

  const readTiming = useCallback((): Timing => stream.current?.readTiming() ?? NO_TIMING, []);

  const readLoudness = useCallback(
    (since: number): Loudness => loudness.current?.read(since) ?? { heardTo: 0, loud: [] },
    [],
  );

  const readRedacted = useCallback((ownName?: string): string => {
    const text = joinTexts([stream.current?.text ?? '', typedNow.current]);
    if (redacted.current.text !== text || redacted.current.ownName !== ownName) {
      const result = redact(text, ownName === undefined ? {} : { ownName });
      redacted.current = { text, ownName, result };
    }
    return redacted.current.result;
  }, []);

  return { ...heard, typed, start, finish, type, readTiming, readLoudness, readRedacted };
}
