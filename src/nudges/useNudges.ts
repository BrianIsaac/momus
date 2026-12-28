import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { askJudge, type Counts, NudgeEngine, type StopLines } from '../../shared/nudge/engine';
import { findResultMarker } from '../../shared/nudge/quotes';
import { RULES, ruleFor } from '../../shared/nudge/rules';
import type { Judge, JudgeInput, Nudge, NudgeKind, Part, Word } from '../../shared/nudge/types';
import type { Loudness, LoudStretch, Stretch, Transcript } from '../transcription/useTranscript';

/** How long a nudge stays on the screen. */
export const SHOWN_MS = 6_000;
/** No call is made and no nudge is shown while the words are further behind the voice than this. */
const MOST_BEHIND_MS = 2_000;
/** A nudge for somebody who has stopped is dropped when it is drawn this long after it was decided. */
const MOST_DRAWING_MS = 1_000;
/** How often the engine is told the time. A sound of the microphone lasts twice as long. */
const STEP_MS = 25;

/** The length of one sound of the microphone. */
const SOUND_MS = 50;
/** Quiet that is shorter than this does not end a sound. */
const SHORTEST_QUIET_MS = 40;
/** Sounds with more quiet than this between them do not belong to one row. */
const LONGEST_QUIET_MS = 200;
/** A row whose sounds last this long together is a voice. */
const SHORTEST_VOICE_MS = 80;
/** A row of this many sounds is a voice, however short they are. */
const FEWEST_VOICE_SOUNDS = 3;

const NOTHING_COUNTED: Counts = {
  calls: 0,
  error: 0,
  timeout: 0,
  malformed: 0,
  late: 0,
  overSpeech: 0,
  quotesNotFound: 0,
};

/**
 * What is known of an answer while it is being given. `useTranscript` gives it. Without `readLoudness`
 * all of a sound of 50 ms is taken to be loud when any of it is.
 */
export type HeardAnswer = Pick<Transcript, 'phase' | 'words' | 'readTiming'> &
  Partial<Pick<Transcript, 'readLoudness'>>;

/** A judge for one answer, which may have to be made ready before it can be asked. */
export interface AnswerJudge extends Judge {
  /** Present only if the backend made room for wording at an early stop. */
  readonly stopLines?: StopLines | undefined;
  /** A scripted reply can be timed to reach the page just as the pause becomes a stall. */
  readonly playbackDelayMs?: number;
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
  /** Lets the bench describe what was shown without retaining the words. */
  readonly adaptiveResult?: true;
  /** Why no nudge can come, when the judge was refused. */
  readonly why: string | null;
}

const NOTHING_YET: Account = { counts: NOTHING_COUNTED, callTimes: [], shown: [], why: null };

interface Opportunity {
  /** On the page clock, for comparison with the last picture. */
  readonly at: number;
  /** Time since the first word, on the answer clock. */
  readonly ageMs: number;
}

/** The nudges of the answer in hand, and what can be done with them. */
export interface Nudges {
  /** The nudge to show now, for `Nudge.tsx`, or null. */
  readonly nudge: Nudge | null;
  /** A reserved pause, separate from the record of shown text. */
  readonly opportunity: Opportunity | null;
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
  readonly cameraReminders?: boolean;
  readonly question: { readonly text: string; readonly asks: readonly Part[] };
  readonly newJudge: () => AnswerJudge;
}): Nudges {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const [nudge, setNudge] = useState<Nudge | 'pending' | null>(null);
  const [opportunity, setOpportunity] = useState<Opportunity | 'pending' | null>(null);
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
      cameraReminders: latest.current.cameraReminders === true,
      onOpportunity: (next) => run.current === made && setOpportunity(next),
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
      run.current?.noteDrawn(options.heard.words);
    }
  }, [nudge, options.heard.words]);

  useLayoutEffect(() => {
    if (opportunity === 'pending') run.current?.checkOpportunity();
  }, [opportunity]);

  const setOn = useCallback((next: boolean): void => {
    wanted.current = next;
    setIsOn(next);
    run.current?.setOn(next);
  }, []);

  return {
    nudge: nudge === 'pending' ? null : nudge,
    opportunity: opportunity === 'pending' ? null : opportunity,
    isOn,
    setOn,
    account,
  };
}

/** What one answer needs to have its nudges. */
interface RunOptions {
  readonly question: { readonly text: string; readonly asks: readonly Part[] };
  readonly judge: AnswerJudge;
  readonly isOn: boolean;
  readonly cameraReminders: boolean;
  readonly onOpportunity: (next: Opportunity | 'pending' | null) => void;
  readonly readHeard: () => HeardAnswer;
  readonly onNudge: (nudge: Nudge | 'pending' | null) => void;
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
  #reserved: { at: number; now: number; words: readonly Word[] } | null = null;
  #pendingStop: {
    nudge: Nudge;
    opensAt: number;
    words: readonly Word[];
    redacted?: string;
  } | null = null;
  #visibleTopic: readonly Word[] | null = null;
  /** Nudges that the engine gave in time and that were in the page too late. */
  #drawnLate = 0;

  /**
   * @param options - What it needs.
   */
  constructor(options: RunOptions) {
    const { question, isOn } = options;
    this.#options = options;
    this.#isOn = isOn;
    this.#engine = new NudgeEngine({
      question: question.text,
      asks: question.asks,
      playbackDelayMs: options.judge.playbackDelayMs,
      stopLines: () => options.judge.stopLines,
    });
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
  noteDrawn(words: readonly Word[]): void {
    const visible = this.#visibleTopic;
    if (visible) {
      if (visible.some((word, index) => word.text !== words[index]?.text)) this.#clear();
      return;
    }
    const { shown } = this.#account;
    const last = shown.at(-1);
    const word = last && this.#words[last.afterWord];
    if (!word || last.delayMs !== null) {
      return;
    }
    const now = this.#readClock();
    const delayMs = now - word.end;
    const decidedMs = last.shownAtMs + (this.#words[0]?.start ?? 0) - word.end;
    const others = shown.slice(0, -1);
    // Only somebody who has stopped is given a nudge after the reply deadline of a pause.
    const latestMs = decidedMs > RULES.latestMs ? decidedMs + MOST_DRAWING_MS : RULES.latestMs;
    if (delayMs > latestMs) {
      this.#drawnLate++;
      this.#clear();
      this.#tell({ shown: others, counts: this.#readCounts() });
    } else if (this.#pendingStop && !this.#drawStop(now)) {
      this.#clear();
      this.#tell({ shown: others });
    } else {
      this.#tell({ shown: [...others, { ...last, delayMs }] });
    }
  }

  /** Publish just one sentence to the polite region, after checking the draw clock. */
  #drawStop(now: number): boolean {
    const pending = this.#pendingStop;
    this.#pendingStop = null;
    if (!pending || !this.#isOn) return false;
    const { words, phase, readTiming } = this.#options.readHeard();
    const { nudge, opensAt, redacted } = pending;
    if (
      (phase !== 'listening' && phase !== 'reconnecting') ||
      now >= (words[0]?.start ?? 0) + RULES.endingFromMs ||
      // VoiceWatch already distinguished clicks from speech through the decision.
      (readTiming().lastVoiceAt ?? 0) > nudge.shownAt ||
      words.length > pending.words.length ||
      !words.length ||
      findResultMarker(words)
    )
      return false;
    const fixed = ruleFor(nudge.kind).sentence;
    const lines = this.#options.judge.stopLines;
    if (
      nudge.sentence !== fixed &&
      lines &&
      now <= opensAt + RULES.qualifyByMs &&
      redacted === lines.readRedacted() &&
      words.length === pending.words.length &&
      words.every((word, index) => word.text === pending.words[index]?.text)
    ) {
      this.#visibleTopic = words;
      this.#tell({ adaptiveResult: true });
      this.#options.onNudge(nudge);
    } else {
      this.#options.onNudge({ ...nudge, sentence: fixed });
    }
    return true;
  }

  /** Recheck the pause just before drawing. A missed opportunity remains spent. */
  checkOpportunity(): void {
    const reserved = this.#reserved;
    if (!reserved) return;
    const { words, phase, readTiming } = this.#options.readHeard();
    const { now, lastVoiceAt } = readTiming();
    const start = words[0]?.start ?? now;
    if (
      phase !== 'listening' ||
      now >= start + RULES.endingFromMs ||
      now > (words.at(-1)?.end ?? 0) + RULES.qualifyByMs ||
      (lastVoiceAt ?? 0) > reserved.now ||
      words.length !== reserved.words.length ||
      words.some((word, i) => word.text !== reserved.words[i]?.text)
    ) {
      this.#clear();
      return;
    }
    this.#options.onOpportunity({ at: reserved.at, ageMs: reserved.now - start });
  }

  /** Does what is due now. */
  #step(): void {
    if (this.#isStopped) {
      return;
    }
    const { judge, readHeard } = this.#options;
    const { phase, words, readTiming, readLoudness } = readHeard();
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
    const heard =
      readLoudness?.(this.#voice.heardTo) ?? guessLoudness(lastVoiceAt, this.#voice, now);
    for (const { from, to } of this.#voice.hear(heard)) {
      this.#engine.sound(from);
      this.#engine.sound(to);
    }
    const isBehind = (delayMs ?? 0) > MOST_BEHIND_MS || unheardMs > MOST_BEHIND_MS;
    const wordsTo = words.at(-1)?.end ?? now;
    // A cough or an "um" is speech without words for as long as the silence lasts. A transcriber that
    // is connected has nothing more to send once it has been quiet for so long, unless it missed a lot.
    const hasCaughtUp =
      phase === 'listening' &&
      now - Math.max(wordsTo, this.#voice.voiceTo) >= RULES.stopMs &&
      this.#voice.measureSince(wordsTo) <= MOST_BEHIND_MS;
    this.#engine.setEnabled(this.#isOn && judge.isReady && (!isBehind || hasCaughtUp));
    const silentTo = isOver ? now : this.#voice.readSilence(wordsTo, now);
    this.#toldTo = Math.max(this.#toldTo, silentTo);
    for (const event of this.#engine.tick(this.#toldTo)) {
      if (event.type === 'nudge') {
        this.#show(event.nudge, event.stopOpensAt);
      } else if (event.type === 'giveUp') {
        this.#call?.abort();
      } else {
        void this.#ask(event.id, event.input);
      }
    }
    if (this.#options.cameraReminders && !isOver) {
      if (this.#reserved) {
        if (
          phase !== 'listening' ||
          (lastVoiceAt ?? 0) > this.#reserved.now ||
          words.length !== this.#reserved.words.length
        )
          this.#clear();
      } else if (this.#toldTo === now && this.#engine.reserveCamera(now) && phase === 'listening') {
        this.#reserved = { at: performance.now(), now, words };
        this.#options.onOpportunity('pending');
        this.#hide = setTimeout(() => this.#clear(), SHOWN_MS);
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
  #show(nudge: Nudge, opensAt?: number): void {
    const { kind, afterWord, shownAt } = nudge;
    const shownAtMs = shownAt - (this.#words[0]?.start ?? 0);
    this.#tell({
      shown: [...this.#account.shown, { kind, afterWord, shownAtMs, delayMs: null }],
    });
    if (opensAt === undefined) {
      this.#options.onNudge(nudge);
    } else {
      this.#pendingStop = {
        nudge,
        opensAt,
        words: this.#words,
        redacted: this.#options.judge.stopLines?.readRedacted(),
      };
      this.#options.onNudge('pending');
    }
    clearTimeout(this.#hide);
    this.#hide = setTimeout(() => this.#clear(), SHOWN_MS);
  }

  /** Takes the nudge off the screen, if there is one. */
  #clear(): void {
    if (this.#reserved) {
      this.#reserved = null;
      this.#options.onOpportunity(null);
    }
    this.#pendingStop = null;
    this.#visibleTopic = null;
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

/** Sounds that belong together, because it is not quiet for long between any two of them. */
interface Row extends Stretch {
  /** When the last of the sounds began. */
  readonly soundFrom: number;
  readonly sounds: number;
  /** How long the sounds before the last one lasted together. */
  readonly loudMs: number;
}

/**
 * Tells a voice from a click, by when it was loud, which the transcript knows to 10 ms.
 *
 * - A sound goes on until it has been quiet for 40 ms. Sounds with no more than 200 ms of quiet between
 *   them are in one row.
 * - A row is a voice once its sounds have lasted 80 ms together, or once it has three of them. What
 *   follows a voice after 40 ms of quiet begins a new row.
 * - Any other row is one click or two.
 *
 * A sound seldom begins where 10 ms do, and those at its edges count whole. So a flat one that lasts
 * between about 60 and 70 ms can be either, by where it begins. The limit is well below the shortest
 * word, because a word is softer at its edges and is not heard for as long as it lasts: silence beats a
 * wrong nudge.
 *
 * The engine is told of voices alone, because it counts silence from the last thing it is told.
 */
class VoiceWatch {
  #row: Row | null = null;
  /** When the last voice ended. */
  #voiceTo = Number.NEGATIVE_INFINITY;
  /** Every voice, in order and without overlaps. */
  readonly #voices: Stretch[] = [];
  #heardTo = 0;

  /** Up to when it has heard the answer. */
  get heardTo(): number {
    return this.#heardTo;
  }

  /** When the last sound it knows of ended. */
  get loudTo(): number {
    return this.#row?.to ?? 0;
  }

  /** When the last voice ended, or minus infinity when there was none. */
  get voiceTo(): number {
    return this.#voiceTo;
  }

  /**
   * Measures how much voice there has been since some time.
   *
   * @param since - The time.
   * @returns The milliseconds of all voices together.
   */
  measureSince(since: number): number {
    const later = this.#voices.slice(this.#voices.findLastIndex(({ to }) => to <= since) + 1);
    return later.reduce((sum, { from, to }) => sum + to - Math.max(from, since), 0);
  }

  /**
   * Takes what has been heard since the last time.
   *
   * @param heard - When it was loud, from `heardTo` on.
   * @returns From when to when there was a voice, for each loud stretch that is one or made its row
   *   one. It ends with the 50 ms of the microphone it ends in, as `Timing.lastVoiceAt` does.
   */
  hear({ heardTo, loud }: Loudness): Stretch[] {
    this.#heardTo = Math.max(this.#heardTo, heardTo);
    const voices: Stretch[] = [];
    for (const stretch of loud) {
      const row = this.#add(stretch);
      if (isVoice(row)) {
        this.#voiceTo = Math.ceil((stretch.loudTo ?? row.to) / SOUND_MS) * SOUND_MS;
        voices.push({ from: row.from, to: this.#voiceTo });
        this.#keep({ from: row.from, to: this.#voiceTo });
      }
    }
    return voices;
  }

  /**
   * Reads up to when the engine may be told that there has been silence. That is now, unless it is too
   * early to say that the person has been silent for as long as a nudge takes: then it is the moment
   * before that, at which the judge can be asked but no nudge shown. There are two reasons. A sound is
   * known only once its 50 ms are over, so a voice may have begun in them. And after a click it takes a
   * moment to see whether more sounds make a voice of it.
   *
   * While a sound of more than 50 ms goes on, the person has most likely begun to speak, and a call
   * would be wasted. It is then the moment before the judge is asked.
   *
   * @param wordsTo - When the last word ended.
   * @param now - The time.
   */
  readSilence(wordsTo: number, now: number): number {
    const row = this.#row;
    const quietFrom = Math.max(wordsTo, this.#voiceTo);
    const isLongEnoughAt = quietFrom + RULES.stallMs;
    if (row && !isVoice(row) && row.to > quietFrom && row.from < isLongEnoughAt) {
      const isGoingOn = row.to === this.#heardTo && row.to - row.soundFrom > SOUND_MS;
      if (isGoingOn) {
        return Math.min(now, quietFrom + RULES.askAfterMs - 1);
      }
      if (this.#heardTo <= row.to + LONGEST_QUIET_MS) {
        return Math.min(now, isLongEnoughAt - 1);
      }
    }
    const isKnown = this.#heardTo >= isLongEnoughAt && now >= isLongEnoughAt + SOUND_MS;
    return isKnown ? now : Math.min(now, isLongEnoughAt - 1);
  }

  /**
   * Keeps a voice, as part of the last one where they overlap or touch.
   *
   * @param voice - From when to when it was heard.
   */
  #keep({ from, to }: Stretch): void {
    const last = this.#voices.at(-1);
    if (last && from <= last.to) {
      this.#voices[this.#voices.length - 1] = { from: last.from, to: Math.max(last.to, to) };
    } else {
      this.#voices.push({ from, to });
    }
  }

  /**
   * Adds a loud stretch to the last sound, or to its row as another sound, or begins a new row with it.
   * What comes after a voice is not in its row, so that a click after a word is still a click.
   *
   * @param stretch - From when to when it was loud.
   * @returns The row it is in.
   */
  #add({ from, to, quietBefore }: LoudStretch): Row {
    const last = this.#row;
    const quiet = last ? from - last.to : Number.POSITIVE_INFINITY;
    if (last && quiet < SHORTEST_QUIET_MS) {
      this.#row = { ...last, to };
    } else if (last && (quietBefore ?? quiet) <= LONGEST_QUIET_MS && !isVoice(last)) {
      const { sounds } = last;
      this.#row = {
        from: last.from,
        to,
        soundFrom: from,
        sounds: sounds + 1,
        loudMs: lengthOf(last),
      };
    } else {
      this.#row = { from, to, soundFrom: from, sounds: 1, loudMs: 0 };
    }
    return this.#row;
  }
}

/**
 * Works out how long the sounds of a row have lasted together.
 *
 * @param row - The row.
 */
function lengthOf({ loudMs, soundFrom, to }: Row): number {
  return loudMs + to - soundFrom;
}

/**
 * Tells whether a row of sounds is a voice.
 *
 * @param row - The row.
 */
function isVoice(row: Row): boolean {
  return lengthOf(row) >= SHORTEST_VOICE_MS || row.sounds >= FEWEST_VOICE_SOUNDS;
}

/**
 * Works out when it was loud from the end of the last loud 50 ms alone. What came before it and was not
 * looked at is taken for loud.
 *
 * @param lastVoiceAt - When the last loud 50 ms ended, or null when there were none.
 * @param known - Up to when the answer has been looked at, and when the last known sound ended.
 * @param now - The time.
 */
function guessLoudness(
  lastVoiceAt: number | null,
  known: { readonly heardTo: number; readonly loudTo: number },
  now: number,
): Loudness {
  const heardTo = Math.floor(now / SOUND_MS) * SOUND_MS;
  if (lastVoiceAt === null || lastVoiceAt <= known.loudTo) {
    return { heardTo, loud: [] };
  }
  // A sound comes a moment after its end, so the clock may have been looked at in between.
  const from = Math.max(known.loudTo, Math.min(known.heardTo, lastVoiceAt - SOUND_MS));
  return { heardTo, loud: [{ from, to: lastVoiceAt }] };
}
