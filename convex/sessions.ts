import { ConvexError, v } from 'convex/values';
import { isAllowed } from '../shared/interview/states';
import { SESSION_LIFETIME_MS, type SessionView } from '../shared/interview/types';
import { internal } from './_generated/api';
import { action, internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { openAnswer } from './answers';
import { findSession, hashSecret, isSecret, makeSecret, requireSession } from './lib/owner';
import { finishedState, interviewState, liveState, round } from './schema';
import { dayOf, listRecentStarts, writeDay } from './spend';

/** The most sessions that may be started in any hour, by everybody together. */
const MAX_STARTS_PER_HOUR = 20;

/**
 * Starts a session.
 *
 * It is an action because only an action has random numbers nobody can repeat.
 *
 * The caller states that the person has said yes to the microphone. Without that the call is refused
 * before anything is counted or written. The yes is not kept, and it cannot be checked here.
 *
 * The page may bring the secret. When the connection goes, it cannot tell whether its request arrived,
 * and asks again with the same one: a session that is there already is then neither made nor counted
 * twice.
 *
 * @returns The secret that opens the session. It is kept nowhere in the backend.
 */
export const start = action({
  args: { microphone: v.literal(true), secret: v.optional(v.string()) },
  returns: v.string(),
  handler: async (ctx, { secret = makeSecret() }): Promise<string> => {
    if (!isSecret(secret)) {
      throw new Error('That is not a secret of a session.');
    }
    await ctx.runMutation(internal.sessions.create, { secretHash: await hashSecret(secret) });
    return secret;
  },
});

/**
 * Writes the row of a new session, which can be opened for two hours, unless too many are new. It does
 * nothing when the secret has a session already.
 */
export const create = internalMutation({
  args: { secretHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { secretHash }) => {
    const made = await ctx.db
      .query('sessions')
      .withIndex('by_secret_hash', (q) => q.eq('secretHash', secretHash))
      .unique();
    if (made) {
      return null;
    }
    await countStart(ctx);
    await ctx.db.insert('sessions', {
      secretHash,
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + SESSION_LIFETIME_MS,
    });
    return null;
  },
});

/**
 * Tells the page where its interview has got to.
 *
 * @returns The session, or null when the secret opens none.
 */
export const get = query({
  args: { secret: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      state: interviewState,
      questionCount: v.number(),
      company: v.union(v.string(), v.null()),
      round: v.union(round, v.null()),
      sample: v.boolean(),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, { secret }): Promise<SessionView | null> => {
    const session = await findSession(ctx, secret);
    if (!session) {
      return null;
    }
    const questions = await ctx.db
      .query('questions')
      .withIndex('by_session', (q) => q.eq('session', session._id))
      .collect();
    return {
      state: session.state,
      questionCount: questions.length,
      company: session.company ?? null,
      round: session.round ?? null,
      sample: session.sample,
      expiresAt: session.expiresAt,
    };
  },
});

/**
 * Takes the interview to its next state. The page asks for the state by name, so asking twice
 * cannot skip one. `ready` cannot be asked for: a session is ready when its questions are written.
 */
export const move = mutation({
  args: { secret: v.string(), to: v.union(liveState, finishedState) },
  returns: v.null(),
  handler: async (ctx, { secret, to }) => {
    const session = await requireSession(ctx, secret);
    const questions = await ctx.db
      .query('questions')
      .withIndex('by_session', (q) => q.eq('session', session._id))
      .collect();
    if (!isAllowed(session.state, to, questions.length)) {
      throw new ConvexError('The interview cannot take that step from here.');
    }
    const question = to.stage === 'live' ? questions[to.question] : undefined;
    if (question && to.stage === 'live' && to.step === 'answering') {
      await openAnswer(ctx, question);
    }
    await ctx.db.patch(session._id, { state: to });
    return null;
  },
});

/**
 * Counts a session that is being started among those of the last hour.
 *
 * The starts are kept with the newest day of spending, where they outlive the sessions.
 *
 * @param ctx - The mutation that is running.
 * @throws ConvexError when as many as are allowed have been started already.
 */
async function countStart(ctx: MutationCtx): Promise<void> {
  const recent = await listRecentStarts(ctx);
  if (recent.length >= MAX_STARTS_PER_HOUR) {
    throw new ConvexError(
      'Many interviews have been started in the last hour. Try again a little later.',
    );
  }
  const now = Date.now();
  await writeDay(ctx, dayOf(now), { recentStarts: [...recent, now] });
}
