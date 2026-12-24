import { ConvexError } from 'convex/values';
import { type ChatRequest, completeChat, HedraError } from '../../shared/hedra/chat';
import { mostTokens } from '../../shared/spend/estimate';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import type { Order } from '../spend';
import { type Call, heldCall, paidCall } from './paidCall';
import type { RedactedText } from './redacted';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/** What the text model is asked for, and whom the call is counted for. */
export type TextJob =
  | { readonly service: 'hedra_questions'; readonly session: Id<'sessions'> }
  | { readonly service: 'hedra_feedback'; readonly answer: Id<'answers'> }
  /** One of the calls that `internal.spend.reserve` has made room for. */
  | { readonly service: 'hedra_judge'; readonly answer: Id<'answers'> };

/** One request to the text model. */
export interface TextRequest {
  readonly job: TextJob;
  /** Our own words. Nothing a person typed or said, or that came from a page, may be in them. */
  readonly instructions: string;
  /** Everything else, each a message of its own. */
  readonly given: readonly RedactedText[];
  readonly schema: ChatRequest['schema'];
  readonly maxTokens: number;
  /** How long to wait for the reply, in milliseconds. */
  readonly waitMs: number;
}

/** How a call to the text model can fail. */
export type TextFailureKind = 'refused' | 'unreachable' | 'unreadable' | 'timeout';

const REASONS: Readonly<Record<TextFailureKind, string>> = {
  refused: 'Hedra refused the request',
  unreachable: 'Hedra could not be reached',
  unreadable: 'The reply from Hedra held no text',
  timeout: 'Hedra did not reply in time',
};

/**
 * A call that gave no text. Its message is one of our own sentences: what Hedra says in a refusal
 * can repeat what it was sent, so that is left behind here.
 */
export class TextFailure extends Error {
  readonly kind: TextFailureKind;
  /** The HTTP status, or null when there was none. */
  readonly status: number | null;

  /**
   * @param kind - What went wrong.
   * @param status - The HTTP status, if there was one.
   */
  constructor(kind: TextFailureKind, status: number | null) {
    super(`${REASONS[kind]}${status === null ? '.' : ` (${status}).`}`);
    this.name = 'TextFailure';
    this.kind = kind;
    this.status = status;
  }
}

/**
 * Says what a request can cost at most, in the form `paidCall` and `internal.spend.reserve` take.
 *
 * To reserve several calls, give the longest request that will be made: a held call is not measured
 * again.
 *
 * @param request - The request, or the longest of several.
 * @throws ConvexError when no model is set.
 */
export function textOrder(
  request: Pick<TextRequest, 'job' | 'instructions' | 'given' | 'schema' | 'maxTokens'>,
): Order {
  const { job, instructions, given, schema, maxTokens } = request;
  return {
    ...job,
    model: readSetting('HEDRA_TEXT_MODEL'),
    worst: {
      inputToken: mostTokens([instructions, ...given, JSON.stringify(schema)]),
      outputToken: maxTokens,
    },
  };
}

/**
 * Asks the hosted text model for a reply in a fixed shape. The only way from the app to that model.
 *
 * The text it is given has to be redacted: a plain `string` does not compile. The call is held
 * against the cap before it is made. A judge call is taken from the hold made for it, and any other
 * makes a hold of its own.
 *
 * @param ctx - The action that is running.
 * @param request - What to ask, and for whom.
 * @returns The text of the reply, which has not been checked against the shape.
 * @throws {TextFailure} When there is no reply to use.
 * @throws ConvexError when a setting is missing, or there is no room or no call left.
 */
export async function hedraText(
  ctx: Pick<ActionCtx, 'runMutation'>,
  request: TextRequest,
): Promise<string> {
  const apiKey = readSetting('HEDRA_API_KEY');
  const model = readSetting('HEDRA_TEXT_MODEL');
  const call: Call<string> = async (spent) => {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), request.waitMs);
    try {
      const { text, usage } = await completeChat({
        fetch: (url, init) => fetch(url, init),
        apiKey,
        model,
        signal: deadline.signal,
        messages: [
          { role: 'system', content: request.instructions },
          ...request.given.map((content) => ({ role: 'user' as const, content })),
        ],
        schema: request.schema,
        maxTokens: request.maxTokens,
      });
      if (usage) {
        spent({ inputToken: usage.inputTokens, outputToken: usage.outputTokens });
      }
      return text;
    } catch (error) {
      if (deadline.signal.aborted) {
        throw new TextFailure('timeout', null);
      }
      throw error instanceof HedraError
        ? new TextFailure(error.kind, error.status)
        : new TextFailure('unreachable', null);
    } finally {
      clearTimeout(timer);
    }
  };
  const { job } = request;
  return job.service === 'hedra_judge'
    ? await heldCall(ctx, { service: job.service, answer: job.answer }, call)
    : await paidCall(ctx, textOrder(request), call);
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
    throw new ConvexError(`${name} is not set, so momus cannot ask the text model.`);
  }
  return value;
}
