import type { redact } from '../redact/redact.ts';
import type { checkedLine } from './line.ts';
import { findQuote, findResultMarker } from './quotes.ts';
import { isMissingPart, NUDGES, type NudgeRule, RULES } from './rules.ts';
import {
  type FailureKind,
  type Judge,
  JudgeFailure,
  type JudgeInput,
  type JudgeReply,
  type Nudge,
  type Part,
  type Said,
  type Span,
  type Word,
} from './types.ts';

/** What came of one call to the judge. */
export type JudgeOutcome =
  { readonly said: JudgeReply } | { readonly failure: FailureKind; readonly reason: string };

/** The harness supplies both checks so the prepared sample loads neither. */
interface TrialChecks {
  readonly stopTopicsOnly?: boolean;
  readonly redact: typeof redact;
  readonly checkedLine: typeof checkedLine;
}

/** Supplied by the live judge only when the hold allows a topic. */
export interface StopLines {
  readonly readRedacted: () => string;
  readonly checkedLine: typeof checkedLine;
}

/** A proposed sentence belongs to the same call and pause as its evidence. */
interface Draft {
  readonly id: number;
  readonly askedAt: number;
  readonly repliedAt: number;
  readonly draft: string | null;
  readonly heard: string;
}

/** Only the replay harness receives this detail, never part of a saved nudge. */
export interface TrialLine extends Omit<Draft, 'heard'> {
  readonly stopOpensAt: number | null;
  readonly fallback: 'late' | 'absent' | 'rejected' | 'corrected' | null;
}

interface Display {
  readonly type: 'nudge';
  readonly nudge: Nudge;
  readonly trial?: TrialLine;
  /** Lets the page check the deadline again before putting the line on screen. */
  readonly stopOpensAt?: number;
}

/** What the engine wants done. */
export type EngineEvent =
  /** Ask the judge, and hand its answer to `reply` with this id. */
  | { readonly type: 'ask'; readonly id: number; readonly input: JudgeInput }
  /** Stop waiting for this call. Its reply would be ignored. */
  | { readonly type: 'giveUp'; readonly id: number }
  | Display;

/** What an answer has cost and lost so far. */
export interface Counts {
  calls: number;
  /** Calls lost, by kind. */
  error: number;
  timeout: number;
  malformed: number;
  /** Nudges dropped because they would have come too late. */
  late: number;
  /** Nudges dropped because the person was speaking again. */
  overSpeech: number;
  /** Quotes that are not in the transcript. */
  quotesNotFound: number;
}

/** The silence after a word, for as long as that word is the last one known. */
interface Pause {
  /** When the last word ended. Lateness counts from here. */
  endedAt: number;
  /** When both the transcript and the microphone fell silent. */
  silentFrom: number;
  /** When the silence became a stall, or null while it has not. */
  stalledAt: number | null;
  asked: boolean;
  /** How often the judge may still be asked about the result because the person has stopped. */
  stopCallsLeft: number;
  /** Whether a reply that can be relied on has looked for the result in the words before it. */
  isResultJudged: boolean;
  /** Kept only for reuse of a sound result judgement at this stop. */
  resultDraft?: Draft;
  resultWasPresent?: boolean;
  stopLine?: { readonly redacted: string; readonly draft: string };
}

/** The words the judge was given, and the pause it was asked in. */
interface Heard {
  readonly words: readonly Word[];
  readonly pause: Pause;
}

/** Where each part was said, in words that were found. */
type Places = Readonly<Record<Part, Span | null>>;

/**
 * Decides which nudge to show during one answer, and when. It holds no timer and makes no call:
 * it is told what was heard and what time it is, and says what it wants done.
 *
 * All times are milliseconds on one clock, the one the word timings use. Call `tick` often, and
 * straight after `reply`: a nudge can only appear when it is called.
 */
export class NudgeEngine {
  readonly #question: string;
  readonly #stopLines?: () => StopLines | undefined;
  readonly #trial: TrialChecks | false;
  readonly #askAfterMs: number;
  readonly #asks: readonly Part[];
  readonly #counts: Counts = {
    calls: 0,
    error: 0,
    timeout: 0,
    malformed: 0,
    late: 0,
    overSpeech: 0,
    quotesNotFound: 0,
  };
  readonly #shown: Pick<Nudge, 'kind' | 'shownAt'>[] = [];
  /** For each part, every quote of a reply that was in the words the judge had been given. */
  readonly #quotes: Readonly<Record<Part, Set<string>>> = {
    ownPart: new Set(),
    specifics: new Set(),
    result: new Set(),
  };
  #words: readonly Word[] = [];
  #lastSoundAt = Number.NEGATIVE_INFINITY;
  #pause: Pause | null = null;
  #open:
    | (Heard &
        Pick<JudgeInput, 'asks'> & {
          readonly id: number;
          readonly askedAt: number;
          readonly stopOnly: boolean;
          stopText?: string;
          readonly heard: string;
        })
    | null = null;
  #judged: (Heard & { readonly places: Places; readonly trial?: Draft }) | null = null;
  #endedAt = Number.POSITIVE_INFINITY;
  #enabled = true;
  #reservedAt: number | null = null;

  /**
   * @param about - The question, its parts and any known delay for scripted playback.
   *   The harness always measures the live schedule, even with stand-in replies.
   */
  constructor(about: {
    question: string;
    asks: readonly Part[];
    playbackDelayMs?: number | undefined;
    trial?: TrialChecks | false;
    stopLines?: () => StopLines | undefined;
  }) {
    const delay = about.playbackDelayMs ?? 0;
    this.#askAfterMs = Math.min(RULES.askAfterMs, Math.max(0, RULES.stallMs - delay));
    this.#stopLines = about.stopLines;
    this.#trial = about.trial ?? false;
    this.#question = this.#trial ? this.#trial.redact(about.question) : about.question;
    this.#asks = about.asks;
  }

  /** What has been counted so far, as a copy. */
  get counts(): Counts {
    return { ...this.#counts };
  }

  /** Whether a call to the judge is still open. */
  get waiting(): boolean {
    return this.#open !== null;
  }

  /**
   * Takes the transcript. Each one replaces the one before it.
   *
   * @param words - Every word of the answer so far, in order.
   */
  hear(words: readonly Word[]): void {
    if (this.#open?.stopText !== undefined || this.#pause?.stopLine) {
      if (
        words.map(({ text }) => text).join(' ') !== this.#words.map(({ text }) => text).join(' ')
      ) {
        this.#forgetStopLine();
      }
    }
    this.#words = words;
    const last = words.at(-1);
    if (!last) {
      return;
    }
    if (this.#pause && !isAfter(last, this.#pause)) {
      // The same word, corrected.
      this.#pause.endedAt = last.end;
      this.#pause.silentFrom = Math.max(this.#pause.silentFrom, last.end);
      return;
    }
    this.#pause = {
      endedAt: last.end,
      silentFrom: Math.max(last.end, this.#lastSoundAt),
      stalledAt: null,
      asked: false,
      stopCallsLeft: RULES.mostStopCalls,
      isResultJudged: false,
    };
  }

  /**
   * Notes that the microphone picked up a voice. The transcript is slower than the voice, so this
   * is what tells a slow transcript from a silence.
   *
   * @param at - When the level was that of speech.
   */
  sound(at: number): void {
    if (this.#open?.stopText !== undefined || this.#pause?.stopLine) this.#forgetStopLine();
    this.#noteStalls(at);
    this.#lastSoundAt = Math.max(this.#lastSoundAt, at);
    for (const pause of this.#pauses()) {
      if (pause.stalledAt === null) {
        pause.silentFrom = Math.max(pause.silentFrom, at);
      }
    }
  }

  /**
   * Turns nudges on or off, before or during an answer.
   *
   * @param enabled - False to ask and show nothing.
   */
  setEnabled(enabled: boolean): void {
    if (!enabled) this.#forgetStopLine();
    this.#enabled = enabled;
  }

  /** A correction or a switch going off retires wording, even if a reply is still in flight. */
  #forgetStopLine(): void {
    if (this.#open) delete this.#open.stopText;
    if (this.#pause) delete this.#pause.stopLine;
  }

  /**
   * Ends the answer. Nothing more is asked or shown, but a call still open is counted when it comes
   * back, so go on calling `tick` while `waiting` is true.
   *
   * @param at - When the answer ended.
   */
  end(at: number): void {
    this.#endedAt = Math.min(this.#endedAt, at);
  }

  /**
   * Takes what came of a call. Call `tick` straight afterwards.
   *
   * @param id - The id the call was asked with. A call already given up is ignored.
   * @param outcome - What the judge said, or how it failed.
   * @param now - The time.
   */
  reply(id: number, outcome: JudgeOutcome, now: number): void {
    const open = this.#open;
    if (open?.id !== id) {
      return;
    }
    this.#open = null;
    if (now - open.askedAt >= RULES.giveUpMs) {
      this.#counts.timeout++;
    } else if ('failure' in outcome) {
      this.#counts[outcome.failure]++;
    } else {
      const { words, pause, asks } = open;
      const isSure = this.#learn(words, outcome.said);
      const trial =
        this.#trial && isSure
          ? {
              id,
              askedAt: open.askedAt,
              repliedAt: now,
              heard: open.heard,
              draft: outcome.said.draft ?? null,
            }
          : undefined;
      if (asks.includes('result')) {
        // A positive judgement cannot become a missing result if its quote is edited away.
        if (trial && outcome.said.result === null) pause.resultDraft = trial;
        if (isSure && this.#stopLines?.()) {
          pause.resultWasPresent = outcome.said.result !== null;
          if (open.stopText !== undefined && !pause.resultWasPresent && outcome.said.draft) {
            pause.stopLine = { redacted: open.stopText, draft: outcome.said.draft };
          }
        }
        pause.isResultJudged ||= isSure;
        // A result that nobody said leaves it unsure whether there is one.
        pause.stopCallsLeft = isSure || outcome.said.result === null ? pause.stopCallsLeft : 0;
      }
      // A stop call only checks the result. It cannot decide an earlier ordinary gap.
      this.#judged =
        isSure && !(open.stopOnly && (this.#trial || this.#stopLines?.()))
          ? { words, pause, places: this.#known(words), trial }
          : null;
    }
  }

  /**
   * Looks at the time and says what is to be done now.
   *
   * @param now - The time. It never runs backwards.
   * @returns What to do, in order. Usually nothing.
   */
  tick(now: number): EngineEvent[] {
    const events: EngineEvent[] = [];
    this.#noteStalls(Math.min(now, this.#endedAt));
    if (this.#open && now - this.#open.askedAt >= RULES.giveUpMs) {
      events.push({ type: 'giveUp', id: this.#open.id });
      this.#open = null;
      this.#counts.timeout++;
    }
    const display = this.#decide(now) ?? this.#decideOnStop(now);
    if (display) {
      const { kind, shownAt } = display.nudge;
      this.#shown.push({ kind, shownAt });
      events.push(display);
    }
    const input = this.#ask(now) ?? this.#askOnStop(now);
    if (input) {
      events.push({ type: 'ask', id: this.#counts.calls, input });
    }
    return events;
  }

  /** Count a reserved place even when no camera is available. */
  get #usedPlaces(): number {
    return this.#shown.length + Number(this.#reservedAt !== null);
  }

  /** Only text can follow a reservation. */
  get #lastPlaceAt(): number {
    return this.#shown.at(-1)?.shownAt ?? this.#reservedAt ?? Number.NEGATIVE_INFINITY;
  }

  /**
   * Called only after tick has had first choice of the pause, for an opted-in answer.
   * Never ask for evidence here. If a call was needed it must have returned a sound
   * judgement for this pause, and all evidence must still be in the current words.
   */
  reserveCamera(now: number): boolean {
    const pause = this.#pause;
    const age = now - (this.#words[0]?.start ?? now);
    if (
      !this.#enabled ||
      this.#usedPlaces !== 0 ||
      now >= this.#endedAt ||
      this.#open ||
      !pause ||
      pause.stalledAt === null ||
      this.#lastSoundAt > pause.silentFrom ||
      now > pause.endedAt + RULES.qualifyByMs ||
      this.#words.length < RULES.fewestWords ||
      age < 40_000 ||
      age >= RULES.endingFromMs ||
      (pause.asked && this.#judged?.pause !== pause)
    )
      return false;

    const known = this.#known(this.#words);
    if (!this.#asks.every((part) => known[part] !== null)) return false;
    this.#reservedAt = now;
    return true;
  }

  /**
   * Lists the pauses that still matter.
   *
   * @returns The present pause and those of the call in hand, each once.
   */
  #pauses(): Set<Pause> {
    return new Set(
      [this.#pause, this.#open?.pause, this.#judged?.pause].filter((pause) => pause != null),
    );
  }

  /**
   * Finds the first word spoken after a pause began.
   *
   * @param pause - The pause.
   * @returns Its index, or the number of words when nothing has been said since.
   */
  #resumedWith(pause: Pause): number {
    let index = this.#words.length;
    while (index > 0 && isAfter(this.#words[index - 1] as Word, pause)) {
      index--;
    }
    return index;
  }

  /**
   * Marks each pause that has been silent long enough to be a stall.
   *
   * @param now - The time up to which there has been silence.
   */
  #noteStalls(now: number): void {
    for (const pause of this.#pauses()) {
      const next = this.#words[this.#resumedWith(pause)];
      const stallsAt = pause.silentFrom + RULES.stallMs;
      if (next && next.start < stallsAt) {
        pause.stalledAt = null;
      } else if (now >= stallsAt) {
        pause.stalledAt = stallsAt;
      }
    }
  }

  /**
   * Asks the judge if the person has gone quiet and a nudge could come of it.
   *
   * @param now - The time.
   * @returns What to ask, or null.
   */
  #ask(now: number): JudgeInput | null {
    const pause = this.#pause;
    if (
      !pause ||
      pause.asked ||
      this.#open ||
      !this.#enabled ||
      now >= this.#endedAt ||
      this.#counts.calls >= RULES.mostCalls ||
      now - pause.silentFrom < this.#askAfterMs
    ) {
      return null;
    }
    const asks = this.#partsDue(pause, now);
    if (!asks) {
      return null;
    }
    pause.asked = true;
    return this.#call(pause, asks, now);
  }

  /**
   * Asks about the result alone when the person has stopped without it, as far as is known.
   *
   * @param now - The time.
   * @returns What to ask, or null.
   */
  #askOnStop(now: number): JudgeInput | null {
    const pause = this.#pause;
    if (
      !pause ||
      pause.isResultJudged ||
      pause.stopCallsLeft === 0 ||
      this.#open ||
      this.#counts.calls >= RULES.mostCalls ||
      !this.#findStop(now)
    ) {
      return null;
    }
    pause.stopCallsLeft--;
    return this.#call(pause, ['result'], now, true);
  }

  /**
   * Opens a call about the words so far.
   *
   * @param pause - The pause it is made in.
   * @param asks - The parts to ask about.
   * @param now - The time.
   * @returns What to ask.
   */
  #call(pause: Pause, asks: readonly Part[], now: number, stopOnly = false): JudgeInput {
    this.#counts.calls++;
    const text = this.#words.map(({ text }) => text).join(' ');
    const heard = this.#trial ? this.#trial.redact(text).slice(0, 6_000) : text;
    this.#open = {
      id: this.#counts.calls,
      askedAt: now,
      words: this.#words,
      pause,
      asks,
      heard,
      stopOnly,
    };
    const input = { question: this.#question, asks, heard };
    const lines = stopOnly && this.#stopLines?.();
    if (lines) {
      this.#open.stopText = lines.readRedacted();
      return { ...input, earlyStop: true };
    }
    if (!this.#trial) return input;
    // With several parts due, spend the reply budget on evidence alone.
    if (asks.length > 1 || (this.#trial.stopTopicsOnly && !stopOnly)) {
      return { ...input, trial: 'evidence' };
    }
    const earliest = Math.max(
      now,
      pause.silentFrom + RULES.stallMs,
      this.#lastPlaceAt + RULES.apartMs,
    );
    const closing = earliest >= (this.#words[0]?.start ?? now) + RULES.endingFromMs;
    return { ...input, trial: closing ? 'closing' : 'ordinary' };
  }

  /**
   * Finds the nudge for somebody who has stopped before the result is asked for at a pause. There
   * the pause itself is too early to earn it, so the length of the silence does. It counts from the
   * last word or voice, and the order of the table and the number of words have no say in it.
   *
   * @param now - The time.
   * @returns Its row in the table, or null when the person has not stopped, has said the result as
   *   far as is known, or may not be shown it now.
   */
  #findStop(now: number): { rule: NudgeRule; opensAt: number } | null {
    const pause = this.#pause;
    const start = this.#words[0]?.start;
    const rule = NUDGES.find(({ kind }) => kind === 'missing_result');
    if (!pause || start === undefined || !rule || !this.#asks.includes(rule.part)) {
      return null;
    }
    const lastShownAt = this.#lastPlaceAt;
    const opensAt = Math.max(
      Math.max(pause.silentFrom, this.#lastSoundAt) + RULES.stopMs,
      start + RULES.earliestMs,
      lastShownAt + RULES.apartMs,
    );
    const isDue =
      this.#enabled &&
      pause.endedAt < start + rule.from &&
      now >= opensAt &&
      now < Math.min(start + RULES.endingFromMs, this.#endedAt) &&
      this.#usedPlaces < RULES.mostNudges &&
      !this.#wasShown(rule);
    return isDue && isEarned(rule, this.#words, this.#known(this.#words))
      ? { rule, opensAt }
      : null;
  }

  /**
   * Decides on the present silence, once a reply has looked for the result in the words before it.
   *
   * @param now - The time.
   * @returns The nudge to show now, or null.
   */
  #decideOnStop(now: number): Display | null {
    const pause = this.#pause;
    if (!pause?.isResultJudged || pause.resultWasPresent || (this.#trial && !pause.resultDraft))
      return null;
    const stop = this.#findStop(now);
    if (!stop) return null;
    const display = this.#display(
      stop.rule,
      this.#words.length - 1,
      now,
      pause,
      pause.resultDraft,
      stop.opensAt,
    );
    const lines = this.#stopLines?.();
    if (!lines) return display;
    const candidate = pause.stopLine;
    delete pause.stopLine;
    const sentence =
      candidate &&
      now <= stop.opensAt + RULES.qualifyByMs &&
      candidate.redacted === lines.readRedacted()
        ? lines.checkedLine(stop.rule.kind, candidate.draft, this.#question, candidate.redacted)
        : stop.rule.sentence;
    return { ...display, stopOpensAt: stop.opensAt, nudge: { ...display.nudge, sentence } };
  }

  /** Choose words only after the decision. The stop window includes time spent on a lost call. */
  #display(
    rule: NudgeRule,
    afterWord: number,
    shownAt: number,
    pause: Pause,
    trial?: Draft,
    stopOpensAt: number | null = null,
  ): Display {
    const nudge = { kind: rule.kind, sentence: rule.sentence, afterWord, shownAt };
    if (!trial || !this.#trial) return { type: 'nudge', nudge };
    const { checkedLine, redact } = this.#trial;
    const { id, askedAt, repliedAt, heard, draft } = trial;
    // A second kind may reuse the evidence, never the first kind's wording.
    if (pause.resultDraft === trial) {
      pause.resultDraft = { ...trial, heard: '', draft: null };
    }
    let fallback: TrialLine['fallback'] = null;
    if (shownAt > (stopOpensAt ?? pause.endedAt) + RULES.qualifyByMs) {
      fallback = 'late';
    } else if (draft === null) {
      fallback = 'absent';
    } else if (checkedLine(rule.kind, draft, this.#question, heard) === rule.sentence) {
      fallback = 'rejected';
    } else {
      const current = redact(this.#words.map(({ text }) => text).join(' '));
      nudge.sentence = checkedLine(rule.kind, draft, this.#question, current);
      if (nudge.sentence === rule.sentence) fallback = 'corrected';
    }
    return {
      type: 'nudge',
      nudge,
      trial: { id, askedAt, repliedAt, draft, stopOpensAt, fallback },
    };
  }

  /**
   * Asks only about parts that can affect this pause. A shown kind can still take
   * priority over a later one. A recent result can still avert a request to wrap up.
   *
   * @returns The parts to check, or null when no unshown nudge could be earned.
   */
  #partsDue(pause: Pause, now: number): readonly Part[] | null {
    const words = this.#words;
    const from = Math.max(now, pause.silentFrom + RULES.stallMs);
    const rules = this.#inTime(words, from, pause.endedAt + RULES.qualifyByMs);
    if (rules.length === 0) {
      return null;
    }
    const known = this.#known(words);
    const possible = rules.filter((rule) => isEarned(rule, words, known));
    if (!possible.some((rule) => !this.#wasShown(rule))) {
      return null;
    }
    const parts = this.#asks.filter((part) => possible.some((rule) => rule.part === part));
    // Wrap-up applies even to questions without a result. Keep their existing judge check.
    return parts.length ? parts : this.#asks;
  }

  /** Check the spoken span as well as the wire length since lookup ignores spacing. */
  #evidence(words: readonly Word[], quote: string): Span | null {
    const span = findQuote(words, quote);
    return this.#trial && span && span.toWord - span.fromWord >= 8 ? null : span;
  }

  /**
   * Keeps every quote of a reply that is in the transcript, and counts those that are not.
   *
   * @param words - The words the judge was given.
   * @param said - Its reply.
   * @returns False when a quote cannot be found, so that the reply is not to be acted on.
   */
  #learn(words: readonly Word[], said: Said): boolean {
    let isSure = true;
    for (const part of this.#asks) {
      const quote = said[part];
      if (quote === null) {
        continue;
      }
      if (this.#evidence(words, quote)) {
        this.#quotes[part].add(quote);
      } else {
        this.#counts.quotesNotFound++;
        isSure = false;
      }
    }
    return isSure;
  }

  /**
   * Finds what is known to have been said: the parts that replies have quoted, and a plain marker
   * of a result. A transcript can change, so each quote is looked for again every time.
   *
   * @param words - The words to look in.
   * @returns The last place each part was said, or null when none of its quotes is there.
   */
  #known(words: readonly Word[]): Places {
    const places: Record<Part, Span | null> = {
      ownPart: null,
      specifics: null,
      result: findResultMarker(words),
    };
    for (const part of this.#asks) {
      for (const quote of this.#quotes[part]) {
        const found = this.#evidence(words, quote);
        if (found && found.toWord > (places[part]?.toWord ?? -1)) {
          places[part] = found;
        }
      }
    }
    return places;
  }

  /**
   * Decides on the pause that was last judged.
   *
   * @param now - The time.
   * @returns The nudge to show now, or null.
   */
  #decide(now: number): Display | null {
    const judged = this.#judged;
    if (!judged) {
      return null;
    }
    const { pause, words } = judged;
    const deadline = pause.endedAt + RULES.qualifyByMs;
    const stalled = pause.stalledAt !== null && pause.stalledAt <= deadline;
    const rule = this.#enabled && stalled ? this.#due(judged, Math.min(now, deadline)) : null;
    if (now <= deadline && !rule) {
      // The stall, or the time of a nudge, may still come.
      return null;
    }
    this.#judged = null;
    if (!rule) {
      return null;
    }
    if (now > pause.endedAt + RULES.latestMs) {
      this.#counts.late++;
      return null;
    }
    if (now >= this.#endedAt) {
      return null;
    }
    // Beyond the original window even one new word or a voice ahead of the transcript
    // cancels the nudge. Extra time is for the reply alone, never for earning a new kind.
    const resumed = this.#words.length - this.#resumedWith(pause);
    if (
      resumed > RULES.mostWordsSince ||
      (now > deadline && (resumed > 0 || this.#lastSoundAt > pause.silentFrom))
    ) {
      this.#counts.overSpeech++;
      return null;
    }
    if (this.#trial && this.#words !== words) {
      // A correction can invalidate an earned line, never earn a different one on this reply.
      const live = this.#due(
        { words: this.#words, places: this.#known(this.#words) },
        Math.min(now, deadline),
      );
      if (live?.kind !== rule.kind) return null;
    }
    return this.#display(rule, words.length - 1, now, pause, judged.trial);
  }

  /**
   * Picks the one nudge a pause has earned.
   *
   * @param judged - The words of the pause and where each part was said.
   * @param at - The time to judge by.
   * @returns Its row in the table, or null when it has earned none that may be shown.
   */
  #due(
    { words, places }: { words: readonly Word[]; places: Places },
    at: number,
  ): NudgeRule | null {
    const candidate = this.#inTime(words, at, at).find((rule) => isEarned(rule, words, places));
    return candidate && !this.#wasShown(candidate) ? candidate : null;
  }

  /**
   * Lists the nudges that may be considered at some moment of a stretch of time, as far as the
   * clock, the number of words, the question and the nudges already shown tell.
   *
   * @param words - The words before the pause.
   * @param from - The first moment.
   * @param until - The last moment. None is listed when it is before the first.
   * @returns Their rows, in the order of the table.
   */
  #inTime(words: readonly Word[], from: number, until: number): NudgeRule[] {
    if (words.length < RULES.fewestWords || this.#usedPlaces >= RULES.mostNudges) {
      return [];
    }
    const start = words[0]?.start ?? from;
    const lastShownAt = this.#lastPlaceAt;
    const opensAt = Math.max(from, start + RULES.earliestMs, lastShownAt + RULES.apartMs);
    return NUDGES.filter((rule) => {
      const firstAt = Math.max(opensAt, start + rule.from);
      const isStillOpen =
        !isMissingPart(rule) ||
        (this.#asks.includes(rule.part) && firstAt < start + RULES.endingFromMs);
      return isStillOpen && firstAt <= until;
    });
  }

  /**
   * Tells whether a nudge has been shown in this answer.
   *
   * @param rule - Its row in the table.
   * @returns True when one of its kind has.
   */
  #wasShown({ kind }: NudgeRule): boolean {
    return this.#shown.some((nudge) => nudge.kind === kind);
  }
}

/**
 * Tells whether a word was spoken after a pause began.
 *
 * @param word - The word.
 * @param pause - The pause.
 * @returns False for the last word before it, also when that word begins and ends at once.
 */
function isAfter(word: Word, pause: Pause): boolean {
  return word.start >= pause.endedAt && word.end > pause.endedAt;
}

/**
 * Tells whether an answer has earned a nudge, leaving aside when it may be shown.
 *
 * @param rule - The row of the nudge in the table.
 * @param words - The words of the answer so far.
 * @param places - Where each part was said.
 * @returns True when its part is missing or, for `wrap_up`, when no result has been said or enough
 *   words have passed since.
 */
function isEarned(rule: NudgeRule, words: readonly Word[], places: Places): boolean {
  if (isMissingPart(rule)) {
    return places[rule.part] === null;
  }
  return !places.result || words.length - 1 - places.result.toWord >= RULES.wordsAfterResult;
}

/**
 * Checks that a reply has the promised shape. It may have crossed a network.
 *
 * @param reply - What the judge returned.
 * @param asks - The parts it was asked about.
 * @returns True when each of those parts is a quote or null.
 */
function isSaid(reply: unknown, asks: readonly Part[]): reply is Said {
  if (typeof reply !== 'object' || reply === null) {
    return false;
  }
  const parts = reply as Record<string, unknown>;
  return asks.every((part) => parts[part] === null || typeof parts[part] === 'string');
}

/**
 * Asks a judge and turns whatever happens into an outcome. It never throws, and it stops waiting
 * when the signal is aborted, even if the judge does not.
 *
 * @param judge - Who to ask.
 * @param input - What to ask.
 * @param signal - Aborted when the call has taken too long.
 * @returns What was said, or how the call was lost.
 */
export async function askJudge(
  judge: Judge,
  input: JudgeInput,
  signal: AbortSignal,
): Promise<JudgeOutcome> {
  const timeout = { failure: 'timeout', reason: 'No reply in time.' } as const;
  if (signal.aborted) {
    return timeout;
  }
  let giveUp = (): void => {};
  const tooLate = new Promise<JudgeOutcome>((resolve) => {
    giveUp = () => resolve(timeout);
    signal.addEventListener('abort', giveUp, { once: true });
  });
  /**
   * Makes the call.
   *
   * @returns What came of it.
   */
  const call = async (): Promise<JudgeOutcome> => {
    try {
      const said = await judge.judge(input, signal);
      return isSaid(said, input.asks)
        ? { said }
        : { failure: 'malformed', reason: 'The reply does not say which parts were said.' };
    } catch (error) {
      if (signal.aborted) {
        return timeout;
      }
      return {
        failure: error instanceof JudgeFailure ? error.kind : 'error',
        reason: error instanceof Error ? error.message : 'The judge failed.',
      };
    }
  };
  try {
    return await Promise.race([call(), tooLate]);
  } finally {
    signal.removeEventListener('abort', giveUp);
  }
}
