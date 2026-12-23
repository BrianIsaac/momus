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
        'VITE_CONVEX_URL is not set. Copy .env.example to .env.local and fill it in.',
      );
    },
  );

  it('accepts a local backend', () => {
    expect(readConvexUrl({ VITE_CONVEX_URL: 'http://127.0.0.1:3210' })).toBe(
      'http://127.0.0.1:3210',
    );
  });

  it.each(['example.convex.cloud', 'wss://example.convex.cloud', 'https:example', 'https://'])(
    'says that %s is not a full web address, and which setting holds it',
    (url) => {
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow(
        'VITE_CONVEX_URL is not a full web address. ' +
          'It should look like https://example.convex.cloud. Correct it in .env.local.',
      );
    },
  );

  it.each(['https://example.convex.site', 'https://example.convex.site/'])(
    'says that %s is the wrong one of the two addresses a deployment has',
    (url) => {
      expect(() => readConvexUrl({ VITE_CONVEX_URL: url })).toThrow(
        'VITE_CONVEX_URL ends in .convex.site. ' +
          'Use the address that ends in .convex.cloud. Correct it in .env.local.',
      );
    },
  );
});
