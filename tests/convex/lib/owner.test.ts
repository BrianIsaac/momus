import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findSession,
  hashSecret,
  isSecret,
  makeSecret,
  requireSession,
} from '../../../convex/lib/owner';
import schema from '../../../convex/schema';
import { modules } from '../modules';

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Opens a backend that holds one session.
 *
 * @param expiresAt - When the session runs out.
 * @returns The backend and the secret of its session.
 */
async function openBackend(expiresAt: number) {
  const backend = convexTest(schema, modules);
  const secret = makeSecret();
  const secretHash = await hashSecret(secret);
  await backend.run(async (ctx) => {
    await ctx.db.insert('sessions', {
      secretHash,
      state: { stage: 'preparing' },
      sample: false,
      expiresAt,
    });
  });
  return { backend, secret };
}

describe('makeSecret', () => {
  it('makes 256 random bits, different each time', () => {
    const secrets = Array.from({ length: 50 }, makeSecret);

    expect(new Set(secrets).size).toBe(50);
    expect(secrets.filter((secret) => !/^[0-9a-f]{64}$/.test(secret))).toEqual([]);
  });
});

describe('isSecret', () => {
  it('takes what the backend makes, and nothing of another form', () => {
    expect(isSecret(makeSecret())).toBe(true);
    for (const text of [
      '',
      '0'.repeat(63),
      '0'.repeat(65),
      'A'.repeat(64),
      `${'0'.repeat(64)}\n`,
    ]) {
      expect(isSecret(text)).toBe(false);
    }
  });
});

describe('hashSecret', () => {
  it('gives the SHA-256 of the secret', async () => {
    await expect(hashSecret('abc')).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('findSession', () => {
  it('finds the session of the right secret', async () => {
    const { backend, secret } = await openBackend(Date.now() + 1000);

    const session = await backend.run((ctx) => findSession(ctx, secret));

    expect(session?.state).toEqual({ stage: 'preparing' });
  });

  it.each(['', 'wrong', '0'.repeat(64)])(
    'finds nothing for the wrong secret "%s"',
    async (wrong) => {
      const { backend } = await openBackend(Date.now() + 1000);

      await expect(backend.run((ctx) => findSession(ctx, wrong))).resolves.toBeNull();
    },
  );

  it('does not take the hash for the secret', async () => {
    const { backend, secret } = await openBackend(Date.now() + 1000);
    const hash = await hashSecret(secret);

    await expect(backend.run((ctx) => findSession(ctx, hash))).resolves.toBeNull();
  });

  it('finds nothing once the session has run out', async () => {
    const { backend, secret } = await openBackend(Date.now() + 1000);
    vi.useFakeTimers({ now: Date.now() + 1000, toFake: ['Date'] });

    await expect(backend.run((ctx) => findSession(ctx, secret))).resolves.toBeNull();
  });
});

describe('requireSession', () => {
  it('returns the session of the right secret', async () => {
    const { backend, secret } = await openBackend(Date.now() + 1000);

    const session = await backend.run((ctx) => requireSession(ctx, secret));

    expect(session.sample).toBe(false);
  });

  it('refuses a wrong secret', async () => {
    const { backend } = await openBackend(Date.now() + 1000);

    await expect(backend.run((ctx) => requireSession(ctx, 'wrong'))).rejects.toThrow(
      'This interview has ended or its two hours are up.',
    );
  });
});
