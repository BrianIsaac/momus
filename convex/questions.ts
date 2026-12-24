import { ConvexError, type Infer, v } from 'convex/values';
import { isAllowed } from '../shared/interview/states';
import { MAX_QUESTIONS } from '../shared/interview/types';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { findSession, requireSession } from './lib/owner';
import { toRedacted } from './lib/redacted';
import { questionFields } from './schema';

const newQuestion = v.object(questionFields);

/**
 * Lists the questions of an interview, in order.
 *
 * @returns The questions, or none when the secret opens no session. `voiceUrl` is set once the
 *   question has been voiced.
 */
export const list = query({
  args: { secret: v.string() },
  returns: v.array(
    v.object({
      ...questionFields,
      order: v.number(),
      voice: v.union(
        v.literal('waiting'),
        v.literal('making'),
        v.literal('ready'),
        v.literal('failed'),
      ),
      voiceUrl: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { secret }) => {
    const session = await findSession(ctx, secret);
    if (!session) {
      return [];
    }
    const questions = await ctx.db
      .query('questions')
      .withIndex('by_session', (q) => q.eq('session', session._id))
      .collect();
    return await Promise.all(
      questions.map(async ({ order, text, asks, because, voice }) => ({
        order,
        text,
        asks,
        because,
        voice: voice.state,
        voiceUrl: voice.state === 'ready' ? await ctx.storage.getUrl(voice.file) : null,
      })),
    );
  },
});

/**
 * Writes the questions of a session that is being prepared, which makes it ready.
 *
 * Names and contact details are removed from each text here, as far as they can be found, whatever
 * the caller has removed already: a quote that is put together from two lines can show a name that
 * neither line did.
 */
export const write = internalMutation({
  args: { session: v.id('sessions'), questions: v.array(newQuestion) },
  returns: v.null(),
  handler: async (ctx, { session: id, questions }) => {
    const session = await ctx.db.get(id);
    if (!session) {
      throw new ConvexError('This interview has ended or its two hours are up.');
    }
    await writeQuestions(
      ctx,
      session,
      questions.map(({ text, because, ...rest }) => ({
        ...rest,
        text: toRedacted(text),
        because: toRedacted(because),
      })),
    );
    return null;
  },
});

/**
 * Writes two questions that say they are placeholders, so that the screens can be walked through.
 *
 * It stands in for unit 4 of the build plan, which writes real questions through `write`. Remove it
 * together with the placeholder setup screen, its only caller.
 */
export const writePlaceholders = mutation({
  args: { secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret }) => {
    const session = await requireSession(ctx, secret);
    await writeQuestions(
      ctx,
      session,
      [1, 2].map((number) => ({
        text: `Placeholder for question ${number}.`,
        asks: [],
        because: '',
      })),
    );
    return null;
  },
});

/**
 * Keeps the questions of a session and makes it ready.
 *
 * @param ctx - The mutation that is running.
 * @param session - The session they belong to.
 * @param questions - The questions, in the order they will be asked.
 * @throws ConvexError when there are none or too many, or the session has its questions already.
 */
async function writeQuestions(
  ctx: MutationCtx,
  session: Doc<'sessions'>,
  questions: Infer<typeof newQuestion>[],
): Promise<void> {
  if (questions.length < 1 || questions.length > MAX_QUESTIONS) {
    throw new ConvexError(`An interview has 1 to ${MAX_QUESTIONS} questions.`);
  }
  const ready = { stage: 'ready' } as const;
  if (!isAllowed(session.state, ready, questions.length)) {
    throw new ConvexError('The interview cannot take that step from here.');
  }
  for (const [order, question] of questions.entries()) {
    await ctx.db.insert('questions', {
      session: session._id,
      order,
      ...question,
      voice: { state: 'waiting' },
    });
  }
  await ctx.db.patch(session._id, { state: ready });
}
