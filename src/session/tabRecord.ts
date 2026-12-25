import { useState, useSyncExternalStore } from 'react';
import type { Delivery } from '../../shared/delivery/measure';
import type { Feedback } from '../../shared/feedback/parse';
import type { ConsentRecord } from './consent';

/** One answer, as the tab keeps it for the review and the summary. */
export interface KeptAnswer {
  /** The place of its question in the interview, counted from 0. */
  readonly question: number;
  /** The question. */
  readonly text: string;
  /** The words, without names and contact details where they can be found. */
  readonly transcript: string;
  /** What could be heard. Null for an answer read back after a reload, which lost its timings. */
  readonly delivery: Delivery | null;
  /** The review, once there is one. */
  readonly feedback: Feedback | null;
  /** Whether the three minutes ended it. */
  readonly isTimeUp: boolean;
  /** Whether the backend has these words. Without them it can write no review. */
  readonly isSaved: boolean;
}

/** What the tab knows about the interview in hand and the backend does not. */
export interface TabRecord {
  /** Tells one interview of this tab from the next. It is no secret and opens nothing. */
  readonly interview: number;
  readonly secret: string;
  /** The name given again after a reload. The one from set-up is in `src/screens/Setup.tsx`. */
  readonly ownName: string;
  /** The consent under which the person has ended the camera check. */
  readonly checkedUnder: ConsentRecord | null;
  readonly wantsNudges: boolean;
  /** True while the interview is being taken to its end. */
  readonly isEnding: boolean;
  /** In the order of the questions. */
  readonly answers: readonly KeptAnswer[];
}

const NOTHING: TabRecord = {
  interview: 0,
  secret: '',
  ownName: '',
  checkedUnder: null,
  wantsNudges: true,
  isEnding: false,
  answers: [],
};

/** Stands in the storage of the tab while words were heard that may not be saved. It is none of them. */
const SPOKEN_KEY = 'momus.spoken';

/** Kept in memory alone, so a reload forgets it and it goes with the tab. */
let record = NOTHING;
const followers = new Set<() => void>();

/**
 * Follows the record.
 *
 * @param secret - The secret of the interview on the screen, which gives it an empty record unless it
 *   has one. Without a secret, whatever is there is read.
 */
export function useTabRecord(secret?: string): TabRecord {
  useState(() => {
    if (secret !== undefined && secret !== record.secret) {
      record = { ...NOTHING, interview: record.interview + 1, secret };
    }
  });
  return useSyncExternalStore(follow, readRecord);
}

/**
 * Notes something about the interview.
 *
 * @param secret - Its secret. For any other interview than the one in hand, nothing is noted.
 * @param change - What is known now.
 */
export function noteInTab(
  secret: string,
  change: Partial<Omit<TabRecord, 'interview' | 'secret'>>,
): void {
  if (secret !== '' && secret === record.secret) {
    tell({ ...record, ...change });
  }
}

/**
 * Keeps an answer, in the place of an earlier one to the same question.
 *
 * @param secret - The secret of the interview.
 * @param answer - The answer.
 */
export function keepAnswer(secret: string, answer: KeptAnswer): void {
  const others = record.answers.filter(({ question }) => question !== answer.question);
  noteInTab(secret, {
    answers: [...others, answer].sort((one, other) => one.question - other.question),
  });
}

/**
 * Puts a review with its answer, whenever it comes.
 *
 * @param secret - The secret of the interview.
 * @param question - The place of the question.
 * @param feedback - The review.
 */
export function keepFeedback(secret: string, question: number, feedback: Feedback): void {
  noteInTab(secret, {
    answers: record.answers.map((answer) =>
      answer.question === question ? { ...answer, feedback } : answer,
    ),
  });
}

/**
 * Notes whether words of the answer in hand were heard. This alone outlasts a reload, so that the page
 * says that words are lost only when there were some.
 *
 * @param isSpoken - Whether there were any. Without, the note is taken away.
 */
export function noteSpoken(isSpoken: boolean): void {
  try {
    if (isSpoken) {
      sessionStorage.setItem(SPOKEN_KEY, 'yes');
    } else {
      sessionStorage.removeItem(SPOKEN_KEY);
    }
  } catch {
    // Without storage the session is not found again after a reload either.
  }
}

/** Says whether words of the answer in hand were heard, also before a reload. */
export function readSpoken(): boolean {
  try {
    return sessionStorage.getItem(SPOKEN_KEY) !== null;
  } catch {
    return false;
  }
}

/** Forgets everything that is in memory. */
export function forgetTab(): void {
  tell({ ...NOTHING, interview: record.interview });
}

/** Gives the record as it is now. */
function readRecord(): TabRecord {
  return record;
}

/**
 * Tells a component of every change.
 *
 * @param onChange - Whom to tell.
 * @returns A function that stops it.
 */
function follow(onChange: () => void): () => void {
  followers.add(onChange);
  return () => void followers.delete(onChange);
}

/**
 * Puts another record in the place of this one, and says so.
 *
 * @param next - The record.
 */
function tell(next: TabRecord): void {
  record = next;
  for (const onChange of followers) {
    onChange();
  }
}
