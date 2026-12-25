import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from '../../src/App';

/**
 * Adds a sheet to the page.
 *
 * @param css - The text of the sheet.
 */
function addSheet(css: string): void {
  const sheet = document.createElement('style');
  sheet.textContent = css;
  document.head.append(sheet);
}

beforeEach(() => addSheet(readFileSync('src/styles.css', 'utf8')));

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

/** Lists every rule of the page's sheets that draws an outline, at every depth. */
function listAllOutlines(): string[] {
  return Array.from(document.styleSheets).flatMap((sheet) => listOutlines(sheet.cssRules));
}

/**
 * Lists the rules that ring an element after a mouse click, when a browser holds `:focus` to be true
 * and `:focus-visible` false. jsdom takes the second for the first.
 *
 * @param element - The element that has the focus.
 */
function listMouseRings(element: HTMLElement): string[] {
  return listAllOutlines().filter((selector) =>
    element.matches(selector.replaceAll(':focus-visible', ':not(*)')),
  );
}

/** Draws the page where a browser does: in the root element of the body that `index.html` gives it. */
function drawPage(): void {
  const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  document.documentElement.lang = page.documentElement.lang;
  document.body.replaceChildren(...page.body.children);
  const container = document.getElementById('root');
  if (!container) {
    throw new Error('index.html has no element with the id "root".');
  }
  render(<App problem="The address is missing." />, { container });
}

/** Opens the sample with a click, which puts the focus on its heading. */
function openSample(): HTMLElement {
  drawPage();
  fireEvent.click(screen.getByRole('button', { name: 'Watch the sample' }));
  const heading = screen.getByRole('heading', { name: 'Sample' });
  expect(document.activeElement).toBe(heading);
  return heading;
}

it('shows where the focus is, on a button and on the heading of a new screen', () => {
  drawPage();
  const button = screen.getByRole('button', { name: 'Watch the sample' });
  button.focus();
  expect(getComputedStyle(button).outlineStyle).toBe('solid');
  cleanup();

  expect(getComputedStyle(openSample()).outlineStyle).toBe('solid');
});

it('gives the heading its ring by :focus-visible and by no other rule', () => {
  const heading = openSample();

  expect(listAllOutlines().filter((selector) => heading.matches(selector))).not.toEqual([]);
  expect(listMouseRings(heading)).toEqual([]);
});

it.each(['h1:focus', '#root h1:focus', 'body > #root > .page h1:focus', ':lang(en) h1:focus'])(
  'would see a ring drawn by "%s"',
  (selector) => {
    addSheet(`${selector} { outline: 3px solid var(--focus); }`);

    expect(listMouseRings(openSample())).toContain(selector);
  },
);
