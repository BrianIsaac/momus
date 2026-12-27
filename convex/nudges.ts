import { ConvexError, v } from 'convex/values';
import { completeChat, HedraError } from '../shared/hedra/chat';
import { JUDGE_CALLS_PER_ANSWER } from '../shared/interview/types';
import { buildMessages, type Message, parseReply, replySchema } from '../shared/nudge/prompt';
import { RULES } from '../shared/nudge/rules';
import { type FailureKind, JudgeFailure, type Part, type Said } from '../shared/nudge/types';
import type { Amounts } from '../shared/spend/prices';
import { mostTokens } from '../shared/spend/estimate';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { action, internalMutation, mutation, type QueryCtx } from './_generated/server';
import { findSession, requireSession } from './lib/owner';
import { heldCall } from './lib/paidCall';
import { type RedactedText, toRedacted } from './lib/redacted';
import { ProviderFailure } from './lib/report';
import { questionFields } from './schema';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/** The most of an answer that is sent, in characters. Three minutes of fast speech is about half. */
export const MAX_HEARD_LENGTH = 6_000;
/** Room for a little reasoning and three short quotes. The harness asks for as much. */
const MAX_TOKENS = 600;
const SERVICE = 'hedra_judge';
/** What redaction leaves of a text it gives up. A model would find nothing said in it. */
const GIVEN_UP = '[contact]';
/** The most bytes one character of an answer takes, for the worst case of a call. */
const WIDEST_BYTES = 3;

/** What the page counts each failure of a call as. */
const KINDS: Readonly<Record<ProviderFailure['kind'], FailureKind>> = {
  refused: 'error',
  unreachable: 'error',
  unreadable: 'malformed',
  timeout: 'timeout',
};

/** What the page is told of a call that gave no quotes. A type alone: the page has no code of this file. */
export type CallFailure = {
  readonly kind: FailureKind;
  /** Whether no more calls will be made for this answer. */
  readonly isFinal: boolean;
  /** One of our own sentences, for whoever runs momus. It holds nothing a person said. */
  readonly why: string;
};

/** What the model is asked, all of it. */
interface JudgeRequest {
  readonly messages: readonly Message[];
  readonly schema: Readonly<Record<string, unknown>>;
}

const ofAnswer = { secret: v.string(), question: v.number() };
const quote = v.union(v.string(), v.null());

/**
 * Makes ready for the nudges of an answer that starts: it holds the worst case of all its calls.
 *
 * An answer has one hold. Asking again changes nothing, and once the hold is closed no other is made.
 */
export const open = mutation({
  args: ofAnswer,
  returns: v.null(),
  handler: async (ctx, about) => {
    const { answer, question } = await requireOpenAnswer(ctx, about);
    const holds = await ctx.db
      .query('spendHolds')
      .withIndex('by_answer', (q) => q.eq('answer', answer._id).eq('service', SERVICE))
      .collect();
    if (holds.length > 0) {
      if (holds.every(({ settledMicros }) => settledMicros !== undefined)) {
        throw new ConvexError('The nudges of this answer are over.');
      }
      return null;
    }
    readSetting('HEDRA_API_KEY');
    await ctx.runMutation(internal.spend.reserve, {
      service: SERVICE,
      answer: answer._id,
      model: readSetting('HEDRA_TEXT_MODEL'),
      worst: {
        inputToken: countMostTokens(question),
        outputToken: MAX_TOKENS,
      },
      calls: JUDGE_CALLS_PER_ANSWER,
    });
    return null;
  },
});

/**
 * Asks the model which parts of the question have been said so far.
 *
 * The page sends words it has redacted, and they are redacted here again. What comes back are quotes
 * from the model. Whether they were said is for the page to look up, which counts those that were not.
 *
 * @returns The words that say each part, or null for a part that was not said or not asked for.
 * @throws ConvexError with a `CallFailure` whenever there is no such reply. A call that was refused
 *   before it was made is the last one of the answer.
 */
export const judge = action({
  args: { ...ofAnswer, heard: v.string(), parts: v.optional(questionFields.asks) },
  returns: v.object({ ownPart: quote, specifics: quote, result: quote }),
  handler: async (ctx, { heard, parts, ...about }): Promise<Said> => {
    let answer: Id<'answers'> | null = null;
    try {
      const redacted = redactHeard(heard);
      const access = {
        apiKey: readSetting('HEDRA_API_KEY'),
        model: readSetting('HEDRA_TEXT_MODEL'),
      };
      const taken = await ctx.runMutation(internal.nudges.takeCall, about);
      answer = taken.answer;
      // The page may narrow the saved question, never add parts or enlarge its hold.
      const asks = taken.asks.filter((part) => !parts || parts.includes(part));
      const request = writeRequest({ text: taken.text, asks }, redacted);
      return await heldCall(ctx, { service: SERVICE, answer }, (spent) =>
        askForQuotes(access, request, asks, spent),
      );
    } catch (error) {
      if (error instanceof ProviderFailure) {
        throw fail({ kind: KINDS[error.kind], isFinal: false, why: error.message });
      }
      if (answer) {
        await ctx.runMutation(internal.spend.close, { service: SERVICE, answer });
      }
      throw fail({ kind: 'error', isFinal: true, why: explain(error) });
    }
  },
});

/** Settles the hold of an answer whose nudges are over, which gives back what was not used. */
export const close = mutation({
  args: ofAnswer,
  returns: v.null(),
  handler: async (ctx, { secret, question: order }) => {
    const session = await findSession(ctx, secret);
    const found = session && (await findAnswer(ctx, session._id, order));
    if (found) {
      await ctx.runMutation(internal.spend.close, { service: SERVICE, answer: found.answer._id });
    }
    return null;
  },
});

/** Counts one of the calls an answer may make, and says what is being asked in it. */
export const takeCall = internalMutation({
  args: ofAnswer,
  returns: v.object({
    answer: v.id('answers'),
    text: questionFields.text,
    asks: questionFields.asks,
  }),
  handler: async (ctx, about) => {
    const { answer, question } = await requireOpenAnswer(ctx, about);
    if (answer.judgeCallsLeft < 1) {
      throw new ConvexError('This answer has used all the calls it may make.');
    }
    await ctx.db.patch(answer._id, { judgeCallsLeft: answer.judgeCallsLeft - 1 });
    return { answer: answer._id, text: question.text, asks: question.asks };
  },
});

/**
 * Finds the answer that is being given to a question.
 *
 * @param ctx - The mutation that is running.
 * @param about - The secret of the session, and the place of the question, counted from 0.
 * @throws ConvexError when the secret opens no session, or that question is not being answered.
 */
async function requireOpenAnswer(
  ctx: Pick<QueryCtx, 'db'>,
  { secret, question: order }: { readonly secret: string; readonly question: number },
): Promise<{ answer: Doc<'answers'>; question: Doc<'questions'> }> {
  const { _id: session, state } = await requireSession(ctx, secret);
  const isOpen = state.stage === 'live' && state.step === 'answering' && state.question === order;
  const found = isOpen ? await findAnswer(ctx, session, order) : null;
  if (!found) {
    throw new ConvexError('That question is not being answered now.');
  }
  return found;
}

/**
 * Finds a question of a session with its answer.
 *
 * @param ctx - The mutation that is running.
 * @param session - The session, already opened with its secret.
 * @param order - The place of the question, counted from 0.
 * @returns Both, or null when either is missing.
 */
async function findAnswer(
  ctx: Pick<QueryCtx, 'db'>,
  session: Id<'sessions'>,
  order: number,
): Promise<{ answer: Doc<'answers'>; question: Doc<'questions'> } | null> {
  const question = await ctx.db
    .query('questions')
    .withIndex('by_session', (q) => q.eq('session', session).eq('order', order))
    .unique();
  const answer =
    question &&
    (await ctx.db
      .query('answers')
      .withIndex('by_question', (q) => q.eq('question', question._id))
      .unique());
  return answer ? { answer, question } : null;
}

/**
 * Removes names and contact details from what was heard, whatever the page has removed.
 *
 * @param heard - What the page sent.
 * @throws ConvexError when it is too long before or after, or when redaction gave the text up.
 */
function redactHeard(heard: string): RedactedText {
  const redacted = heard.length > MAX_HEARD_LENGTH ? null : toRedacted(heard);
  if (redacted === null || redacted.length > MAX_HEARD_LENGTH) {
    throw new ConvexError('That answer is too long to ask about.');
  }
  if (redacted.trim() === GIVEN_UP) {
    throw new ConvexError('Nothing of that answer was left after redaction.');
  }
  return redacted;
}

/**
 * Writes what the model is asked, in the words the harness measures.
 *
 * @param question - The question, and the parts it asks for.
 * @param heard - What was heard, redacted.
 */
function writeRequest(
  { text, asks }: { readonly text: string; readonly asks: readonly Part[] },
  heard: RedactedText,
): JudgeRequest {
  return {
    messages: buildMessages({ question: toRedacted(text), asks, heard }),
    schema: replySchema(asks),
  };
}

/**
 * Counts the most tokens a request about a question can be, with the longest answer there can be.
 *
 * The length of that answer is added and the answer itself is never written out: redacting so long a
 * text takes most of the second that Convex gives a mutation, and past it there are no nudges.
 *
 * @param question - The question, and the parts it asks for.
 */
function countMostTokens(question: {
  readonly text: string;
  readonly asks: readonly Part[];
}): number {
  const { messages, schema } = writeRequest(question, toRedacted(''));
  const withoutAnswer = [...messages.map(({ content }) => content), JSON.stringify(schema)];
  return mostTokens(withoutAnswer) + MAX_HEARD_LENGTH * WIDEST_BYTES;
}

/**
 * Makes the call to the model and reads its reply, all inside the paid call, so that whatever goes
 * wrong is settled and reported once with its kind.
 *
 * @param access - The key and the model.
 * @param request - What to ask.
 * @param asks - The parts that are asked for.
 * @param spent - Told what the call used, before the reply is read.
 * @returns The quotes.
 * @throws {ProviderFailure} When there are none. It holds nothing that was sent or replied.
 */
async function askForQuotes(
  access: { readonly apiKey: string; readonly model: string },
  { messages, schema }: JudgeRequest,
  asks: readonly Part[],
  spent: (used: Amounts) => void,
): Promise<Said> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), RULES.giveUpMs);
  try {
    const { text, usage } = await completeChat({
      ...access,
      fetch: (url, init) => fetch(url, init),
      signal: deadline.signal,
      messages,
      schema: { name: 'said_so_far', schema },
      maxTokens: MAX_TOKENS,
    });
    if (usage) {
      spent({ inputToken: usage.inputTokens, outputToken: usage.outputTokens });
    }
    return parseReply(text, asks);
  } catch (error) {
    if (deadline.signal.aborted) {
      throw new ProviderFailure('Hedra', 'timeout', null);
    }
    if (error instanceof HedraError) {
      throw new ProviderFailure('Hedra', error.kind, error.status);
    }
    throw error instanceof JudgeFailure ? new ProviderFailure('Hedra', 'unreadable', null) : error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Puts a failure in the form in which it reaches the page.
 *
 * @param failure - What the page is told.
 */
function fail(failure: CallFailure): ConvexError<CallFailure> {
  return new ConvexError(failure);
}

/**
 * Finds the sentence of a refusal.
 *
 * @param error - What was thrown.
 * @returns Our own sentence, and never the words of any other error.
 */
function explain(error: unknown): string {
  return error instanceof ConvexError && typeof error.data === 'string'
    ? error.data
    : 'The call could not be made.';
}

/**
 * Reads a setting of the deployment.
 *
 * @param name - The name of the setting.
 * @throws ConvexError when it is empty, saying which one.
 */
function readSetting(name: 'HEDRA_API_KEY' | 'HEDRA_TEXT_MODEL'): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new ConvexError(`${name} is not set, so no nudge can be given.`);
  }
  return value;
}
