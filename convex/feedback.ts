import { ConvexError, v } from 'convex/values';
import { type Feedback, parseFeedback, sayCut, UnreadableFeedback } from '../shared/feedback/parse';
import { buildInstructions, buildSchema } from '../shared/feedback/prompt';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, action, internalMutation, internalQuery } from './_generated/server';
import { hedraText, TextFailure, type TextRequest } from './lib/hedraText';
import { requireSession } from './lib/owner';
import { type RedactedText, toRedacted } from './lib/redacted';
import { ProviderFailure, reportFailedCall } from './lib/report';
import { feedback, questionFields } from './schema';
import { LIMITS } from './spend';

/** Room for four comments with their quotes and for a better answer of two minutes. */
const MAX_TOKENS = 1500;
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
  /** The review, when it was written before. */
  feedback: v.union(feedback, v.null()),
  hasCallLeft: v.boolean(),
});

/**
 * Reviews an answer: comments on it, and a better answer made of what the person said and noted.
 *
 * The text model is asked once for each answer, whatever comes of it. A review that was written
 * before is given again. The question, the answer and the notes are redacted here again, and nothing
 * else about the person is sent. What the model writes is checked by `parseFeedback`.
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
    const [question, answer, notes] = [found.question, found.transcript, found.notes].map(clean);
    if (!question || !answer || !/[\p{L}\p{N}]/u.test(answer)) {
      throw new ConvexError(
        `No words of this answer were kept, so there is nothing to review. ${GO_ON}`,
      );
    }
    if (!found.hasCallLeft) {
      throw new ConvexError(`momus has had its one try at a review of this answer. ${GO_ON}`);
    }
    const written = await askForFeedback(ctx, {
      job: { service: 'hedra_feedback', answer: found.answer },
      instructions: buildInstructions(found.asks, Boolean(notes)),
      given: notes ? [question, answer, notes] : [question, answer],
      schema: { name: 'interview_feedback', schema: buildSchema(Boolean(notes)) },
      maxTokens: MAX_TOKENS,
      waitMs: WAIT_MS,
    });
    await ctx.runMutation(internal.feedback.keep, { answer: found.answer, feedback: written });
    return written;
  },
});

/** Finds the answer that is being reviewed, with its question and the notes of the person. */
export const open = internalQuery({
  args: { secret: v.string(), question: v.number() },
  returns: reviewed,
  handler: async (ctx, { secret, question: order }) => {
    const { _id: session, state, facts } = await requireSession(ctx, secret);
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
 * Characters that are not drawn: Unicode's class Cf, those it says to ignore by default, and control
 * characters that end no line and are no tab. A few of them do show or change how others are drawn.
 */
const UNSEEN = /(?:[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\s\u0085])\p{Cc})+/gu;
/** Where one parts a word from a number or from a name after it, and not before the "@" of an address. */
const PARTING =
  /\u200b(?:(?<=\p{L}\u200b)(?=[\d(])|(?<=\d\u200b)(?=\p{L})|(?<=\p{Ll}\u200b)(?=\p{Lu}))(?!\S*@)/gu;
/** What an earlier redaction left of an address that such a character cut in two. */
const CUT_ADDRESS = /[^\s@]{1,64}@[^\s@]{0,255}\[contact\]/g;

/**
 * Makes a text fit to send. Characters that are not drawn go, because inside a number or an address
 * they hide it from the redaction, and a blank of any width becomes a plain space for the same reason.
 * Where such a character parts a number or a name from the word beside it, the text is redacted once
 * before that goes. An address that was cut by an earlier redaction goes whole.
 *
 * @param text - What was kept.
 */
function clean(text: string): RedactedText {
  const marked = text.replace(/[\p{Zs}\u2800]/gu, ' ').replace(UNSEEN, '\u200b');
  const parted = marked.replace(PARTING, '\u2060').replaceAll('\u200b', '');
  const whole = toRedacted(parted).replaceAll('\u2060', '');
  return toRedacted(whole.replace(CUT_ADDRESS, '[contact]').trim());
}

/**
 * Asks the model for a review, once.
 *
 * @param ctx - The action that is running.
 * @param request - The request, for an answer.
 * @throws ConvexError with a sentence for the person.
 */
async function askForFeedback(
  ctx: Pick<ActionCtx, 'runMutation'>,
  request: TextRequest & {
    readonly job: { readonly service: 'hedra_feedback'; readonly answer: Id<'answers'> };
  },
): Promise<Feedback> {
  const [, answer = '', notes = ''] = request.given;
  try {
    const reply = await hedraText(ctx, request);
    try {
      return sayCut(parseFeedback(reply, { answer, notes }));
    } catch (error) {
      if (error instanceof UnreadableFeedback) {
        // `hedraText` gives the text once its call is settled, so `paidCall` cannot report this.
        await reportFailedCall(
          request.job.service,
          new ProviderFailure('Hedra', 'unreadable', null),
        );
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof TextFailure || error instanceof UnreadableFeedback) {
      console.error(error.message);
      throw new ConvexError(
        `momus could not write a review of this answer, and it has one try for each. ${GO_ON}`,
      );
    }
    throw error;
  }
}
