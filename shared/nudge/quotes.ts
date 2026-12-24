import type { Span, Word } from './types.ts';

/** Plain ways of saying how something ended. */
const RESULT_MARKERS = [
  'in the end',
  'as a result',
  'which meant',
  'we ended up',
  'I ended up',
  'it ended up',
  'the result was',
  'the outcome was',
];

/**
 * Leaves only the letters and digits of a text, in lower case.
 *
 * @param text - Any text.
 * @returns The text without punctuation or spacing.
 */
function bare(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Finds a quote among the words that were heard, ignoring case, punctuation and spacing. The quote
 * has to begin and end where words do.
 *
 * @param words - What was heard.
 * @param quote - The words to look for.
 * @returns The last place they were said, or null when they were not.
 */
export function findQuote(words: readonly Word[], quote: string): Span | null {
  const wanted = bare(quote);
  if (wanted === '') {
    return null;
  }
  const spoken = words.map(({ text }) => bare(text));
  for (let fromWord = spoken.length - 1; fromWord >= 0; fromWord--) {
    let run = '';
    for (let toWord = fromWord; toWord < spoken.length && run.length < wanted.length; toWord++) {
      run += spoken[toWord];
      // A word without letters, such as a dash, is never where a quote begins.
      if (run === wanted && spoken[fromWord] !== '') {
        return { fromWord, toWord };
      }
    }
  }
  return null;
}

/**
 * Looks for a plain sign that the result has been said.
 *
 * @param words - What was heard.
 * @returns The place of the last such sign, or null when there is none.
 */
export function findResultMarker(words: readonly Word[]): Span | null {
  return RESULT_MARKERS.map((marker) => findQuote(words, marker)).reduce(
    (last, found) => (found && (!last || found.toWord > last.toWord) ? found : last),
    null,
  );
}
