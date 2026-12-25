import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BetterAnswer } from '../../../src/review/BetterAnswer';

afterEach(cleanup);

/** Reads each sentence with the label of its source. */
function readItems(): (string | null)[][] {
  return screen
    .getAllByRole('listitem')
    .map((item) => Array.from(item.children, ({ textContent }) => textContent));
}

/** Lists the texts that are drawn as gaps. */
function readGaps(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll('.gap'), ({ textContent }) => textContent);
}

describe('BetterAnswer', () => {
  it('shows each sentence with its source', () => {
    render(
      <BetterAnswer
        sentences={[
          { text: 'I built it.', source: 'answer' },
          { text: 'It took [how long?] with [name].', source: 'notes' },
          { text: '[how did it end?]', source: 'gap' },
        ]}
      />,
    );

    expect(readItems()).toEqual([
      ['I built it.', 'From your answer'],
      ['It took [how long?] with [name].', 'From your notes'],
      ['[how did it end?]', 'Missing, for you to add'],
    ]);
    expect(screen.getByRole('heading').textContent).toBe('A better answer');
  });

  it('marks a gap to fill, and no mark of the redaction', () => {
    const { container } = render(
      <BetterAnswer
        sentences={[{ text: '[who?] and [name] took [how long?] on [contact].', source: 'answer' }]}
      />,
    );

    expect(readGaps(container)).toEqual(['[who?]', '[how long?]']);
  });

  it('says what is checked and what the person has to read for themselves', () => {
    render(<BetterAnswer sentences={[{ text: 'I built it.', source: 'answer' }]} />);

    expect(screen.getByText(/^Under each sentence/).textContent).toBe(
      'Under each sentence is the source it is meant to come from. momus looked there for its numbers, dates and capitalised names. It can miss some, and it checks nothing else, so read this and change what is not true.',
    );
    expect(screen.queryByText(/brackets/)).toBeNull();
    expect(screen.queryByText(/taken out/)).toBeNull();
  });

  it('explains gaps and marks only when there are some', () => {
    render(
      <BetterAnswer
        sentences={[
          { text: 'It took [how long?].', source: 'answer' },
          { text: 'I asked [name].', source: 'answer' },
        ]}
      />,
    );

    expect(screen.getByText('Fill in what is in [brackets].', { exact: false })).toBeDefined();
    expect(
      screen.getByText('[name] and [contact] stand where a private detail was taken out.', {
        exact: false,
      }),
    ).toBeDefined();
  });

  it('says that there is none when nothing is left', () => {
    render(<BetterAnswer sentences={[]} />);

    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('region').textContent).toBe(
      'A better answermomus could not build a better answer from what you said.',
    );
  });
});
