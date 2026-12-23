import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

/**
 * The tables momus keeps in Convex.
 *
 * A session holds no name, answer or recording: only where the interview has got
 * to. What later units add is listed in the build plan.
 */
export default defineSchema({
  sessions: defineTable({
    phase: v.union(v.literal('preparing'), v.literal('live'), v.literal('finished')),
    expiresAt: v.number(),
  }).index('by_expires_at', ['expiresAt']),
});
