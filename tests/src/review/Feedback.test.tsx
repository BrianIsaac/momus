import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Comment } from '../../../shared/feedback/parse';
import { Feedback } from '../../../src/review/Feedback';

afterEach(cleanup);

const COMMENTS: Comment[] = [
  { about: 'worked', text: 'You said what you did.', quote: 'I took that problem on myself.' },
  { about: 'missing', text: 'You did not say how it ended.', quote: 'So yes' },
];

/** Reads each item of the list, one line for each piece of text. */
function readItems(): (string | null)[][] {
  return screen
    .getAllByRole('listitem')
    .map((item) => Array.from(item.children, ({ textContent }) => textContent));
}

describe('Feedback', () => {
  it('shows each comment with what it is about and the words it quotes', () => {
    render(<Feedback comments={COMMENTS} />);

    expect(readItems()).toEqual([
      ['This worked', 'You said what you did.', 'You said: “I took that problem on myself.”'],
      ['This was missing', 'You did not say how it ended.', 'You said: “So yes”'],
    ]);
    expect(within(screen.getByRole('region')).getByRole('heading').textContent).toBe(
      'What worked and what was missing',
    );
    expect(screen.queryByText(/momus shows a comment only/)).toBeNull();
  });

  it('says why there can be so few when only one is left', () => {
    render(<Feedback comments={COMMENTS.slice(0, 1)} />);

    expect(readItems()).toHaveLength(1);
    expect(screen.getByText(/momus shows a comment only/).textContent).toBe(
      'momus shows a comment only when the words it quotes are in your answer, so there can be few.',
    );
  });

  it('says that there is none when none is left', () => {
    render(<Feedback comments={[]} />);

    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('region').textContent).toBe(
      'What worked and what was missing' +
        'There is no comment on this answer. momus shows a comment only when the words it quotes are in your answer.',
    );
  });
});
