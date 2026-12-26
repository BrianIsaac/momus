import { act, fireEvent, screen } from '@testing-library/react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderApp } from '../../src/renderApp';

/* The real client of Convex is used here, where `renderApp.test.tsx` has a made-up one. */

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

it.each([
  ['', 'VITE_CONVEX_URL is not set.'],
  [
    'https://example.convex.cloud/#',
    'VITE_CONVEX_URL holds more than the address of a deployment.',
  ],
  [
    'https://example.convex.cloud#prod',
    'VITE_CONVEX_URL holds more than the address of a deployment.',
  ],
])('says first what a visitor can still do when the address is "%s"', (address, why) => {
  act(() => {
    root = renderApp(document.getElementById('root'), { VITE_CONVEX_URL: address });
  });
  act(() => void fireEvent.click(screen.getByRole('button', { name: 'Start with my job post' })));

  const said = screen.getByRole('alert').textContent;
  expect(said).toContain(
    `momus cannot hold an interview at the moment, but the sample works. ${why}`,
  );
  expect(screen.queryByRole('checkbox', { name: 'Microphone' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Watch the sample' })).toBeDefined();
});
