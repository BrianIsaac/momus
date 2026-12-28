/** One word as it was heard. Times are milliseconds on the clock of the answer. */
export interface Word {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** A run of words, by index, both ends included. */
export interface Span {
  readonly fromWord: number;
  readonly toWord: number;
}

/** What an answer can be asked to hold. */
export type Part = 'ownPart' | 'specifics' | 'result';

/** For each part: the exact words that say it, or null when it has not been said. */
export type Said = Readonly<Record<Part, string | null>>;

/** What a nudge can be about. */
export type NudgeKind = 'missing_own_part' | 'missing_specifics' | 'missing_result' | 'wrap_up';

/** Evidence stays separate from any proposed wording in a trial reply. */
export type JudgeReply = Said & { readonly draft?: string | null };

/** Which wording to request during replay. Omit for quotes alone. */
export type TrialMode = 'ordinary' | 'closing' | 'evidence';

/** What the judge is told. */
export interface JudgeInput {
  readonly question: string;
  readonly asks: readonly Part[];
  readonly heard: string;
  /** Only a dedicated result call at an early stop may request a topic in the app. */
  readonly earlyStop?: true;
  readonly trial?: TrialMode;
}

/** Says which parts have been said so far. The engine decides whether a line is due. */
export interface Judge {
  /**
   * Reads the answer so far.
   *
   * @param input - The question, the parts it asks for and the words heard.
   * @param signal - Aborted when nobody waits for the reply any more.
   * @returns The words that say each part.
   * @throws {JudgeFailure} When there is no reply that can be used.
   */
  judge(input: JudgeInput, signal: AbortSignal): Promise<JudgeReply>;
}

/** The ways a call to the judge can be lost. */
export type FailureKind = 'error' | 'timeout' | 'malformed';

/** A call to the judge that gave nothing to go by, with the kind it is counted under. */
export class JudgeFailure extends Error {
  readonly kind: FailureKind;

  /**
   * @param kind - What the failure is counted as.
   * @param message - The reason, in a sentence that holds nothing the person said.
   */
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.name = 'JudgeFailure';
    this.kind = kind;
  }
}

/** A nudge that is on screen. */
export interface Nudge {
  readonly kind: NudgeKind;
  readonly sentence: string;
  /** The index of the last word before the pause that earned it. */
  readonly afterWord: number;
  readonly shownAt: number;
}
