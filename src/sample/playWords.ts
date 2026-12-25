import { useCallback, useEffect, useRef, useState } from 'react';
import { scriptedJudge } from '../../shared/nudge/scriptedJudge';
import type { Nudge, Word } from '../../shared/nudge/types';
import { type PlayableAnswer, SAMPLE_ANSWER } from '../../shared/sample/answer';
import { type AnswerJudge, type HeardAnswer, useNudges } from '../nudges/useNudges';

/** How long after its end a word comes, as in a live transcript. */
const WORD_DELAY_MS = 300;
/** The length of one sound of a microphone, and how often the words are looked at. */
const SOUND_MS = 50;
/** How much is heard before the pause when only that part is played. */
const LEAD_MS = 5_000;

const QUESTION = { text: SAMPLE_ANSWER.question, asks: SAMPLE_ANSWER.asks };

/** The sample's answer, as far as it has been played. */
export interface PlayedAnswer {
  /** The words so far. */
  readonly words: readonly Word[];
  /** The nudge that the engine shows now, for `Nudge.tsx`, or null. */
  readonly nudge: Nudge | null;
  /** How far the answer is, in whole seconds. */
  readonly seconds: number;
  readonly isOver: boolean;
}

/** What changes while an answer is played. */
type Playing = Pick<HeardAnswer, 'phase' | 'words'> & Pick<PlayedAnswer, 'seconds'>;

/** The time in an answer that is played. It can be held. */
interface Clock {
  read(): number;
  hold(isHeld: boolean): void;
}

/**
 * Plays the answer of the sample as soon as it is drawn, in the time it would take to say, through the
 * nudge engine of a real interview. The judge is the scripted one, which knows what a person marked in
 * the answer. There is no sound, and nobody is asked for anything.
 *
 * It stands still while the page is hidden. To play it again, draw it again with another `key`.
 *
 * @param from - Where in the answer to begin, in milliseconds. The words before that are there at once.
 */
export function usePlayedAnswer(from = 0): PlayedAnswer {
  const clock = useRef<Clock | null>(null);
  const [playing, setPlaying] = useState<Playing>(() => ({
    phase: 'idle',
    words: SAMPLE_ANSWER.words.slice(0, countHeard(SAMPLE_ANSWER, from)),
    seconds: Math.floor(from / 1_000),
  }));

  useEffect(() => {
    const started = startClock(from);
    clock.current = started;
    const step = (): void => {
      const now = started.read();
      setPlaying((before) => moveOn(before, now));
      if (now >= SAMPLE_ANSWER.answerEndsAt) {
        clearInterval(timer);
      }
    };
    const watch = (): void => started.hold(document.hidden);
    const timer = setInterval(step, SOUND_MS);
    document.addEventListener('visibilitychange', watch);
    watch();
    step();
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', watch);
    };
  }, [from]);

  const { phase, words, seconds } = playing;
  const readTiming = useCallback((): ReturnType<HeardAnswer['readTiming']> => {
    const now = clock.current?.read() ?? from;
    const lastVoiceAt = findVoice(SAMPLE_ANSWER, now);
    return {
      now,
      level: 0,
      lastVoiceAt,
      delayMs: words.length > 0 ? WORD_DELAY_MS : null,
      unheardMs: Math.max(0, (lastVoiceAt ?? 0) - (words.at(-1)?.end ?? 0)),
    };
  }, [from, words]);
  const { nudge } = useNudges({
    heard: { phase, words, readTiming },
    question: QUESTION,
    newJudge: makeJudge,
  });

  return { words, nudge, seconds, isOver: phase === 'over' };
}

/**
 * Finds where to begin for somebody who does not want to wait for the nudge: shortly before the
 * longest silence between two words. Whether a nudge comes there is for the engine to say.
 *
 * @param answer - The answer.
 * @returns A time in it, in milliseconds.
 */
export function findNudgeStart({ words }: Pick<PlayableAnswer, 'words'>): number {
  const silences = words.slice(1).map(({ start }, index) => {
    const end = words[index]?.end ?? start;
    return { end, ms: start - end };
  });
  const longest = silences.reduce((one, other) => (other.ms > one.ms ? other : one));
  return Math.max(0, longest.end - LEAD_MS);
}

/**
 * Starts the clock of an answer.
 *
 * @param from - What it says now, in milliseconds.
 */
function startClock(from: number): Clock {
  let ahead = performance.now() - from;
  let heldAt: number | null = null;
  return {
    read: () => (heldAt ?? performance.now()) - ahead,
    hold: (isHeld) => {
      const now = performance.now();
      ahead += heldAt === null ? 0 : now - heldAt;
      heldAt = isHeld ? now : null;
    },
  };
}

/**
 * Works out what is known of the answer at some time. What has not changed stays the same object, so
 * that nothing is drawn again for it.
 *
 * @param before - What was known before.
 * @param now - The time in the answer.
 */
function moveOn(before: Playing, now: number): Playing {
  const { answerEndsAt } = SAMPLE_ANSWER;
  const count = countHeard(SAMPLE_ANSWER, now);
  const phase = now >= answerEndsAt ? 'over' : 'listening';
  const seconds = Math.floor(Math.min(now, answerEndsAt) / 1_000);
  const words = count === before.words.length ? before.words : SAMPLE_ANSWER.words.slice(0, count);
  return phase === before.phase && seconds === before.seconds && words === before.words
    ? before
    : { phase, words, seconds };
}

/**
 * Counts the words that have come by some time.
 *
 * @param answer - The answer.
 * @param now - The time in it.
 */
function countHeard({ words }: PlayableAnswer, now: number): number {
  return words.filter(({ end }) => end + WORD_DELAY_MS <= now).length;
}

/**
 * Finds when the last sound with a voice in it ended, by sounds of 50 ms, as a microphone would.
 *
 * @param answer - The answer.
 * @param now - The time in it.
 * @returns The end of the sound, or null when there was none.
 */
function findVoice({ words }: PlayableAnswer, now: number): number | null {
  const over = Math.floor(now / SOUND_MS) * SOUND_MS;
  const last = words.findLast(({ start }) => start < over);
  return last ? Math.min(over, Math.ceil(last.end / SOUND_MS) * SOUND_MS) : null;
}

/** Makes the judge of the sample, which answers from what a person marked in it. It asks nobody. */
function makeJudge(): AnswerJudge {
  return {
    ...scriptedJudge(SAMPLE_ANSWER),
    isReady: true,
    why: null,
    begin: () => {},
    end: () => {},
  };
}
