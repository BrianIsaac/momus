import { completeChat, type Fetch, HedraError } from '../shared/hedra/chat.ts';
import { buildMessages, parseReply, replySchema } from '../shared/nudge/prompt.ts';
import { type Judge, JudgeFailure } from '../shared/nudge/types.ts';

/** The most calls one run may make. It is above the 450 that three passes can need. */
export const MOST_CALLS = 500;
/** Room for a little reasoning and three short quotes. */
const MAX_TOKENS = 600;

/** What a run has used so far. */
export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Replies that did not say what they used, so the token counts leave them out. */
  uncounted: number;
  /** True once a call was refused because the run had made all it may. */
  stopped: boolean;
}

/** A judge that calls a real model, and what it has used. */
export interface HedraJudge extends Judge {
  readonly usage: Readonly<Usage>;
}

/**
 * Makes a judge that asks a text model on Hedra.
 *
 * @param settings - The key, the model, how to send, and the most calls to make.
 * @returns The judge. It sends nothing once the calls are used up.
 */
export function hedraJudge(settings: {
  readonly fetch: Fetch;
  readonly apiKey: string;
  readonly model: string;
  readonly mostCalls?: number;
}): HedraJudge {
  const { fetch, apiKey, model, mostCalls = MOST_CALLS } = settings;
  const usage: Usage = {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    uncounted: 0,
    stopped: false,
  };
  return {
    usage,
    async judge(input, signal) {
      if (input.trial && !input.asks.length) {
        return { ownPart: null, specifics: null, result: null };
      }
      if (usage.calls >= mostCalls) {
        usage.stopped = true;
        throw new JudgeFailure('error', `The run has made all of its ${mostCalls} calls.`);
      }
      usage.calls++;
      try {
        const reply = await completeChat({
          fetch,
          apiKey,
          model,
          signal,
          messages: buildMessages(input),
          schema: { name: 'said_so_far', schema: replySchema(input.asks, input.trial) },
          maxTokens: MAX_TOKENS,
        });
        if (reply.usage) {
          usage.inputTokens += reply.usage.inputTokens;
          usage.outputTokens += reply.usage.outputTokens;
        } else {
          usage.uncounted++;
        }
        return parseReply(reply.text, input.asks, input.trial);
      } catch (error) {
        if (error instanceof HedraError) {
          throw new JudgeFailure(
            error.kind === 'unreadable' ? 'malformed' : 'error',
            error.message,
          );
        }
        throw error;
      }
    },
  };
}
