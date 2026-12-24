import { ConvexError, v } from 'convex/values';
import { TRANSCRIPTION } from '../shared/policy/contentPolicy';
import { internal } from './_generated/api';
import { action, internalQuery } from './_generated/server';
import { requireSession } from './lib/owner';
import { paidCall } from './lib/paidCall';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/** The longest a connection may last: an answer ends at three minutes. */
const CONNECTION_SECONDS = 180;

/**
 * How much longer the provider may keep a connection open to let a turn end. It is billed. It cannot
 * be held for, because the limits for one session allow a hold of three minutes, so it is counted as
 * soon as the token exists.
 */
const OVERRUN_SECONDS = 60;

/**
 * How long a token can open a connection. The page uses it at once, and until then it could open
 * more than one, so this is short.
 */
const TOKEN_SECONDS = 30;

/** How long the provider may take to give a token. */
const REPLY_MS = 10_000;

/** A token opens everything the account can use, apart from what is turned off here. */
const NOTHING_ELSE = Object.fromEntries(
  ['speech_to_speech', 'sync', 'dictation', 'tts', 'llm_gateway'].map((product) => [
    product,
    { enabled: false },
  ]),
);

/**
 * Gives the page a token with which it can open one connection to the transcriber, for the answer
 * that is being given.
 *
 * It is a paid call, though the token itself is free: what is paid for is the connection. How long
 * that stays open is known to the page alone, and a page can be made to say anything. So the call is
 * settled here, before the page has the token, at the longest the token allows.
 *
 * @returns The token. It is neither kept nor logged.
 */
export const token = action({
  args: { secret: v.string() },
  returns: v.string(),
  handler: async (ctx, { secret }): Promise<string> => {
    const answer = await ctx.runQuery(internal.transcription.findOpenAnswer, { secret });
    const apiKey = process.env.ASSEMBLYAI_API_KEY?.trim();
    if (!apiKey) {
      throw new ConvexError('ASSEMBLYAI_API_KEY is not set, so nothing can be transcribed.');
    }
    const order = {
      service: 'assemblyai_transcription',
      answer,
      worst: { second: CONNECTION_SECONDS },
    } as const;
    return await paidCall(ctx, order, async (spent) => {
      // Without a token nothing can be connected to, so a request that fails has cost nothing.
      spent({ second: 0 });
      const made = await requestToken(apiKey);
      spent({ second: CONNECTION_SECONDS + OVERRUN_SECONDS });
      return made;
    });
  },
});

/** Finds the answer that is being given in the session a secret opens. */
export const findOpenAnswer = internalQuery({
  args: { secret: v.string() },
  returns: v.id('answers'),
  handler: async (ctx, { secret }) => {
    const { _id: session, state } = await requireSession(ctx, secret);
    const question =
      state.stage === 'live' && state.step === 'answering'
        ? await ctx.db
            .query('questions')
            .withIndex('by_session', (q) => q.eq('session', session).eq('order', state.question))
            .unique()
        : null;
    const answer =
      question &&
      (await ctx.db
        .query('answers')
        .withIndex('by_question', (q) => q.eq('question', question._id))
        .unique());
    if (!answer) {
      throw new ConvexError('That question is not being answered now.');
    }
    return answer._id;
  },
});

/**
 * Asks AssemblyAI for a token.
 *
 * @param apiKey - The key of the account.
 * @returns The token.
 * @throws Error when there is none. It says no more than the status, as a reply could repeat the key.
 */
async function requestToken(apiKey: string): Promise<string> {
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), REPLY_MS);
  try {
    const response = await fetch(`${TRANSCRIPTION.token}/v1/token`, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: 'streaming',
        expires_in_seconds: TOKEN_SECONDS,
        max_session_duration_seconds: CONNECTION_SECONDS,
        access: NOTHING_ELSE,
      }),
      signal: patience.signal,
    }).catch(() => null);
    const reply: unknown = response?.ok ? await response.json().catch(() => null) : null;
    const made =
      typeof reply === 'object' && reply !== null && 'token' in reply ? reply.token : null;
    if (typeof made !== 'string' || made === '') {
      throw new Error(`AssemblyAI gave no token (${response?.status ?? 'no reply'}).`);
    }
    return made;
  } finally {
    clearTimeout(timer);
  }
}
