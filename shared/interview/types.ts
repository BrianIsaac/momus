/** Where a session has got to. */
export type SessionStage = 'preparing' | 'ready' | 'live' | 'finished';

/** Where the question in hand has got to, while the session is live. */
export type QuestionStep = 'asking' | 'answering' | 'reviewing' | 'done';

/** The interview is on one of its questions. `question` counts from 0. */
export interface LiveState {
  readonly stage: 'live';
  readonly question: number;
  readonly step: QuestionStep;
}

/** The whole state of an interview, kept as one value so that no two parts can disagree. */
export type InterviewState = { readonly stage: Exclude<SessionStage, 'live'> } | LiveState;

/** The kind of interview being practised. */
export type Round = 'recruiter' | 'manager' | 'technical' | 'final';

/** What a question can ask the person to say. */
export type AskedPart = 'ownPart' | 'specifics' | 'result';

/** What the page may know about a session. It never holds the secret or its hash. */
export interface SessionView {
  readonly state: InterviewState;
  readonly questionCount: number;
  readonly company: string | null;
  readonly round: Round | null;
  readonly sample: boolean;
  readonly expiresAt: number;
}

/** How long after its start a session can be opened. After that its secret opens nothing. */
export const SESSION_LIFETIME_MS = 2 * 60 * 60 * 1000;

/** How many times the nudge engine may ask what has been said, in one answer. */
export const JUDGE_CALLS_PER_ANSWER = 15;

/** The most questions one interview may have. */
export const MAX_QUESTIONS = 6;

/** The most nudges one answer may be shown. */
export const MAX_NUDGES_PER_ANSWER = 2;

/** The longest transcript kept, in characters. Three minutes of fast speech is about half of it. */
export const MAX_TRANSCRIPT_LENGTH = 10_000;
