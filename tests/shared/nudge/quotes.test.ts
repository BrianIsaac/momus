import { describe, expect, it } from 'vitest';
import { findQuote, findResultMarker } from '../../../shared/nudge/quotes.ts';
import type { Word } from '../../../shared/nudge/types.ts';

/**
 * Makes words out of a sentence. Their times do not matter here.
 *
 * @param text - The sentence.
 * @returns One word for each part between spaces.
 */
function wordsOf(text: string): Word[] {
  return text.split(' ').map((word, index) => ({ text: word, start: index, end: index + 0.5 }));
}

describe('finding a quote', () => {
  const words = wordsOf("Right, so I'd opened the hand over log, and the log was full.");

  it.each([
    ['as it was said', "I'd opened the hand over log,", 2, 7],
    ['in another case', 'RIGHT, SO', 0, 1],
    ['with other punctuation', 'right so i\u2019d opened', 0, 3],
    ['with other spacing', '  the  handover log ', 4, 7],
    ['at the very end', 'was full', 11, 12],
  ])('finds one %s', (_, quote, fromWord, toWord) => {
    expect(findQuote(words, quote)).toEqual({ fromWord, toWord });
  });

  it('takes the last place when the words were said twice', () => {
    expect(findQuote(words, 'log')).toEqual({ fromWord: 10, toWord: 10 });
  });

  it.each([
    ['words nobody said', 'I closed the log'],
    ['part of a word', 'pened the hand'],
    ['a word cut short', 'the log was fu'],
    ['nothing', ''],
    ['punctuation alone', '...'],
  ])('does not find %s', (_, quote) => {
    expect(findQuote(words, quote)).toBeNull();
  });

  it('finds nothing in silence', () => {
    expect(findQuote([], 'log')).toBeNull();
  });

  it('keeps letters that are not English', () => {
    expect(findQuote(wordsOf('We met at the caf\u00e9.'), 'cafe\u0301')).toEqual({
      fromWord: 4,
      toWord: 4,
    });
  });
});

describe('finding a plain marker of a result', () => {
  it.each([
    'and in the end nobody left',
    'As a result, sales rose',
    'which meant that it held',
    'so we ended up with two',
  ])('finds one in "%s"', (text) => {
    expect(findResultMarker(wordsOf(text))).not.toBeNull();
  });

  it('gives the place of the last one', () => {
    expect(findResultMarker(wordsOf('In the end it broke and in the end it held'))).toEqual({
      fromWord: 6,
      toWord: 8,
    });
  });

  it.each(['I sent the endless list', 'it was a good result', 'we ended the call'])(
    'finds none in "%s"',
    (text) => {
      expect(findResultMarker(wordsOf(text))).toBeNull();
    },
  );
});
