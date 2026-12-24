import { describe, expect, it } from 'vitest';
import { contentPolicy } from '../../../shared/policy/contentPolicy.ts';

const CONVEX = 'https://made-up-otter-1.convex.cloud';
const SENTRY = 'https://0123abc@o1.ingest.example.com/42';

/**
 * Reads a policy as a browser does.
 *
 * @param policy - The text of the policy.
 * @returns What each part allows.
 */
function read(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split(';').map((part) => {
      const [name = '', ...allowed] = part.trim().split(/\s+/);
      return [name, allowed];
    }),
  );
}

describe('contentPolicy', () => {
  it('holds every part of the plan and no other', () => {
    expect(read(contentPolicy({ convexUrl: CONVEX, sentryDsn: SENTRY }))).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'self'", "'wasm-unsafe-eval'"],
      'worker-src': ["'self'"],
      'style-src': ["'self'"],
      'font-src': ["'self'"],
      'img-src': ["'self'"],
      'media-src': ["'self'", CONVEX],
      'connect-src': [
        "'self'",
        CONVEX,
        'wss://made-up-otter-1.convex.cloud',
        'wss://streaming.assemblyai.com',
        'https://o1.ingest.example.com',
      ],
      'form-action': ["'none'"],
      'base-uri': ["'none'"],
      'object-src': ["'none'"],
      'frame-src': ["'none'"],
    });
  });

  it.each([undefined, '', '  '])('allows nothing for an address that is not set (%j)', (blank) => {
    const policy = read(contentPolicy({ convexUrl: blank, sentryDsn: blank }));

    expect(policy['media-src']).toEqual(["'self'"]);
    expect(policy['connect-src']).toEqual(["'self'", 'wss://streaming.assemblyai.com']);
  });

  it('allows a backend on this machine without encryption, and no other', () => {
    const policy = read(contentPolicy({ convexUrl: 'http://127.0.0.1:3210/' }));

    expect(policy['connect-src']).toContain('http://127.0.0.1:3210');
    expect(policy['connect-src']).toContain('ws://127.0.0.1:3210');
    expect(() => contentPolicy({ convexUrl: 'http://example.com' })).toThrow('VITE_CONVEX_URL');
  });

  it.each([
    'example',
    'https://*.convex.cloud',
    'https://*',
    'data:text/html,hello',
    'wss://example.com',
    'https:',
  ])('refuses the address "%s" and names the setting', (address) => {
    expect(() => contentPolicy({ convexUrl: address })).toThrow('VITE_CONVEX_URL');
    expect(() => contentPolicy({ sentryDsn: address })).toThrow('VITE_SENTRY_DSN');
  });

  it('lets nothing in an address add to the policy', () => {
    const policy = contentPolicy({
      convexUrl: `${CONVEX}/x; script-src * 'unsafe-inline'`,
      sentryDsn: SENTRY,
    });

    expect(policy).toBe(contentPolicy({ convexUrl: CONVEX, sentryDsn: SENTRY }));
  });

  it('never holds the key that is part of the Sentry address', () => {
    expect(contentPolicy({ sentryDsn: SENTRY })).not.toContain('0123abc');
  });
});
