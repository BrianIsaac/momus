const API = 'https://api.hedra.com/v3';
/** The most of a refusal that is repeated in an error. */
const LONGEST_REASON = 200;
/** The statuses that say that something took too long: 408 the request, 504 the gateway. */
const TIMEOUT_STATUSES: readonly number[] = [408, 504];

/**
 * The least reasoning that every text model of Hedra's takes. `none` turns it off, but the models that
 * always reason, `glm-5.3-flash` among them, refuse a request that holds it with a 400.
 */
const LEAST_REASONING = 'minimal';

/** The part of `fetch` this client uses, so that a test can pass its own. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** One message of a chat. */
export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

/** What every call needs. */
export interface Access {
  readonly fetch: Fetch;
  readonly apiKey: string;
  readonly signal?: AbortSignal;
}

/** One request for a reply in a fixed shape. */
export interface ChatRequest extends Access {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  /** The JSON schema the reply must follow, and a short name for it. */
  readonly schema: { readonly name: string; readonly schema: Readonly<Record<string, unknown>> };
  /**
   * The most the model may write, its reasoning included, so leave room for both. Always set: without
   * it the wallet holds the price of 4,096 output tokens.
   */
  readonly maxTokens: number;
}

/** What the model wrote, and what it cost in tokens when the reply says so. */
export interface ChatReply {
  readonly text: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null;
}

/** How a call to Hedra can fail. */
export type HedraErrorKind = 'refused' | 'unreachable' | 'unreadable' | 'timeout';

/** A call to Hedra that gave no reply to use. Its message never holds the key. */
export class HedraError extends Error {
  readonly kind: HedraErrorKind;
  /** The HTTP status, or null when there was no reply at all. */
  readonly status: number | null;

  /**
   * @param kind - Whether Hedra said no, was not there, could not be understood, or took too long.
   * @param message - What happened, in a sentence.
   * @param status - The HTTP status, if there was one.
   */
  constructor(kind: HedraErrorKind, message: string, status: number | null) {
    super(message);
    this.name = 'HedraError';
    this.kind = kind;
    this.status = status;
  }
}

/**
 * Reads a property of something that may not be an object.
 *
 * @param value - Anything.
 * @param key - The property.
 * @returns Its value, or undefined.
 */
function get(value: unknown, key: string | number): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string | number, unknown>)[key]
    : undefined;
}

/**
 * Reads JSON without throwing.
 *
 * @param text - What may be JSON.
 * @returns The value, or undefined when it is not JSON.
 */
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Makes a reason given by somebody else fit to repeat.
 *
 * @param reason - What was given.
 * @param apiKey - The key, which some reasons repeat.
 * @returns The reason without the key, cut short.
 */
function tidy(reason: string, apiKey: string): string {
  return reason.replaceAll(apiKey, '[key]').slice(0, LONGEST_REASON);
}

/**
 * Sends a request and reads the JSON of the reply.
 *
 * @param access - The key, and how to send.
 * @param path - The address below the root of the API.
 * @param init - The method and, for a post, the body.
 * @returns The status and the body, which is undefined when it is not JSON.
 * @throws {HedraError} When Hedra refuses or cannot be reached.
 */
async function send(
  access: Access,
  path: string,
  init: { method: 'GET' | 'POST'; body?: string },
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  let text: string;
  try {
    response = await access.fetch(`${API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${access.apiKey}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(access.signal ? { signal: access.signal } : {}),
    });
    text = await response.text();
  } catch (error) {
    if (access.signal?.aborted) {
      throw error;
    }
    const reason = error instanceof Error ? error.message : 'no reason given';
    throw new HedraError(
      'unreachable',
      `Hedra cannot be reached: ${tidy(reason, access.apiKey)}`,
      null,
    );
  }
  const body = parse(text);
  if (!response.ok) {
    const given = get(get(body, 'error'), 'message') ?? get(body, 'message') ?? get(body, 'detail');
    const reason = tidy(typeof given === 'string' ? given : text, access.apiKey);
    throw new HedraError(
      TIMEOUT_STATUSES.includes(response.status) ? 'timeout' : 'refused',
      `Hedra refused the request (${response.status})${reason === '' ? '.' : `: ${reason}`}`,
      response.status,
    );
  }
  return { status: response.status, body };
}

/**
 * Asks a hosted text model for a reply in a fixed shape, with as little reasoning as it can do.
 *
 * @param request - The model, the messages, the shape and the key.
 * @returns The text of the reply and the tokens used.
 * @throws {HedraError} When there is no reply to use.
 */
export async function completeChat(request: ChatRequest): Promise<ChatReply> {
  const { status, body } = await send(request, '/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      max_tokens: request.maxTokens,
      reasoning_effort: LEAST_REASONING,
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schema.name, strict: true, schema: request.schema.schema },
      },
    }),
  });
  const text = get(get(get(get(body, 'choices'), 0), 'message'), 'content');
  if (typeof text !== 'string') {
    throw new HedraError('unreadable', 'The reply from Hedra holds no text.', status);
  }
  const inputTokens = get(get(body, 'usage'), 'prompt_tokens');
  const outputTokens = get(get(body, 'usage'), 'completion_tokens');
  return {
    text,
    usage:
      typeof inputTokens === 'number' && typeof outputTokens === 'number'
        ? { inputTokens, outputTokens }
        : null,
  };
}

/**
 * Asks which models the account can call. The shape of this reply has not been seen, so the usual
 * ones are all understood.
 *
 * @param access - The key, and how to send.
 * @returns The names of the models.
 * @throws {HedraError} When there is no reply, or no names can be found in it.
 */
export async function listModels(access: Access): Promise<string[]> {
  const { status, body } = await send(access, '/models', { method: 'GET' });
  const list = [body, get(body, 'data'), get(body, 'models')].find(Array.isArray);
  const names = (list ?? [])
    .map((model: unknown) =>
      typeof model === 'string'
        ? model
        : (get(model, 'id') ?? get(model, 'slug') ?? get(model, 'name')),
    )
    .filter((name: unknown) => typeof name === 'string');
  if (!list || (list.length > 0 && names.length === 0)) {
    throw new HedraError('unreadable', 'The list of models from Hedra cannot be read.', status);
  }
  return names;
}
