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
/** Loud sounds that reach over less than this are a click: one or two of 50 ms, and no word. */
const SHORTEST_VOICE_MS = 150;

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
    const { lastVoiceAt, delayMs, unheardMs } = readTiming();
    const voice = this.#voice.look(lastVoiceAt, now);
    if (voice) {
      this.#engine.sound(voice.from);
      this.#engine.sound(voice.to);
    }
    if (!isOver && this.#voice.isUnsure(words.at(-1)?.end ?? now, now)) {
      return;
    }
    const isBehind = (delayMs ?? 0) > MOST_BEHIND_MS || unheardMs > MOST_BEHIND_MS;
    this.#engine.setEnabled(this.#isOn && judge.isReady && !isBehind);
    for (const event of this.#engine.tick(now)) {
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

/** A stretch of sounds as loud as a voice, on the clock of the answer. */
interface Stretch {
  readonly from: number;
  readonly to: number;
}

/**
 * Tells a voice from a click.
 *
 * The transcript gives one moment: the end of the last sound as loud as a voice, whatever made it. The
 * engine counts silence from what it is told, so one click told as a voice can cost a nudge. A stretch
 * is a voice once it reaches over 150 ms. A shorter one is a click when nothing follows it closely.
 */
class VoiceWatch {
  #stretch: Stretch = { from: Number.NEGATIVE_INFINITY, to: Number.NEGATIVE_INFINITY };
  /** When the last stretch that was a voice ended. */
  #voiceTo = Number.NEGATIVE_INFINITY;
  #lookedAt = Number.NEGATIVE_INFINITY;

  /**
   * Looks at the last loud sound.
   *
   * @param lastVoiceAt - When it ended, or null when there was none.
   * @param now - The time.
   * @returns The stretch it belongs to when that is a voice and has grown, or else null.
   */
  look(lastVoiceAt: number | null, now: number): Stretch | null {
    const lookedAt = this.#lookedAt;
    this.#lookedAt = now;
    const { from, to } = this.#stretch;
    if (lastVoiceAt === null || lastVoiceAt <= to) {
      return null;
    }
    const start = lastVoiceAt - SOUND_MS;
    // Sounds may have come unseen since the last look, so a stretch may be older than its last sound.
    const isNew = start - to > LONGEST_DIP_MS;
    this.#stretch = {
      from: isNew ? Math.max(to, Math.min(start, lookedAt - SOUND_MS)) : from,
      to: lastVoiceAt,
    };
    if (!this.#isVoice()) {
      return null;
    }
    this.#voiceTo = lastVoiceAt;
    return this.#stretch;
  }

  /**
   * Tells whether it is too early to say that the person has been silent for as long as a nudge takes.
   * There are two reasons. A sound is known only once it is over, so a voice may have begun in the last
   * 50 ms. And after a loud sound in the silence it takes a moment to see whether it was a click.
   *
   * @param wordsTo - When the last word ended.
   * @param now - The time.
   */
  isUnsure(wordsTo: number, now: number): boolean {
    const { from, to } = this.#stretch;
    const quietFrom = Math.max(wordsTo, this.#voiceTo);
    const isLongEnoughAt = quietFrom + RULES.stallMs;
    const mayBeSpeaking = now >= isLongEnoughAt && now < isLongEnoughAt + SOUND_MS;
    const mayBeClick = !this.#isVoice() && to > quietFrom && from < isLongEnoughAt;
    return mayBeSpeaking || (mayBeClick && now < to + LONGEST_DIP_MS + SOUND_MS);
  }

  /** Tells whether the last stretch is a voice. */
  #isVoice(): boolean {
    return this.#stretch.to - this.#stretch.from >= SHORTEST_VOICE_MS;
  }
}
