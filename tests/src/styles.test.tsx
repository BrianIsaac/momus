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

/**
 * Lists the rules of a sheet that draw an outline, at every depth: nested, or inside `@media`.
 *
 * @param rules - The rules to look through.
 * @param parent - The selector they are nested in, or nothing at the top of a sheet.
 * @returns The full selector of each rule that draws one.
 */
function listOutlines(rules: CSSRuleList, parent = ''): string[] {
  return Array.from(rules).flatMap((rule) => {
    const { cssRules, selectorText, style } = rule as Partial<CSSStyleRule>;
    const selector = selectorText?.replaceAll('&', `:is(${parent})`) ?? parent;
    // A style that comes from a `var()` reads as empty here, so only a plain `none` draws nothing.
    const draws =
      style && Array.from(style).includes('outline-style') && style.outlineStyle !== 'none';
    return [...(draws ? [selector] : []), ...(cssRules ? listOutlines(cssRules, selector) : [])];
  });
}

/** Opens the sample with a click, which puts the focus on its heading. */
function openSample(): HTMLElement {
  render(<App problem="The address is missing." />);
  fireEvent.click(screen.getByRole('button', { name: 'See the sample' }));
  const heading = screen.getByRole('heading', { name: 'Sample' });
  expect(document.activeElement).toBe(heading);
  return heading;
}

it('shows where the focus is, on a button and on the heading of a new screen', () => {
  render(<App problem="The address is missing." />);
  const button = screen.getByRole('button', { name: 'See the sample' });
  button.focus();
  expect(getComputedStyle(button).outlineStyle).toBe('solid');
  cleanup();

  expect(getComputedStyle(openSample()).outlineStyle).toBe('solid');
});

it('gives the heading its ring by :focus-visible and by no other rule', () => {
  const heading = openSample();
  const outlines = Array.from(document.styleSheets).flatMap((sheet) =>
    listOutlines(sheet.cssRules),
  );

  expect(outlines.filter((selector) => heading.matches(selector))).not.toEqual([]);

  // jsdom takes `:focus-visible` for `:focus`. After a mouse click a browser holds only the second.
  const afterMouse = outlines.map((selector) => selector.replaceAll(':focus-visible', ':not(*)'));
  expect(afterMouse.filter((selector) => heading.matches(selector))).toEqual([]);
});
