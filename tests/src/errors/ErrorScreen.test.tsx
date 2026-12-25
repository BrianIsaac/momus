import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorScreen, WithErrorScreen } from '../../../src/errors/ErrorScreen';

const WORDS = 'Bronagh Example cut the bill';

/** A screen that cannot be drawn. */
function Broken(): ReactElement {
  throw new Error(WORDS);
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WithErrorScreen', () => {
  it('shows the page while it can be drawn', () => {
    render(
      <WithErrorScreen>
        <p>The page</p>
      </WithErrorScreen>,
    );

    expect(screen.getByText('The page')).toBeDefined();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('shows the error screen in place of all of it once a part cannot be', () => {
    const { container } = render(
      <WithErrorScreen>
        <p>The page</p>
        <Broken />
      </WithErrorScreen>,
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'This screen stopped working',
    );
    expect(screen.queryByText('The page')).toBeNull();
    expect(container.textContent).not.toContain('Bronagh');
  });
});

describe('ErrorScreen', () => {
  it('puts the focus on its heading and offers one thing to do', () => {
    render(<ErrorScreen />);

    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(screen.getByText('The fault is in momus, not in anything you did.')).toBeDefined();
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'Load the page again',
    ]);
  });

  it('loads the page again when asked', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    render(<ErrorScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Load the page again' }));

    expect(reload).toHaveBeenCalledOnce();
  });
});
