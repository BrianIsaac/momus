import { findQuote } from '../nudge/quotes.ts';
import type { Span, Word } from '../nudge/types.ts';
import { FILLERS, HEDGES } from './wordLists.ts';

/** A silence longer than this is not speaking time. */
export const LONGEST_BREATH_MS = 1000;

/** A silence this long or longer is a pause. */
export const PAUSE_MS = 2000;

/** Below either of these there is too little to give words a minute. */
export const PACE_NEEDS = { words: 2, speakingMs: 1000 } as const;

/** How many words are quoted on each side of a phrase, and at each end of an answer. */
const WORDS_AROUND = 3;

/** A silence between two words, and the words on both sides of it. */
export interface Pause {
  readonly ms: number;
  readonly before: string;
  readonly after: string;
}

/** One place where a listed phrase was said. */
export interface PhraseUse {
  /** The phrase as the list writes it. */
  readonly phrase: string;
  /** The phrase as it was said, with a few words on each side. */
  readonly context: string;
}

/**
 * What a reading of the answer for its first concrete point gave. "Not checked" is for an answer that
 * nobody read whole for one: it is never "none found", which says something about the answer.
 */
export type ConcretePoint = 'notChecked' | 'noneFound' | { readonly quote: string };

/** When the first concrete point was said, or why there is no time to give. */
export type FirstPoint =
  | { readonly afterMs: number; readonly quote: string }
  | 'notChecked'
  | 'noneFound'
  /** There is a quote, but it is not among the words. */
  | 'quoteNotHeard';

/** What can be counted in one answer from its words and their timings. */
export interface Delivery {
  readonly wordCount: number;
  /** From the first word to the last, without the silences over a second. */
  readonly speakingMs: number;
  /** Not rounded. Null when there is too little to count from. */
  readonly wordsPerMinute: number | null;
  /** The first and the last words, or all of them in one piece when they are few. */
  readonly ends: readonly string[];
  /** The longest first. */
  readonly pauses: readonly Pause[];
  /** In the order they were said. Null when fillers are not to be counted. */
  readonly fillers: readonly PhraseUse[] | null;
  /** In the order they were said. */
  readonly hedges: readonly PhraseUse[];
  readonly firstPoint: FirstPoint;
}

/** What the measures are taken from. */
export interface DeliveryInput {
  readonly words: readonly Word[];
  /** The exact words of the first concrete point, from the same text as `words`, or why there are none. */
  readonly specifics: ConcretePoint;
  /** False when the transcript drops "um" and "uh": a count of them would then be untrue. */
  readonly countFillers: boolean;
}

/**
 * Tells a word from a mark on its own, such as a dash.
 *
 * @param word - What was heard.
 * @returns True when it holds a letter or a digit.
 */
function isSpoken(word: Word): boolean {
  return /[\p{L}\p{N}]/u.test(word.text);
}

/**
 * Reads when a word begins, even when its two times are the wrong way round.
 *
 * @param word - What was heard.
 * @returns Milliseconds on the clock of the answer.
 */
function startOf(word: Word): number {
  return Math.min(word.start, word.end);
}

/**
 * Joins a run of words as they were heard.
 *
 * @param words - What was heard.
 * @param from - The first word wanted.
 * @param to - The word after the last one wanted.
 * @returns The words with a space between them.
 */
function textOf(words: readonly Word[], from: number, to?: number): string {
  return words
    .slice(Math.max(0, from), to)
    .map(({ text }) => text)
    .join(' ');
}

/**
 * Lists the stretches in which no word was being said. It goes by the clock and not by the order of
 * the words, so timings that overlap or run backwards never give a silence that was not there.
 *
 * @param words - What was heard.
 * @returns Every silence between two words, in the order of the clock.
 */
function listSilences(words: readonly Word[]): Pause[] {
  const silences: Pause[] = [];
  let latest: { end: number; text: string } | null = null;
  for (const word of [...words].sort((one, other) => startOf(one) - startOf(other))) {
    const start = startOf(word);
    if (latest && start > latest.end) {
      silences.push({ ms: start - latest.end, before: latest.text, after: word.text });
    }
    const end = Math.max(word.start, word.end);
    if (!latest || end >= latest.end) {
      latest = { end, text: word.text };
    }
  }
  return silences;
}

/**
 * Finds the phrases of a list. A phrase is found when its words are heard whole and one after the
 * other, in any case, with no mark between them: "sort of" is not in "the last sort. Of course".
 *
 * @param words - What was heard.
 * @param phrases - The list.
 * @returns Every use, in the order they were said.
 */
function findPhrases(words: readonly Word[], phrases: readonly string[]): PhraseUse[] {
  return words.flatMap((_, from) =>
    phrases.flatMap((phrase) => {
      const to = from + phrase.split(' ').length;
      const said = textOf(words, from, to)
        .normalize('NFKC')
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      return said.toLowerCase() === phrase.toLowerCase()
        ? [{ phrase, context: textOf(words, from - WORDS_AROUND, to + WORDS_AROUND) }]
        : [];
    }),
  );
}

/**
 * Finds the first place a quote was said. `findQuote` gives the last.
 *
 * @param words - What was heard.
 * @param quote - The words to look for.
 * @returns The first place, or null when they were not said.
 */
function findFirst(words: readonly Word[], quote: string): Span | null {
  let first: Span | null = null;
  let found = findQuote(words, quote);
  while (found) {
    first = found;
    found = findQuote(words.slice(0, found.toWord), quote);
  }
  return first;
}

/**
 * Times the first concrete point.
 *
 * @param words - What was heard.
 * @param start - When the first word began.
 * @param specifics - What a reading of the answer gave.
 * @returns The time and the words as they were heard, or why there is no time.
 */
function timeFirstPoint(
  words: readonly Word[],
  start: number,
  specifics: ConcretePoint,
): FirstPoint {
  if (specifics === 'notChecked' || specifics === 'noneFound') {
    return specifics;
  }
  const place = findFirst(words, specifics.quote);
  const first = place && words[place.fromWord];
  return place && first
    ? {
        afterMs: startOf(first) - start,
        quote: textOf(words, place.fromWord, place.toWord + 1),
      }
    : 'quoteNotHeard';
}

/**
 * Counts what can be heard in one answer. It uses the words and their timings and nothing else, and
 * works with any timings: the same instant, overlapping or running backwards.
 *
 * @param input - The words, the first concrete point if it was looked for, and whether to count fillers.
 * @returns The measures, with the words each came from.
 */
export function measureDelivery({ words, specifics, countFillers }: DeliveryInput): Delivery {
  const spoken = words.filter(isSpoken);
  const silences = listSilences(spoken);
  const start = Math.min(...spoken.map(startOf));
  const end = Math.max(...spoken.map((word) => Math.max(word.start, word.end)));
  const speakingMs =
    spoken.length === 0
      ? 0
      : silences
          .filter(({ ms }) => ms > LONGEST_BREATH_MS)
          .reduce((left, { ms }) => left - ms, end - start);
  const hasPace = spoken.length >= PACE_NEEDS.words && speakingMs >= PACE_NEEDS.speakingMs;

  return {
    wordCount: spoken.length,
    speakingMs,
    wordsPerMinute: hasPace ? (spoken.length * 60_000) / speakingMs : null,
    ends:
      spoken.length > 2 * WORDS_AROUND
        ? [textOf(spoken, 0, WORDS_AROUND), textOf(spoken, spoken.length - WORDS_AROUND)]
        : spoken.length > 0
          ? [textOf(spoken, 0)]
          : [],
    pauses: silences.filter(({ ms }) => ms >= PAUSE_MS).sort((one, other) => other.ms - one.ms),
    fillers: countFillers ? findPhrases(words, FILLERS) : null,
    hedges: findPhrases(words, HEDGES),
    firstPoint: timeFirstPoint(words, start, specifics),
  };
}
