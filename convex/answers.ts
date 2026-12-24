import { ConvexError, v } from 'convex/values';
import {
  JUDGE_CALLS_PER_ANSWER,
  MAX_NUDGES_PER_ANSWER,
  MAX_TRANSCRIPT_LENGTH,
} from '../shared/interview/types';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import { findSession, requireSession } from './lib/owner';
import { feedback, shownNudges } from './schema';

/**
 * Reads the answer to one question.
 *
 * @returns The answer, or null when the secret opens no session or the question has no answer yet.
 */
export const get = query({
  args: { secret: v.string(), question: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      transcript: v.string(),
      nudges: shownNudges,
      feedback: v.union(feedback, v.null()),
      judgeCallsLeft: v.number(),
    }),
  ),
  handler: async (ctx, { secret, question }) => {
    const session = await findSession(ctx, secret);
    const answer = session && (await findAnswer(ctx, session._id, question));
    if (!answer) {
      return null;
    }
    return {
      transcript: answer.transcript,
      nudges: answer.nudges,
      feedback: answer.feedback ?? null,
      judgeCallsLeft: answer.judgeCallsLeft,
    };
  },
});

/**
 * Keeps the words of the answer being given, and the nudges shown in it.
 *
 * The caller removes names and contact details first: what arrives here is kept as it is.
 */
export const save = mutation({
  args: {
    secret: v.string(),
    question: v.number(),
    transcript: v.string(),
    nudges: shownNudges,
  },
  returns: v.null(),
  handler: async (ctx, { secret, question, transcript, nudges }) => {
    const session = await requireSession(ctx, secret);
    const { state } = session;
    const isOpen =
      state.stage === 'live' && state.question === question && state.step === 'answering';
    const answer = isOpen ? await findAnswer(ctx, session._id, question) : null;
    if (!answer) {
      throw new ConvexError('That question is not being answered now.');
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      throw new ConvexError('That answer is too long to keep.');
    }
    if (nudges.length > MAX_NUDGES_PER_ANSWER) {
      throw new ConvexError('An answer is shown at most two nudges.');
    }
    await ctx.db.patch(answer._id, { transcript, nudges });
    return null;
  },
});

/**
 * Makes the empty answer that is filled while the person speaks.
 *
 * @param ctx - The mutation that is running.
 * @param question - The question being answered.
 */
export async function openAnswer(ctx: MutationCtx, question: Doc<'questions'>): Promise<void> {
  await ctx.db.insert('answers', {
    session: question.session,
    question: question._id,
    transcript: '',
    nudges: [],
    judgeCallsLeft: JUDGE_CALLS_PER_ANSWER,
  });
}

/**
 * Finds the answer to one question of a session.
 *
 * @param ctx - The query or mutation that is running.
 * @param session - The session, already opened with its secret.
 * @param order - The place of the question in the interview, counted from 0.
 */
async function findAnswer(
  ctx: Pick<QueryCtx, 'db'>,
  session: Id<'sessions'>,
  order: number,
): Promise<Doc<'answers'> | null> {
  const question = await ctx.db
    .query('questions')
    .withIndex('by_session', (q) => q.eq('session', session).eq('order', order))
    .unique();
  if (!question) {
    return null;
  }
  return await ctx.db
    .query('answers')
    .withIndex('by_question', (q) => q.eq('question', question._id))
    .unique();
}
