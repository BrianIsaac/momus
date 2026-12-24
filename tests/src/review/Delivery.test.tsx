import { readFileSync } from 'node:fs';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { measureDelivery } from '../../../shared/delivery/measure';
import type { Word } from '../../../shared/nudge/types';
import { Delivery } from '../../../src/review/Delivery';

afterEach(cleanup);

/**
 * Reads the words of a labelled answer.
 *
 * @param name - The name of its file, without the ending.
 * @returns The words with their timings.
 */
function readWords(name: string): readonly Word[] {
  const file = readFileSync(`tests/fixtures/nudges/${name}.json`, 'utf8');
  return (JSON.parse(file) as { words: Word[] }).words;
}

/**
 * Reads the page as a person would, one line for each piece of text.
 *
 * @param element - Where to read.
 * @returns The lines, from top to bottom.
 */
function readLines(element: Element): string[] {
  return element.children.length === 0
    ? [element.textContent ?? '']
    : Array.from(element.children).flatMap(readLines);
}

describe('Delivery', () => {
  it('reads as plain facts for an answer that stalls before its result', () => {
    const words = readWords('06-stalls-before-the-result');
    const specifics = { quote: 'it turned out four patterns covered nine records in ten' };
    render(<Delivery delivery={measureDelivery({ words, specifics, countFillers: true })} />);

    expect(readLines(screen.getByRole('region', { name: 'Delivery' }))).toEqual([
      'Delivery',
      'Pace',
      '150 words in 57.2 seconds of speaking, which is 157 words a minute.',
      '“This was a” to “for new objects.”',
      'Silences longer than 1 second are left out.',
      'Pauses',
      '1 pause of 2 seconds or longer. It lasted 2.8 seconds.',
      '2.8 seconds between “it.” and “Right,”',
      'Words such as “um”',
      'None of “um”, “uh”, “you know” or “sort of” was heard.',
      'Words such as “maybe”',
      'None of “I think”, “maybe”, “kind of” or “I guess” was heard.',
      'First concrete point',
      'The first concrete point picked out starts 23.4 seconds after the first word.',
      '“it turned out four patterns covered nine records in ten.”',
    ]);
  });

  it('reads as plain facts for an answer that is never concrete, with the filler line off', () => {
    const words = readWords('09-vague-then-rambling');
    render(
      <Delivery
        delivery={measureDelivery({ words, specifics: 'noneFound', countFillers: false })}
      />,
    );

    expect(readLines(screen.getByRole('region', { name: 'Delivery' }))).toEqual([
      'Delivery',
      'Pace',
      '261 words in 98.6 seconds of speaking, which is 159 words a minute.',
      '“I think priorities” to “flexible, and calm.”',
      'Silences longer than 1 second are left out.',
      'Pauses',
      '2 pauses of 2 seconds or longer. The longest lasted 2.7 seconds.',
      '2.7 seconds between “things.” and “So,”',
      '2.6 seconds between “them.” and “Well,”',
      'Words such as “maybe”',
      'Heard: “I think” 3 times.',
      '“I think priorities are something”',
      '“to wait, and I think that being honest”',
      '“an office, and I think it is just”',
      'First concrete point',
      'No concrete point was picked out in this answer, so there is no time to give.',
    ]);
  });

  it('says so when no words were heard', () => {
    render(
      <Delivery
        delivery={measureDelivery({ words: [], specifics: 'noneFound', countFillers: true })}
      />,
    );

    expect(readLines(screen.getByRole('region', { name: 'Delivery' }))).toEqual([
      'Delivery',
      'Words',
      'No words were heard in this answer.',
    ]);
  });

  it('shows the same words said twice twice', () => {
    const words = 'um um um um um um um um'
      .split(' ')
      .map((text, index) => ({ text, start: index * 400, end: index * 400 + 300 }));
    render(
      <Delivery
        delivery={measureDelivery({ words, specifics: 'noneFound', countFillers: true })}
      />,
    );

    expect(screen.getAllByText('“um um um um um um um”')).toHaveLength(2);
  });

  it('names each fact to a screen reader, and keeps two answers on a page apart', () => {
    const delivery = measureDelivery({
      words: readWords('06-stalls-before-the-result'),
      specifics: { quote: 'it turned out four patterns covered nine records in ten' },
      countFillers: true,
    });
    render(
      <>
        <Delivery delivery={delivery} />
        <Delivery delivery={delivery} />
      </>,
    );

    const regions = screen.getAllByRole('region', { name: 'Delivery' });
    expect(regions).toHaveLength(2);
    expect(new Set(regions.map((region) => region.getAttribute('aria-labelledby'))).size).toBe(2);
    for (const region of regions) {
      expect(within(region).getAllByRole('term')).toHaveLength(5);
      expect(within(region).getByRole('heading', { level: 2 }).textContent).toBe('Delivery');
    }
  });
});
