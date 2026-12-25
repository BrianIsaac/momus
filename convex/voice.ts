import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { hedraSpeech } from './lib/hedraSpeech';
import { toRedacted } from './lib/redacted';
import { ProviderFailure } from './lib/report';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/**
 * How long a file may be in storage without a question that holds it. An action stores it and has a
 * mutation hand it over straight after, so one this old was left by an action that was cut off.
 */
export const STRAY_MS = 60_000;

/** One question of one session. It is all that a scheduled function here is ever given. */
const place = { session: v.id('sessions'), question: v.id('questions') };

/**
 * Starts a voice for every question of a session that has none yet, side by side.
 *
 * Without `HEDRA_VOICE_ID` it starts none, and the browser's own speech reads the questions.
 */
export const start = internalMutation({
  args: { session: v.id('sessions') },
  returns: v.null(),
  handler: async (ctx, { session }) => {
    const questions = await ctx.db
      .query('questions')
      .withIndex('by_session', (q) => q.eq('session', session))
      .collect();
    const waiting = questions.filter(({ voice }) => voice.state === 'waiting');
    if (waiting.length === 0 || !process.env.HEDRA_VOICE_ID?.trim()) {
      return null;
    }
    for (const { _id: question } of waiting) {
      await ctx.db.patch(question, { voice: { state: 'making' } });
      await ctx.scheduler.runAfter(0, internal.voice.make, { session, question });
    }
    return null;
  },
});

/**
 * Makes the voice of one question and keeps it with the question.
 *
 * It looks at the job itself, every second, in place of a scheduled function for each look: a paid
 * call is settled and reported by the action that started it. A question without a voice is no
 * failure of the interview, so this never fails; the question is marked and the reason is logged.
 */
export const make = internalAction({
  args: place,
  returns: v.null(),
  handler: async (ctx, args) => {
    const text = await ctx.runQuery(internal.voice.read, args);
    if (text === null) {
      return null;
    }
    try {
      await store(ctx, args, await hedraSpeech(ctx, args.session, toRedacted(text)));
    } catch (error) {
      console.error(explain(error));
      await ctx.runMutation(internal.voice.giveUp, args);
    }
    return null;
  },
});

/** Reads the text of a question whose voice is being made, or null when there is none any more. */
export const read = internalQuery({
  args: place,
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { session, question: id }) => {
    const question = await ctx.db.get(id);
    return question?.session === session && question.voice.state === 'making'
      ? question.text
      : null;
  },
});

/**
 * Hands a file to its question, from where `convex/retention.ts` deletes it with the session. When
 * the question is gone, the file goes too.
 */
export const keep = internalMutation({
  args: { ...place, file: v.id('_storage') },
  returns: v.null(),
  handler: async (ctx, { session, question: id, file }) => {
    if (!(await ctx.db.system.get(file))) {
      return null;
    }
    const question = await ctx.db.get(id);
    if (question?.session === session && question.voice.state === 'making') {
      await ctx.db.patch(id, { voice: { state: 'ready', file } });
    } else {
      await ctx.storage.delete(file);
    }
    return null;
  },
});

/** Notes that a question will have no voice. */
export const giveUp = internalMutation({
  args: place,
  returns: v.null(),
  handler: async (ctx, { session, question: id }) => {
    const question = await ctx.db.get(id);
    if (question?.session === session && question.voice.state === 'making') {
      await ctx.db.patch(id, { voice: { state: 'failed' } });
    }
    return null;
  },
});

/**
 * Deletes the sound files that no question holds, once they are old enough to have been left behind.
 * Voices are the only sound momus stores.
 */
export const clearStrays = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const files = await ctx.db.system.query('_storage').collect();
    const questions = await ctx.db.query('questions').collect();
    const held = new Set(
      questions.map(({ voice }) => (voice.state === 'ready' ? voice.file : null)),
    );
    for (const { _id, _creationTime, contentType } of files) {
      const isOld = _creationTime <= Date.now() - STRAY_MS;
      if (isOld && contentType?.startsWith('audio/') && !held.has(_id)) {
        await ctx.storage.delete(_id);
      }
    }
    return null;
  },
});

/**
 * Stores a sound and hands it to its question.
 *
 * Between the two nobody holds the file, and an action can be cut off there. So the clean-up is
 * planned before anything is stored.
 *
 * @param ctx - The action that is running.
 * @param args - The question and its session.
 * @param sound - The sound.
 */
async function store(
  ctx: Pick<ActionCtx, 'runMutation' | 'scheduler' | 'storage'>,
  args: { readonly session: Id<'sessions'>; readonly question: Id<'questions'> },
  sound: Blob,
): Promise<void> {
  await ctx.scheduler.runAfter(2 * STRAY_MS, internal.voice.clearStrays, {});
  const file = await ctx.storage.store(sound);
  await ctx.runMutation(internal.voice.keep, { ...args, file });
}

/**
 * Says why there is no voice, for the log. Only sentences of our own are repeated.
 *
 * @param error - What was thrown.
 */
function explain(error: unknown): string {
  if (error instanceof ProviderFailure) {
    return error.message;
  }
  return error instanceof ConvexError && typeof error.data === 'string'
    ? error.data
    : 'A voice could not be made.';
}
