import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App';

afterEach(cleanup);

describe('App', () => {
  it('names the product, says what it does and shows the status it is given', () => {
    render(<App status={<p>All good</p>} />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('momus');
    expect(screen.getByText(/spoken mock interview for a real job post/i)).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('All good');
  });
});
