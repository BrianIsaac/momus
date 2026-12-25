import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BodyLanguage } from '../../../src/review/BodyLanguage';

afterEach(cleanup);

/**
 * Draws the section and reads it as a person would.
 *
 * @param counted - What was counted.
 * @returns Its heading, its sentences and the note below them.
 */
function read(counted: Parameters<typeof BodyLanguage>[0]['counted']) {
  render(<BodyLanguage counted={counted} />);
  const section = screen.getByRole('region', { name: 'Body language' });
  return {
    sentences: screen.getAllByRole('listitem').map(({ textContent }) => textContent),
    note: section.querySelector('p')?.textContent ?? null,
  };
}

describe('BodyLanguage', () => {
  it('shows the three sentences, and says how they were counted', () => {
    expect(read({ facedCameraPercent: 60, lookedAwayTimes: 4, outOfPicturePercent: 10 })).toEqual({
      sentences: [
        'Faced the camera for 60% of this answer',
        'Looked away for more than three seconds, 4 times',
        'Out of the picture for 10% of this answer',
      ],
      note: 'Counted on this device, by comparing where your head and eyes pointed with your three-second look at the camera. Out of the picture means that no face was found.',
    });
  });

  it('shows one sentence, and no note, when nothing was counted', () => {
    const { sentences, note } = read('tooLittleSeen');

    expect(sentences).toEqual([
      'The camera did not see enough of this answer, so there is nothing to say.',
    ]);
    expect(note).toBeNull();
  });
});
