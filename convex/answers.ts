import { ConvexError, v } from 'convex/values';
import {
  JUDGE_CALLS_PER_ANSWER,
  MAX_NUDGES_PER_ANSWER,
  MAX_TRANSCRIPT_LENGTH,
} from '../shared/interview/types';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import { findSession, requireSession } from './lib/owner';
import { toRedacted } from './lib/redacted';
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
 * Names and contact details are removed here, as far as they can be found, whatever the caller has
 * removed already. The person's own name is not known here, so only the page can look for it. Words
 * that have been through redaction come out as they came. The marks can make words longer, so their
 * length is checked before, to bound the work, and after, to bound what is kept.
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
    requireKeepable(transcript);
    const redacted = toRedacted(transcript);
    requireKeepable(redacted);
    if (nudges.length > MAX_NUDGES_PER_ANSWER) {
      throw new ConvexError('An answer is shown at most two nudges.');
    }
    await ctx.db.patch(answer._id, { transcript: redacted, nudges });
    return null;
  },
});

/**
 * Stops at words that are longer than an answer may be.
 *
 * @param words - The words, before or after redaction.
 * @throws ConvexError when they are too long.
 */
function requireKeepable(words: string): void {
  if (words.length > MAX_TRANSCRIPT_LENGTH) {
    throw new ConvexError('That answer is too long to keep.');
  }
}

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
