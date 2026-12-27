import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

const SECRET_BYTES = 32;
const SECRET_SHAPE = /^[0-9a-f]{64}$/;

/**
 * Makes the secret that opens one session. Call it from an action: queries and mutations have to be
 * repeatable, so their random numbers come from a seed.
 *
 * @returns 256 random bits, written as 64 hexadecimal digits.
 */
export function makeSecret(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)));
}

/**
 * Tells whether a text has the form of a secret.
 *
 * @param text - What the page sent.
 */
export function isSecret(text: string): boolean {
  return SECRET_SHAPE.test(text);
}

/**
 * Turns a secret into the only form of it that is kept.
 *
 * @param secret - The secret of a session.
 * @returns Its SHA-256, written as 64 hexadecimal digits.
 */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return toHex(new Uint8Array(digest));
}

/**
 * Finds the session a secret opens.
 *
 * @param ctx - The query or mutation that is running.
 * @param secret - What the page sent.
 * @returns The session, or null when the secret opens none or the session has run out.
 */
export async function findSession(
  ctx: Pick<QueryCtx, 'db'>,
  secret: string,
): Promise<Doc<'sessions'> | null> {
  if (!isSecret(secret)) {
    return null;
  }
  const secretHash = await hashSecret(secret);
  const session = await ctx.db
    .query('sessions')
    .withIndex('by_secret_hash', (q) => q.eq('secretHash', secretHash))
    .unique();
  return session && session.expiresAt > Date.now() ? session : null;
}

/**
 * Finds the session a secret opens, for work that cannot go on without one.
 *
 * @param ctx - The query or mutation that is running.
 * @param secret - What the page sent.
 * @returns The session.
 * @throws ConvexError when the secret opens no session.
 */
export async function requireSession(
  ctx: Pick<QueryCtx, 'db'>,
  secret: string,
): Promise<Doc<'sessions'>> {
  const session = await findSession(ctx, secret);
  if (!session) {
    throw new ConvexError('This interview has ended or its two hours are up.');
  }
  return session;
}

/**
 * Writes bytes as hexadecimal digits.
 *
 * @param bytes - The bytes to write.
 */
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
