import { act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../src/renderApp';

const openedClients = vi.hoisted((): string[] => []);

vi.mock('convex/react', () => ({
  ConvexReactClient: class {
    constructor(url: string) {
      openedClients.push(url);
    }
  },
  ConvexProvider: ({ children }: { children: ReactNode }) => children,
  useQuery: () => ({ service: 'momus', ready: true }),
}));

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  openedClients.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

describe('renderApp', () => {
  it('connects to the backend when its address is set', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {
        VITE_CONVEX_URL: 'https://example.convex.cloud',
      });
    });

    expect(openedClients).toEqual(['https://example.convex.cloud']);
    expect(screen.getByText('The backend is ready.')).toBeDefined();
  });

  it('still shows the page, and says what is missing, when there is no address', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {});
    });

    expect(openedClients).toEqual([]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('momus');
    expect(screen.getByText(/VITE_CONVEX_URL is not set/)).toBeDefined();
  });

  it('still shows the page, and says what is wrong, when the address is malformed', () => {
    act(() => {
      root = renderApp(document.getElementById('root'), {
        VITE_CONVEX_URL: 'example.convex.cloud',
      });
    });

    expect(openedClients).toEqual([]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('momus');
    expect(screen.getByText(/VITE_CONVEX_URL is not a full web address/)).toBeDefined();
  });

  it('refuses to start without an element to draw in', () => {
    expect(() => renderApp(null, {})).toThrow('The page has no element with the id "root".');
  });
});
