import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const SENTENCE =
  'Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language.';
const TITLE = 'momus - practise the interview out loud';
const HTML = readFileSync('index.html', 'utf8');

/**
 * Reads what a tag of the page says.
 *
 * @param name - The name or the property of the tag.
 * @returns Its content, or undefined when there is no such tag.
 */
function readTag(name: string): string | undefined {
  return new RegExp(`<meta\\s+(?:name|property)="${name}"\\s+content="([^"]*)"\\s*/>`).exec(
    HTML,
  )?.[1];
}

it('says in the title and the description what the one sentence says', () => {
  expect(/<title>(.*)<\/title>/.exec(HTML)?.[1]).toBe(TITLE);
  expect(readTag('description')).toBe(SENTENCE);
});

it('says the same in the preview, with a picture of the size it gives', () => {
  expect(readTag('og:title')).toBe(TITLE);
  expect(readTag('og:description')).toBe(SENTENCE);
  expect(readTag('og:type')).toBe('website');
  expect(readTag('twitter:card')).toBe('summary_large_image');
  expect(readTag('og:image:alt')).toBe('The first page of momus, with a nudge on it.');

  const picture = readFileSync(`public${readTag('og:image')}`);
  expect(picture.subarray(1, 4).toString()).toBe('PNG');
  expect(String(picture.readUInt32BE(16))).toBe(readTag('og:image:width'));
  expect(String(picture.readUInt32BE(20))).toBe(readTag('og:image:height'));
});

it('has nothing in the picture but the picture: no text about who made it or where', () => {
  const picture = readFileSync('public/preview.png');
  const kinds: string[] = [];
  for (let at = 8; at < picture.length; at += picture.readUInt32BE(at) + 12) {
    kinds.push(picture.toString('latin1', at + 4, at + 8));
  }

  expect(new Set(kinds)).toEqual(new Set(['IHDR', 'IDAT', 'IEND']));
});

it('loads nothing from another address', () => {
  const sheets = globSync('src/**/*.css').filter((path) => !path.startsWith('src/bench/'));
  const texts = [HTML, ...sheets.map((path) => readFileSync(path, 'utf8'))];

  expect(sheets).toContain('src/screens/Landing.css');
  expect(texts.filter((text) => /(?:https?:)?\/\/[a-z0-9]/i.test(text))).toEqual([]);
});
