import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { renderApp } from '../../src/renderApp';

vi.mock('../../src/App', { spy: true });

const openedClients = vi.hoisted((): string[] => []);

vi.mock('convex/react', () => ({
  ConvexReactClient: class {
    constructor(url: string) {
      openedClients.push(url);
    }
  },
  ConvexProvider: ({ children }: { children: ReactNode }) => children,
  useQuery: () => undefined,
  useMutation: () => async () => null,
  useAction: () => async () => '',
}));

let root: Root | undefined;

/** Asks for an interview, as a person would from the landing screen. */
function pressStart(): void {
  act(() => void fireEvent.click(screen.getByRole('button', { name: 'Start with my job post' })));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  openedClients.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('renderApp', () => {
  it('connects to the backend when its address is set', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {
        VITE_CONVEX_URL: 'https://example.convex.cloud',
      });
    });

    expect(openedClients).toEqual(['https://example.convex.cloud']);
    pressStart();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Before you start');
  });

  it('still shows the page, and says what is missing, when there is no address', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {});
    });

    expect(openedClients).toEqual([]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Practise the interview out loud. momus tells you what is missing while you talk, and can see how much you face the camera.',
    );
    pressStart();
    expect(screen.getByText(/VITE_CONVEX_URL is not set/)).toBeDefined();
  });

  it('still shows the page, and says what is wrong, when the address is malformed', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {
        VITE_CONVEX_URL: 'example.convex.cloud',
      });
    });

    expect(openedClients).toEqual([]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Practise the interview out loud. momus tells you what is missing while you talk, and can see how much you face the camera.',
    );
    pressStart();
    expect(screen.getByText(/VITE_CONVEX_URL is not a full web address/)).toBeDefined();
  });

  it('shows the error screen when the page cannot be drawn', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(App).mockImplementation(() => {
      throw new Error('Bronagh Example cut the bill');
    });
    act(() => {
      root = renderApp(document.getElementById('root'), {});
    });

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'This screen stopped working',
    );
    expect(document.body.textContent).not.toContain('Bronagh');
  });

  it('refuses to start without an element to draw in', () => {
    expect(() => renderApp(null, {})).toThrow('The page has no element with the id "root".');
  });
});
