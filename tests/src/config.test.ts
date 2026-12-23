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
});
