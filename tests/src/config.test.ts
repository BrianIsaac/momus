import { describe, expect, it } from 'vitest';
import { readConvexUrl } from '../../src/config';

describe('readConvexUrl', () => {
  it('returns the address when it is set', () => {
    expect(readConvexUrl({ VITE_CONVEX_URL: 'https://example.convex.cloud' })).toBe(
      'https://example.convex.cloud',
    );
  });

  it.each([{}, { VITE_CONVEX_URL: '' }, { VITE_CONVEX_URL: '  ' }])(
    'says which setting is missing for %o',
    (env) => {
      expect(() => readConvexUrl(env)).toThrow(
        'VITE_CONVEX_URL is not set. It is read when the page is built, so set it where that is done and build the page again.',
      );
    },
  );

  it('accepts a local backend', () => {
    expect(readConvexUrl({ VITE_CONVEX_URL: 'http://127.0.0.1:3210' })).toBe(
      'http://127.0.0.1:3210',
    );
  });

  it('leaves out a slash at the end, which would double the one that the client adds', () => {
    expect(readConvexUrl({ VITE_CONVEX_URL: 'https://example.convex.cloud/' })).toBe(
      'https://example.convex.cloud',
    );
  });

  it.each([
    'https://example.convex.cloud#',
    'https://example.convex.cloud/#',
    'https://example.convex.cloud#prod',
    'https://example.convex.cloud?a=b',
    'https://example.convex.cloud/api',
    'https://name:word@example.convex.cloud',
  ])('says that %s holds more than an address, and never repeats it', (url) => {
    expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow(
      new Error(
        'VITE_CONVEX_URL holds more than the address of a deployment. ' +
          'It should look like https://example.convex.cloud, with nothing after it. ' +
          'Correct it where the page is built, and build the page again.',
      ),
    );
  });

  it('names no file, because a hosted page has none that its settings are read from', () => {
    for (const url of ['', 'example.convex.cloud', 'https://a.convex.site', 'https://a.b/#']) {
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow('build the page again.');
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).not.toThrow('.env');
    }
  });

  it.each(['example.convex.cloud', 'wss://example.convex.cloud', 'https:example', 'https://'])(
    'says that %s is not a full web address, and which setting holds it',
    (url) => {
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow(
        'VITE_CONVEX_URL is not a full web address. ' +
          'It should look like https://example.convex.cloud. Correct it where the page is built, and build the page again.',
      );
    },
  );

  it.each(['https://example.convex.site', 'https://example.convex.site/'])(
    'says that %s is the wrong one of the two addresses a deployment has',
    (url) => {
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow(
        'VITE_CONVEX_URL ends in .convex.site. ' +
          'Use the address that ends in .convex.cloud. Correct it where the page is built, and build the page again.',
      );
    },
  );
});
