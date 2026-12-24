import { ConvexError, v } from 'convex/values';
import { parseQuestions, type NewQuestion, UnreadableReply } from '../shared/questions/parse';
import {
  buildInstructions,
  leaveOutOrders,
  MAX_POST_LENGTH,
  MIN_POST_LENGTH,
  REPLY_SCHEMA,
} from '../shared/questions/prompt';
import { internal } from './_generated/api';
import { type ActionCtx, action, internalMutation, internalQuery } from './_generated/server';
import { readJobPost } from './lib/firecrawl';
import { hedraText, TextFailure, type TextRequest } from './lib/hedraText';
import { requireSession } from './lib/owner';
import { toRedacted } from './lib/redacted';
import { questionFields, round } from './schema';

/** The longest notes that are kept, and the longest name of a company, in characters. */
export const MAX_NOTES_LENGTH = 10_000;
export const MAX_COMPANY_LENGTH = 100;
/** Room for six questions with their quotes. */
const MAX_TOKENS = 1500;
/** How long to wait for the questions, in milliseconds. */
const WAIT_MS = 30_000;

/**
 * Reads the job post a link leads to. Nothing of it is kept, and it is not sent to the text model:
 * the page gets it back and sends it on with `writeQuestions`, as it would a pasted one.
 *
 * @returns The text of the page, with names and contact details removed.
 */
export const readLink = action({
  args: { secret: v.string(), link: v.string() },
  returns: v.string(),
  handler: async (ctx, { secret, link }): Promise<string> => {
    const session = await ctx.runQuery(internal.prepare.open, { secret });
    return await readJobPost(ctx, session, link);
  },
});

/**
 * Writes the questions of an interview from a job post, which makes the interview ready.
 *
 * Names and contact details are removed here whatever the page has removed. The notes are kept for
 * the better answers and are not sent, because the questions come from the post alone.
 */
export const writeQuestions = action({
  args: {
    secret: v.string(),
    company: v.string(),
    round,
    post: v.string(),
    notes: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const session = await ctx.runQuery(internal.prepare.open, { secret: args.secret });
    refuseLongText(args);
    const post = toRedacted(leaveOutOrders(args.post).trim());
    const company = toRedacted(leaveOutOrders(args.company).replace(/\s+/g, ' ').trim());
    if (post.length < MIN_POST_LENGTH) {
      throw new ConvexError('That is too short for a job post. Paste the whole text.');
    }
    const questions = await askForQuestions(ctx, post, {
      job: { service: 'hedra_questions', session },
      instructions: buildInstructions(args.round, company !== ''),
      given: company === '' ? [post] : [company, post],
      schema: { name: 'interview_questions', schema: REPLY_SCHEMA },
      maxTokens: MAX_TOKENS,
      waitMs: WAIT_MS,
    });
    await ctx.runMutation(internal.prepare.keep, {
      session,
      company,
      round: args.round,
      jobPost: post,
      facts: toRedacted(args.notes.trim()),
      questions,
    });
    return null;
  },
});

/** Finds the session of a secret, for as long as its questions are not written. */
export const open = internalQuery({
  args: { secret: v.string() },
  returns: v.id('sessions'),
  handler: async (ctx, { secret }) => {
    const session = await requireSession(ctx, secret);
    if (session.state.stage !== 'preparing') {
      throw new ConvexError('The questions of this interview are written already.');
    }
    return session._id;
  },
});

/**
 * Keeps the questions with what they were made from, all of it or nothing. Every text given to it has
 * been redacted.
 */
export const keep = internalMutation({
  args: {
    session: v.id('sessions'),
    company: v.string(),
    round,
    jobPost: v.string(),
    facts: v.string(),
    questions: v.array(v.object(questionFields)),
  },
  returns: v.null(),
  handler: async (ctx, { session, questions, company, facts, ...rest }) => {
    await ctx.runMutation(internal.questions.write, { session, questions });
    await ctx.db.patch(session, {
      ...rest,
      ...(company !== '' && { company }),
      ...(facts !== '' && { facts }),
    });
    return null;
  },
});

/**
 * Refuses text that is longer than what is sent or kept.
 *
 * @param given - What the page sent.
 * @throws ConvexError naming what is too long, and never repeating it.
 */
function refuseLongText({
  post,
  notes,
  company,
}: {
  readonly post: string;
  readonly notes: string;
  readonly company: string;
}): void {
  if (post.length > MAX_POST_LENGTH) {
    throw new ConvexError('That job post is too long. Paste only the part about the job.');
  }
  if (notes.length > MAX_NOTES_LENGTH) {
    throw new ConvexError('Those notes are too long. Keep the ones that matter for this job.');
  }
  if (company.length > MAX_COMPANY_LENGTH) {
    throw new ConvexError('That name of a company is too long.');
  }
}

/**
 * Asks the model for questions, and once more when its reply cannot be read.
 *
 * @param ctx - The action that is running.
 * @param post - The post, as it is sent.
 * @param request - The request.
 * @returns At least one question.
 * @throws ConvexError with a sentence for the person.
 */
async function askForQuestions(
  ctx: Pick<ActionCtx, 'runMutation'>,
  post: string,
  request: TextRequest,
): Promise<NewQuestion[]> {
  const ask = async (): Promise<NewQuestion[]> =>
    parseQuestions(await hedraText(ctx, request), { post, instructions: request.instructions });
  let questions: NewQuestion[];
  try {
    questions = await ask().catch((error: unknown) => {
      if (isUnreadable(error)) {
        return ask();
      }
      throw error;
    });
  } catch (error) {
    if (error instanceof TextFailure || error instanceof UnreadableReply) {
      console.error(error.message);
      throw new ConvexError('momus could not write the questions. Try again.');
    }
    throw error;
  }
  if (questions.length === 0) {
    throw new ConvexError(
      'momus found nothing to ask about in that text. Paste the whole job post.',
    );
  }
  return questions;
}

/**
 * Tells whether a call was answered with something that is no list of questions.
 *
 * @param error - What was thrown.
 */
function isUnreadable(error: unknown): boolean {
  return (
    error instanceof UnreadableReply ||
    (error instanceof TextFailure && error.kind === 'unreadable')
  );
}
