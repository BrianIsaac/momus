import { ConvexError, v } from 'convex/values';
import type { Given } from '../shared/feedback/grounding';
import { type Feedback, parseFeedback, sayCut } from '../shared/feedback/parse';
import { buildInstructions, buildSchema } from '../shared/feedback/prompt';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, action, internalMutation, internalQuery } from './_generated/server';
import { hedraText, TextFailure, type TextRequest } from './lib/hedraText';
import { requireSession } from './lib/owner';
import { cleanToSend } from './lib/redacted';
import { feedback, questionFields } from './schema';
import { LIMITS } from './spend';

/**
 * Room for four comments with their quotes and for a better answer of two minutes, and for the
 * reasoning that comes before them.
 */
const MAX_TOKENS = 4000;
/** How long to wait for the reply, in milliseconds. */
const WAIT_MS = 20_000;
/** What a person can do when there is no review and there will be none. */
const GO_ON = 'You can go on with the interview.';

/** What the answer in hand and what is known about it come to. */
const reviewed = v.object({
  answer: v.id('answers'),
  question: v.string(),
  asks: questionFields.asks,
  transcript: v.string(),
  notes: v.string(),
  resume: v.string(),
  /** The review, when it was written before. */
  feedback: v.union(feedback, v.null()),
  hasCallLeft: v.boolean(),
});

/**
 * Reviews an answer: comments on it, and a better answer made of what the person said and noted and
 * of their résumé.
 *
 * The text model is asked once for each answer, whatever comes of it. A review that was written
 * before is given again. The question, the answer, the notes and the résumé are redacted here again,
 * and nothing else about the person is sent. What the model writes is checked by `parseFeedback`.
 *
 * @returns The review, which is also kept with the answer.
 */
export const write = action({
  args: { secret: v.string(), question: v.number() },
  returns: feedback,
  handler: async (ctx, args): Promise<Feedback> => {
    const found = await ctx.runQuery(internal.feedback.open, args);
    if (found.feedback) {
      return found.feedback;
    }
    const [question, answer, notes, resume] = [
      found.question,
      found.transcript,
      found.notes,
      found.resume,
    ].map(cleanToSend);
    if (!question || !answer || !/[\p{L}\p{N}]/u.test(answer)) {
      throw new ConvexError(
        `No words of this answer were kept, so there is nothing to review. ${GO_ON}`,
      );
    }
    if (!found.hasCallLeft) {
      throw new ConvexError(`momus has had its one try at a review of this answer. ${GO_ON}`);
    }
    const [hasNotes, hasResume] = [Boolean(notes), Boolean(resume)];
    const request = {
      job: { service: 'hedra_feedback' as const, answer: found.answer },
      instructions: buildInstructions(found.asks, hasNotes, hasResume),
      given: [question, answer, ...(notes ? [notes] : []), ...(resume ? [resume] : [])],
      schema: { name: 'interview_feedback', schema: buildSchema(hasNotes, hasResume) },
      maxTokens: MAX_TOKENS,
      waitMs: WAIT_MS,
    };
    const written = await askForFeedback(ctx, request, {
      answer,
      notes: notes ?? '',
      resume: resume ?? '',
    });
    await ctx.runMutation(internal.feedback.keep, { answer: found.answer, feedback: written });
    return written;
  },
});

/** Finds the answer that is being reviewed, with its question and what the person gave in set-up. */
export const open = internalQuery({
  args: { secret: v.string(), question: v.number() },
  returns: reviewed,
  handler: async (ctx, { secret, question: order }) => {
    const { _id: session, state, facts, resume } = await requireSession(ctx, secret);
    const isReviewed =
      state.stage === 'live' &&
      state.question === order &&
      (state.step === 'reviewing' || state.step === 'done');
    const question = isReviewed
      ? await ctx.db
          .query('questions')
          .withIndex('by_session', (q) => q.eq('session', session).eq('order', order))
          .unique()
      : null;
    const answer =
      question &&
      (await ctx.db
        .query('answers')
        .withIndex('by_question', (q) => q.eq('question', question._id))
        .unique());
    if (!answer) {
      throw new ConvexError('That answer is not being reviewed now.');
    }
    const holds = await ctx.db
      .query('spendHolds')
      .withIndex('by_answer', (q) => q.eq('answer', answer._id).eq('service', 'hedra_feedback'))
      .collect();
    const calls = holds.reduce((total, hold) => total + hold.calls, 0);
    return {
      answer: answer._id,
      question: question.text,
      asks: question.asks,
      transcript: answer.transcript,
      notes: facts ?? '',
      resume: resume ?? '',
      feedback: answer.feedback ?? null,
      hasCallLeft: calls < (LIMITS.hedra_feedback?.calls ?? 0),
    };
  },
});

/** Keeps the review with the answer, if the interview is still there. */
export const keep = internalMutation({
  args: { answer: v.id('answers'), feedback },
  returns: v.null(),
  handler: async (ctx, { answer: id, feedback: written }) => {
    const answer = await ctx.db.get(id);
    const session = answer && (await ctx.db.get(answer.session));
    if (!session || session.expiresAt <= Date.now()) {
      throw new ConvexError('This interview has ended or its two hours are up.');
    }
    await ctx.db.patch(id, { feedback: written });
    return null;
  },
});

/**
 * Asks the model for a review, once.
 *
 * @param ctx - The action that is running.
 * @param request - The request, for an answer.
 * @param sources - What the better answer may be made of, as it is sent.
 * @throws ConvexError with a sentence for the person.
 */
async function askForFeedback(
  ctx: Pick<ActionCtx, 'runMutation'>,
  request: TextRequest & {
    readonly job: { readonly service: 'hedra_feedback'; readonly answer: Id<'answers'> };
  },
  sources: Given,
): Promise<Feedback> {
  try {
    return await hedraText(ctx, request, (reply) => sayCut(parseFeedback(reply, sources)));
  } catch (error) {
    if (error instanceof TextFailure) {
      console.error(error.message);
      throw new ConvexError(
        `momus could not write a review of this answer, and it has one try for each. ${GO_ON}`,
      );
    }
    throw error;
  }
}
