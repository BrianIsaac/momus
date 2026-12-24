import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from '../../src/App';

beforeEach(() => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.append(sheet);
});

afterEach(() => {
  cleanup();
  document.head.replaceChildren();
});

it('shows where the focus is, on a button and on the heading of a new screen', () => {
  render(<App problem="The address is missing." />);
  const button = screen.getByRole('button', { name: 'See the sample' });
  button.focus();
  expect(getComputedStyle(button).outlineStyle).toBe('solid');

  fireEvent.click(button);

  const heading = screen.getByRole('heading', { name: 'Sample' });
  expect(document.activeElement).toBe(heading);
  expect(getComputedStyle(heading).outlineStyle).toBe('solid');
});
