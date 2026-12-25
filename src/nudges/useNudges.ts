import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { askJudge, type Counts, NudgeEngine } from '../../shared/nudge/engine';
import { RULES } from '../../shared/nudge/rules';
import type { Judge, JudgeInput, Nudge, NudgeKind, Part, Word } from '../../shared/nudge/types';
import type { Transcript } from '../transcription/useTranscript';

/** How long a nudge stays on the screen. */
export const SHOWN_MS = 6_000;
/** No call is made and no nudge is shown while the words are further behind the voice than this. */
const MOST_BEHIND_MS = 2_000;
/** How often the engine is told the time. A sound of the microphone lasts twice as long. */
const STEP_MS = 25;

/** The length of one sound of the microphone. */
const SOUND_MS = 50;
/** Sounds as loud as a voice that lie further apart than this do not belong together. */
const LONGEST_DIP_MS = 200;
/** A loud sound that lasts at least this long is a voice. A shorter one by itself is a click. */
const SHORTEST_VOICE_MS = 110;
/** This many clicks in a row, none far from the one before, are a voice. */
const FEWEST_SHORT_SOUNDS = 3;

const NOTHING_COUNTED: Counts = {
  calls: 0,
  error: 0,
  timeout: 0,
  malformed: 0,
  late: 0,
  overSpeech: 0,
  quotesNotFound: 0,
};

/** What is known of an answer while it is being given. `useTranscript` gives it. */
export type HeardAnswer = Pick<Transcript, 'phase' | 'words' | 'readTiming'>;

/** A judge for one answer, which may have to be made ready before it can be asked. */
export interface AnswerJudge extends Judge {
  /** Whether it can be asked now. It is false for good once it has been refused or ended. */
  readonly isReady: boolean;
  /** Why it was refused, in a sentence for whoever runs momus. The person is not told. */
  readonly why: string | null;
  /** Makes it ready. Called once, when the answer has started and nudges are on. */
  begin(): void;
  /** Lets go of what it held. Called once, when the answer is over and no call is open. */
  end(): void;
}

/** A nudge that was shown, for the record of the answer. */
export interface ShownNudge {
  readonly kind: NudgeKind;
  /** The index of the last word before the pause that earned it. */
  readonly afterWord: number;
  /** When it was shown, in milliseconds after the first word began, as `answers.save` takes it. */
  readonly shownAtMs: number;
  /** How long after the end of the last word it was put in the page, or null until it is. */
  readonly delayMs: number | null;
}

/** What the nudges of an answer came to. The person sees none of it. */
export interface Account {
  readonly counts: Counts;
  /** How long each call took, in milliseconds, whatever came of it. */
  readonly callTimes: readonly number[];
  readonly shown: readonly ShownNudge[];
  /** Why no nudge can come, when the judge was refused. */
  readonly why: string | null;
}

const NOTHING_YET: Account = { counts: NOTHING_COUNTED, callTimes: [], shown: [], why: null };

/** The nudges of the answer in hand, and what can be done with them. */
export interface Nudges {
  /** The nudge to show now, for `Nudge.tsx`, or null. */
  readonly nudge: Nudge | null;
  /** Whether the person wants nudges. It holds for the answers that follow as well. */
  readonly isOn: boolean;
  /**
   * Turns nudges on or off, before or during an answer.
   *
   * @param isOn - False to ask and show nothing.
   */
  setOn(isOn: boolean): void;
  /** What has come of the last answer so far. */
  readonly account: Account;
}

/**
 * Joins the nudge engine to an answer that is being heard. It makes no call of its own: whom it asks
 * is given to it, so the sample can use it with a scripted judge and no backend.
 *
 * An answer starts when `heard` says that it is being listened to and ends when it no longer does.
 *
 * @param options.heard - The answer, from `useTranscript` or in its shape.
 * @param options.question - What is being answered, and the parts it asks for.
 * @param options.newJudge - Makes the judge of an answer that starts.
 */
export function useNudges(options: {
  readonly heard: HeardAnswer;
  readonly question: { readonly text: string; readonly asks: readonly Part[] };
  readonly newJudge: () => AnswerJudge;
}): Nudges {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const [nudge, setNudge] = useState<Nudge | null>(null);
  const [isOn, setIsOn] = useState(true);
  const [account, setAccount] = useState(NOTHING_YET);
  const run = useRef<AnswerRun | null>(null);
  const wanted = useRef(isOn);
  const { phase } = options.heard;
  const isAnswering = phase === 'listening' || phase === 'reconnecting';

  useEffect(() => {
    if (!isAnswering) {
      return;
    }
    const { question, newJudge } = latest.current;
    const made = new AnswerRun({
      question,
      judge: newJudge(),
      isOn: wanted.current,
      readHeard: () => latest.current.heard,
      onNudge: (shown) => run.current === made && setNudge(shown),
      onAccount: (known) => run.current === made && setAccount(known),
    });
    run.current = made;
    setAccount(NOTHING_YET);
    return () => made.end();
  }, [isAnswering]);

  useEffect(() => () => run.current?.abandon(), []);

  // Before the browser paints, so that a nudge that has come too late is never seen.
  useLayoutEffect(() => {
    if (nudge) {
      run.current?.noteDrawn();
    }
  }, [nudge]);

  const setOn = useCallback((next: boolean): void => {
    wanted.current = next;
    setIsOn(next);
    run.current?.setOn(next);
  }, []);

  return { nudge, isOn, setOn, account };
}

/** What one answer needs to have its nudges. */
interface RunOptions {
  readonly question: { readonly text: string; readonly asks: readonly Part[] };
  readonly judge: AnswerJudge;
  readonly isOn: boolean;
  readonly readHeard: () => HeardAnswer;
  readonly onNudge: (nudge: Nudge | null) => void;
  readonly onAccount: (account: Account) => void;
}

/**
 * Runs the engine for one answer: it tells it the time, the words and the voice, asks the judge when
 * it says so, and takes a nudge off the screen when its time is up.
 */
class AnswerRun {
  readonly #options: RunOptions;
  readonly #engine: NudgeEngine;
  readonly #voice = new VoiceWatch();
  readonly #timer: ReturnType<typeof setInterval>;
  #isOn: boolean;
  #hasBegun = false;
  #isStopped = false;
  #words: readonly Word[] = [];
  #now = 0;
  /** The last time the engine was told. It never runs back. */
  #toldTo = 0;
  /** How far `performance.now()` is ahead of the clock of the answer, once the answer is over. */
  #ahead: number | null = null;
  #call: AbortController | null = null;
  #hide: ReturnType<typeof setTimeout> | undefined;
  #account = NOTHING_YET;
  /** Nudges that the engine gave in time and that were in the page too late. */
  #drawnLate = 0;

  /**
   * @param options - What it needs.
   */
  constructor(options: RunOptions) {
    const { question, isOn } = options;
    this.#options = options;
    this.#isOn = isOn;
    this.#engine = new NudgeEngine({ question: question.text, asks: question.asks });
    this.#timer = setInterval(() => this.#step(), STEP_MS);
  }

  /**
   * Turns nudges on or off. One that is on the screen goes at once.
   *
   * @param isOn - Whether the person wants them.
   */
  setOn(isOn: boolean): void {
    this.#isOn = isOn;
    if (!isOn) {
      this.#clear();
    }
    this.#step();
  }

  /** Ends the answer. A call that is still open is waited for, and counted like any other. */
  end(): void {
    if (this.#ahead === null) {
      const now = this.#readClock();
      this.#ahead = performance.now() - now;
      this.#engine.end(now);
      this.#clear();
      this.#step();
    }
  }

  /** Ends everything at once, for a page that is being left. */
  abandon(): void {
    this.end();
    this.#call?.abort();
    this.#stop();
  }

  /** Notes how late the last nudge is in the page, and drops it when that is later than it may be. */
  noteDrawn(): void {
    const { shown } = this.#account;
    const last = shown.at(-1);
    const word = last && this.#words[last.afterWord];
    if (!word || last.delayMs !== null) {
      return;
    }
    const delayMs = this.#readClock() - word.end;
    const others = shown.slice(0, -1);
    if (delayMs > RULES.latestMs) {
      this.#drawnLate++;
      this.#clear();
      this.#tell({ shown: others, counts: this.#readCounts() });
    } else {
      this.#tell({ shown: [...others, { ...last, delayMs }] });
    }
  }

  /** Does what is due now. */
  #step(): void {
    if (this.#isStopped) {
      return;
    }
    const { judge, readHeard } = this.#options;
    const { words, readTiming } = readHeard();
    const isOver = this.#ahead !== null;
    const now = this.#readClock();
    if (this.#isOn && !this.#hasBegun && !isOver) {
      this.#hasBegun = true;
      judge.begin();
    }
    if (words !== this.#words) {
      this.#words = words;
      this.#engine.hear(words);
    }
    const { lastVoiceAt, level, delayMs, unheardMs } = readTiming();
    const voice = this.#voice.look({ lastVoiceAt, level }, now);
    if (voice) {
      this.#engine.sound(voice.from);
      this.#engine.sound(voice.to);
    }
    const isBehind = (delayMs ?? 0) > MOST_BEHIND_MS || unheardMs > MOST_BEHIND_MS;
    this.#engine.setEnabled(this.#isOn && judge.isReady && !isBehind);
    const silentTo = isOver ? now : this.#voice.readSilence(words.at(-1)?.end ?? now, now);
    this.#toldTo = Math.max(this.#toldTo, silentTo);
    for (const event of this.#engine.tick(this.#toldTo)) {
      if (event.type === 'nudge') {
        this.#show(event.nudge);
      } else if (event.type === 'giveUp') {
        this.#call?.abort();
      } else {
        void this.#ask(event.id, event.input);
      }
    }
    this.#tell({ counts: this.#readCounts(), why: judge.why });
    if (isOver && !this.#engine.waiting) {
      this.#stop();
    }
  }

  /**
   * Asks the judge, and gives the engine what comes of it.
   *
   * @param id - The number of the call.
   * @param input - What to ask.
   */
  async #ask(id: number, input: JudgeInput): Promise<void> {
    const call = new AbortController();
    this.#call = call;
    const askedAt = performance.now();
    const outcome = await askJudge(this.#options.judge, input, call.signal);
    this.#tell({ callTimes: [...this.#account.callTimes, performance.now() - askedAt] });
    if (!call.signal.aborted) {
      this.#engine.reply(id, outcome, this.#readClock());
      this.#step();
    }
  }

  /**
   * Puts a nudge on the screen for six seconds.
   *
   * @param nudge - The nudge.
   */
  #show(nudge: Nudge): void {
    const { kind, afterWord, shownAt } = nudge;
    const shownAtMs = shownAt - (this.#words[0]?.start ?? 0);
    this.#tell({
      shown: [...this.#account.shown, { kind, afterWord, shownAtMs, delayMs: null }],
    });
    this.#options.onNudge(nudge);
    clearTimeout(this.#hide);
    this.#hide = setTimeout(() => this.#clear(), SHOWN_MS);
  }

  /** Takes the nudge off the screen, if there is one. */
  #clear(): void {
    clearTimeout(this.#hide);
    this.#options.onNudge(null);
  }

  /** Stops the clock and lets the judge go. Only the first time counts. */
  #stop(): void {
    if (!this.#isStopped) {
      this.#isStopped = true;
      clearInterval(this.#timer);
      if (this.#hasBegun) {
        this.#options.judge.end();
      }
    }
  }

  /**
   * Says what has changed in the account, if anything has.
   *
   * @param news - What is known now.
   */
  #tell(news: Partial<Account>): void {
    const next = { ...this.#account, ...news };
    if (JSON.stringify(next) !== JSON.stringify(this.#account)) {
      this.#account = next;
      this.#options.onAccount(next);
    }
  }

  /** Reads what has been counted, with the nudges that were drawn too late. */
  #readCounts(): Counts {
    const counts = this.#engine.counts;
    return { ...counts, late: counts.late + this.#drawnLate };
  }

  /**
   * Reads the clock of the answer. It stands still once nothing more is heard, and a call may be open
   * then, so from the end of the answer on time itself is counted.
   */
  #readClock(): number {
    const now =
      this.#ahead === null
        ? this.#options.readHeard().readTiming().now
        : performance.now() - this.#ahead;
    this.#now = Math.max(this.#now, now);
    return this.#now;
  }
}

/** A stretch of time on the clock of the answer. */
interface Stretch {
  readonly from: number;
  readonly to: number;
}

/** Sounds of the microphone as loud as a voice, with no quiet one between them. */
interface LoudSound extends Stretch {
  /** The level of the last of them, or null when it was not seen. */
  readonly level: number | null;
  /** How much of the first of them is filled, and of the last, from 0 to 1. */
  readonly firstFilled: number;
  readonly lastFilled: number;
}

/**
 * Tells a voice from a click.
 *
 * The transcript gives the end of the last 50 ms as loud as a voice, whatever made it, and its level.
 * The engine counts silence from what it is told, so one click told as a voice can cost a nudge. A loud
 * sound is a voice once it has lasted 110 ms, or when it is at least the third short one in a row with
 * no more than 200 ms of quiet between two of them. Any other is a click.
 *
 * A sound seldom begins where 50 ms of the microphone do. One of 100 ms can be heard in three of them,
 * but the first and the last are then less loud than the one between, by as much as they are empty. So
 * how long a sound lasts is read from their levels as well, and not only from how many there are.
 */
class VoiceWatch {
  #sound: LoudSound | null = null;
  /** When the first of the short sounds in a row began, and how many there are with the last sound. */
  #row = { from: 0, count: 0 };
  /** When the last voice ended. */
  #voiceTo = Number.NEGATIVE_INFINITY;
  #lookedAt = 0;

  /**
   * Looks at the last loud sound.
   *
   * @param heard - When it ended, or null when there was none, and the level of the last 50 ms.
   * @param now - The time.
   * @returns From when to when there was a voice, when the last sound is one and has grown, or null.
   */
  look(
    { lastVoiceAt, level }: { readonly lastVoiceAt: number | null; readonly level: number },
    now: number,
  ): Stretch | null {
    const lookedAt = this.#lookedAt;
    this.#lookedAt = now;
    const last = this.#sound;
    if (lastVoiceAt === null || lastVoiceAt <= (last?.to ?? 0)) {
      return null;
    }
    const start = lastVoiceAt - SOUND_MS;
    // Whole sounds that came since the last look and were not seen are taken for loud ones.
    const seenTo = Math.max(last?.to ?? 0, lookedAt - SOUND_MS);
    const unseen = Math.max(0, Math.floor((start - seenTo) / SOUND_MS));
    this.#add({
      from: start - unseen * SOUND_MS,
      to: lastVoiceAt,
      // The level is that of the last 50 ms, which may have been quiet again.
      level: unseen === 0 && level > 0 && now - lastVoiceAt < SOUND_MS ? level : null,
    });
    if (!this.#isVoice()) {
      return null;
    }
    this.#voiceTo = lastVoiceAt;
    return { from: this.#row.from, to: lastVoiceAt };
  }

  /**
   * Reads up to when the engine may be told that there has been silence. That is now, unless it is too
   * early to say that the person has been silent for as long as a nudge takes: then it is the moment
   * before that, at which the judge can be asked but no nudge shown. There are two reasons. A sound is
   * known only once it is over, so a voice may have begun in the last 50 ms. And after a loud sound it
   * takes a moment to see whether it was a click.
   *
   * While a sound of more than 50 ms goes on and does not fade, the person has most likely begun to
   * speak, and a call would be wasted. It is then the moment before the judge is asked.
   *
   * @param wordsTo - When the last word ended.
   * @param now - The time.
   */
  readSilence(wordsTo: number, now: number): number {
    const sound = this.#sound;
    const quietFrom = Math.max(wordsTo, this.#voiceTo);
    const isLongEnoughAt = quietFrom + RULES.stallMs;
    if (sound && !this.#isVoice() && sound.to > quietFrom && this.#row.from < isLongEnoughAt) {
      const isGoingOn = lengthOf(sound) > SOUND_MS && sound.lastFilled === 1;
      if (isGoingOn && now < sound.to + SOUND_MS + STEP_MS) {
        return Math.min(now, quietFrom + RULES.askAfterMs - 1);
      }
      if (now < sound.to + LONGEST_DIP_MS + SOUND_MS) {
        return Math.min(now, isLongEnoughAt - 1);
      }
    }
    return now < isLongEnoughAt + SOUND_MS ? Math.min(now, isLongEnoughAt - 1) : now;
  }

  /**
   * Adds what was heard to the last sound when it follows without a quiet 50 ms, and else begins a new
   * one, which is in a row with the last when that was short and is near.
   *
   * @param heard - From when to when it was loud, and how loud at the end.
   */
  #add({ from, to, level }: Stretch & Pick<LoudSound, 'level'>): void {
    const last = this.#sound;
    if (last && from - last.to < SOUND_MS) {
      const isSecond = last.to - last.from <= SOUND_MS;
      this.#sound = {
        from: last.from,
        to,
        level,
        firstFilled: isSecond ? readFilled(last.level, level) : last.firstFilled,
        lastFilled: readFilled(level, last.level),
      };
      return;
    }
    const isInRow = last && from - last.to <= LONGEST_DIP_MS && lengthOf(last) < SHORTEST_VOICE_MS;
    this.#row = isInRow ? { ...this.#row, count: this.#row.count + 1 } : { from, count: 1 };
    this.#sound = { from, to, level, firstFilled: 1, lastFilled: 1 };
  }

  /** Tells whether the last loud sound is a voice. */
  #isVoice(): boolean {
    const isLong = this.#sound !== null && lengthOf(this.#sound) >= SHORTEST_VOICE_MS;
    return isLong || this.#row.count >= FEWEST_SHORT_SOUNDS;
  }
}

/**
 * Reads how much of 50 ms at the edge of a sound is filled, from how loud they are beside the 50 ms
 * next to them. A level is a root mean square, so half as much sound has half the square.
 *
 * @param edge - The level at the edge.
 * @param beside - The level next to it.
 * @returns The part of it, or 1 when a level is not known.
 */
function readFilled(edge: number | null, beside: number | null): number {
  return edge === null || beside === null ? 1 : Math.min(1, (edge / beside) ** 2);
}

/**
 * Works out how long a sound lasted, to a millisecond.
 *
 * @param sound - The sound.
 */
function lengthOf({ from, to, firstFilled, lastFilled }: LoudSound): number {
  return Math.round(to - from - (2 - firstFilled - lastFilled) * SOUND_MS);
}
