import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation } from './_generated/server';
import { hashSecret } from './lib/owner';
import { removeHolds } from './spend';

/** The most sessions one sweep removes, so that it stays within what one mutation may do. */
export const SWEEP_SIZE = 50;

/**
 * Ends a session for good: everything kept about it is deleted, at whatever step it is.
 *
 * It also works once the two hours are up, when the secret opens nothing any more. Asking again, or
 * with a secret that belongs to no session, does nothing.
 */
export const end = mutation({
  args: { secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret }) => {
    const secretHash = await hashSecret(secret);
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_secret_hash', (q) => q.eq('secretHash', secretHash))
      .unique();
    if (session) {
      await deleteSession(ctx, session._id);
    }
    return null;
  },
});

/** Deletes sessions whose two hours are up, the oldest first. `convex/crons.ts` runs it. */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query('sessions')
      .withIndex('by_expires_at', (q) => q.lte('expiresAt', Date.now()))
      .take(SWEEP_SIZE);
    for (const session of expired) {
      await deleteSession(ctx, session._id);
    }
    if (expired.length === SWEEP_SIZE) {
      await ctx.scheduler.runAfter(0, internal.retention.sweep, {});
    }
    return null;
  },
});

/**
 * Deletes a session with its questions, its answers and its voice files, and with what it had set
 * aside of the day's cap.
 *
 * A file that is already gone is passed over. Failing on it would keep the session for ever.
 *
 * The holds go in the same mutation: in one of its own, a session still alive could hold again in
 * between. They go by `removeHolds` and never by hand, so that a call still under way is counted at
 * what it cost.
 *
 * @param ctx - The mutation that is running.
 * @param session - The session.
 */
async function deleteSession(ctx: MutationCtx, session: Id<'sessions'>): Promise<void> {
  const answers = await ctx.db
    .query('answers')
    .withIndex('by_session', (q) => q.eq('session', session))
    .collect();
  for (const answer of answers) {
    await ctx.db.delete(answer._id);
  }
  const questions = await ctx.db
    .query('questions')
    .withIndex('by_session', (q) => q.eq('session', session))
    .collect();
  for (const { _id, voice } of questions) {
    if (voice.state === 'ready' && (await ctx.db.system.get(voice.file))) {
      await ctx.storage.delete(voice.file);
    }
    await ctx.db.delete(_id);
  }
  await removeHolds(ctx, session);
  await ctx.db.delete(session);
}
