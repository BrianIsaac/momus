import {
  type Delivery,
  LONGEST_BREATH_MS,
  PACE_NEEDS,
  PAUSE_MS,
  type PhraseUse,
} from './measure.ts';
import { FILLERS, HEDGES } from './wordLists.ts';

/** How many places are quoted under one fact. */
const MOST_QUOTED = 5;

/**
 * What is said of an answer that nobody read for a concrete point. With null it has no such line at
 * all; one test, "says so when the answer was not checked for one", changes with it.
 */
export const NOT_CHECKED_SENTENCE: string | null =
  'This answer was not checked for a concrete point, so there is no time to give.';

/** What is said when the answer was read for a concrete point and there is still no time. */
const NO_TIME = {
  noneFound: 'No concrete point was picked out in this answer, so there is no time to give.',
  quoteNotHeard:
    'The quote picked out for this line was not heard word for word in this answer, so there is no time to give.',
} as const;

/** One thing that was counted, in words a person can read. It never judges. */
export interface Fact {
  readonly label: string;
  readonly sentence: string;
  /** The words it came from, one line for each place. */
  readonly from: readonly string[];
  /** What the count leaves out, or null. */
  readonly note: string | null;
}

/**
 * Writes a length of time. A time that falls short of a limit named beside it is never rounded up to
 * that limit: 960 ms beside a limit of one second is "0.9 seconds".
 *
 * @param ms - The time in milliseconds.
 * @param limitMs - The limit the reader sees beside it, if there is one.
 * @returns Seconds, to a tenth, such as "3.2 seconds".
 */
function seconds(ms: number, limitMs = 0): string {
  const nearest = Math.round(ms / 100) * 100;
  const shown = ms < limitMs && nearest >= limitMs ? Math.floor(ms / 100) * 100 : nearest;
  return plural(shown / 1000, 'second');
}

/**
 * Writes a number of things.
 *
 * @param count - How many.
 * @param thing - What one of them is called.
 * @returns The number and the word, such as "1 word" or "2 words".
 */
function plural(count: number, thing: string): string {
  return `${count} ${thing}${count === 1 ? '' : 's'}`;
}

/**
 * Writes how often something was said.
 *
 * @param count - How many times.
 * @returns "once", "twice" or "3 times".
 */
function times(count: number): string {
  return count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`;
}

/**
 * Puts words that were said, or looked for, between quotation marks.
 *
 * @param words - The words.
 * @returns The words as a quote.
 */
function quoted(words: string): string {
  return `“${words}”`;
}

/**
 * Says how fast the words came.
 *
 * @param delivery - The measures.
 * @returns The fact, without words a minute when there is too little to count from.
 */
function describePace({ wordCount, speakingMs, wordsPerMinute, ends }: Delivery): Fact {
  const counted = `${plural(wordCount, 'word')} in ${seconds(speakingMs, PACE_NEEDS.speakingMs)} of speaking`;
  const needs = `${plural(PACE_NEEDS.words, 'word')} and ${seconds(PACE_NEEDS.speakingMs)}`;
  return {
    label: 'Pace',
    from: [ends.map(quoted).join(' to ')],
    ...(wordsPerMinute === null
      ? {
          sentence: `${counted}.`,
          note: `Words a minute are counted from ${needs} of speaking.`,
        }
      : {
          sentence: `${counted}, which is ${plural(Math.round(wordsPerMinute), 'word')} a minute.`,
          note: `Silences longer than ${seconds(LONGEST_BREATH_MS)} are left out.`,
        }),
  };
}

/**
 * Says how many pauses there were, and how long the longest was.
 *
 * @param delivery - The measures.
 * @returns The fact, with the words on both sides of each pause.
 */
function describePauses({ pauses }: Delivery): Fact {
  const [longest] = pauses;
  const kind = `of ${seconds(PAUSE_MS)} or longer`;
  return {
    label: 'Pauses',
    sentence: longest
      ? `${plural(pauses.length, 'pause')} ${kind}. ` +
        `${pauses.length === 1 ? 'It' : 'The longest'} lasted ${seconds(longest.ms)}.`
      : `No pause ${kind} between words.`,
    from: pauses
      .slice(0, MOST_QUOTED)
      .map(
        ({ ms, before, after }) => `${seconds(ms)} between ${quoted(before)} and ${quoted(after)}`,
      ),
    note:
      pauses.length > MOST_QUOTED
        ? `The ${MOST_QUOTED} longest of ${pauses.length} are quoted.`
        : null,
  };
}

/**
 * Says how often each phrase of a list was heard.
 *
 * @param label - What the fact is called.
 * @param phrases - The list that was looked for.
 * @param uses - Where they were heard.
 * @returns The fact, which names every phrase looked for when none was heard.
 */
function describePhrases(
  label: string,
  phrases: readonly string[],
  uses: readonly PhraseUse[],
): Fact {
  const counts = phrases
    .map((phrase) => ({ phrase, count: uses.filter((use) => use.phrase === phrase).length }))
    .filter(({ count }) => count > 0)
    .map(({ phrase, count }) => `${quoted(phrase)} ${times(count)}`);
  const all = phrases.map(quoted);
  return {
    label,
    sentence:
      counts.length > 0
        ? `Heard: ${counts.join(', ')}.`
        : `None of ${all.slice(0, -1).join(', ')} or ${all.at(-1)} was heard.`,
    from: uses.slice(0, MOST_QUOTED).map(({ context }) => quoted(context)),
    note:
      uses.length > MOST_QUOTED ? `The first ${MOST_QUOTED} of ${uses.length} are quoted.` : null,
  };
}

/**
 * Says how long it took to reach something concrete, or why there is no time.
 *
 * @param delivery - The measures.
 * @param notChecked - What to say of an answer that was not checked, or null to say nothing.
 * @returns The fact, with the quote it was timed to, or no fact.
 */
function describeFirstPoint({ firstPoint }: Delivery, notChecked: string | null): Fact[] {
  const label = 'First concrete point';
  if (typeof firstPoint === 'object') {
    const after = seconds(firstPoint.afterMs);
    const sentence = `The first concrete point picked out starts ${after} after the first word.`;
    return [{ label, sentence, from: [quoted(firstPoint.quote)], note: null }];
  }
  const sentence = firstPoint === 'notChecked' ? notChecked : NO_TIME[firstPoint];
  return sentence === null ? [] : [{ label, sentence, from: [], note: null }];
}

/**
 * Puts the measures of one answer into words: counts and times, with what they came from. There is no
 * score, no total and no comparison, and nothing is said about fillers when they were not counted.
 *
 * @param delivery - The measures.
 * @param notChecked - What to say of an answer that was not checked for a concrete point, or null to
 *   leave that line out.
 * @returns The facts in the order they are shown.
 */
export function describeDelivery(
  delivery: Delivery,
  notChecked: string | null = NOT_CHECKED_SENTENCE,
): Fact[] {
  if (delivery.wordCount === 0) {
    return [
      { label: 'Words', sentence: 'No words were heard in this answer.', from: [], note: null },
    ];
  }
  return [
    describePace(delivery),
    describePauses(delivery),
    ...(delivery.fillers ? [describePhrases('Words such as “um”', FILLERS, delivery.fillers)] : []),
    describePhrases('Words such as “maybe”', HEDGES, delivery.hedges),
    ...describeFirstPoint(delivery, notChecked),
  ];
}
