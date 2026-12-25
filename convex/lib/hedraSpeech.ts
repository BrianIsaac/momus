import { ConvexError } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { paidCall } from './paidCall';
import type { RedactedText } from './redacted';
import { ProviderFailure, postJson } from './report';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const API = 'https://api.hedra.com/v3';
/** The price in `shared/spend/prices.ts` has to be the one of this model. */
const MODEL = 'elevenlabs-v3';
/** How long a voice may take, from asking for it to having the file, and how often to look. */
export const VOICE_MS = 60_000;
export const LOOK_MS = 1000;
/** The largest file that is taken, in bytes. A question is about half a minute of sound at most. */
const MAX_BYTES = 10_000_000;
const SOUND = /^audio\/[\w.+-]+$/;

/** What every look at a job is made with. */
interface Access {
  readonly apiKey: string;
  /** Ends whatever is being waited for once the time is up. */
  readonly signal: AbortSignal;
}

/**
 * Has one question spoken by the hosted voice. The only way from the app to that service.
 *
 * It is one paid call from asking to having the file: the job, the looks at it and the download. So
 * whatever goes wrong on the way is settled and reported once, by `paidCall`.
 *
 * @param ctx - The action that is running.
 * @param session - The session the call is counted for.
 * @param text - What to say.
 * @returns The sound.
 * @throws {ProviderFailure} When there is no sound to use, at the latest when the time is up.
 * @throws ConvexError when a setting is missing, or there is no price, no room or no call left.
 */
export async function hedraSpeech(
  ctx: Pick<ActionCtx, 'runMutation'>,
  session: Id<'sessions'>,
  text: RedactedText,
): Promise<Blob> {
  const apiKey = readSetting('HEDRA_API_KEY');
  const voice = readSetting('HEDRA_VOICE_ID');
  // This model takes words in square brackets for directions, such as [shouts].
  const spoken = text.replace(/[[\]]/g, ' ').trim();
  const worst = { character: spoken.length };
  return await paidCall(ctx, { service: 'hedra_speech', session, worst }, async (spent) => {
    // A job goes on, and may be paid for, whether or not anybody waits for it.
    spent(worst);
    const free = (): void => spent({ character: 0 });
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), VOICE_MS);
    const access = { apiKey, signal: deadline.signal };
    try {
      const job = await submit(spoken, voice, apiKey).catch((error: unknown) => {
        // A refusal starts no job. After anything else there may be one.
        if (
          error instanceof ProviderFailure &&
          error.kind === 'refused' &&
          Number(error.status) < 500
        ) {
          free();
        }
        throw error;
      });
      return await download(await findFile(job, access, free), access.signal);
    } finally {
      clearTimeout(timer);
    }
  });
}

/**
 * Asks for a text to be spoken.
 *
 * @param text - What to say.
 * @param voice - The voice to say it with.
 * @param apiKey - The key of the account.
 * @returns The address of the job.
 */
async function submit(text: string, voice: string, apiKey: string): Promise<string> {
  const { status, body } = await postJson('Hedra', {
    url: `${API}/models/${MODEL}`,
    authorization: `Bearer ${apiKey}`,
    body: { input: { text, voice_id: voice } },
    waitMs: VOICE_MS,
  });
  const id = read(body, 'job_id');
  if (typeof id !== 'string' || id === '') {
    throw new ProviderFailure('Hedra', 'unreadable', status);
  }
  return `${API}/jobs/${encodeURIComponent(id)}`;
}

/**
 * Looks at a job every second until it has ended.
 *
 * @param job - The address of the job.
 * @param access - The key, and when to stop.
 * @param free - Called when a failed job says that it cost nothing.
 * @returns Where the sound is, and what kind of file it is said to be.
 */
async function findFile(
  job: string,
  access: Access,
  free: () => void,
): Promise<{ readonly url: string; readonly type: string }> {
  let state: unknown;
  do {
    await pause(LOOK_MS, access.signal);
    state = read(await getJson(`${job}/status`, access), 'status');
  } while (state === 'IN_QUEUE' || state === 'IN_PROGRESS');

  if (state === 'FAILED') {
    if (read(await getJson(job, access).catch(() => null), 'cost') === 0) {
      free();
    }
    throw new ProviderFailure('Hedra', 'refused', null);
  }
  if (state !== 'COMPLETED') {
    throw new ProviderFailure('Hedra', 'unreadable', null);
  }
  const output = read(read(await getJson(job, access), 'outputs'), '0');
  const ended = read(output, 'status');
  if (ended === 'FAILED' || ended === 'EXPIRED') {
    throw new ProviderFailure('Hedra', 'refused', null);
  }
  const url = read(output, 'url');
  if (typeof url !== 'string' || !URL.canParse(url) || new URL(url).protocol !== 'https:') {
    throw new ProviderFailure('Hedra', 'unreadable', null);
  }
  return { url, type: String(read(output, 'content_type')) };
}

/**
 * Fetches the sound. The key is not sent along: the link is signed, and leads to another host.
 *
 * @param file - Where it is, and what it is said to be.
 * @param signal - Says when the time is up.
 */
async function download(
  { url, type }: { readonly url: string; readonly type: string },
  signal: AbortSignal,
): Promise<Blob> {
  const { bytes, sentAs } = await request(url, { signal }, async (response) => ({
    bytes: await response.arrayBuffer(),
    sentAs: response.headers.get('Content-Type')?.split(';')[0]?.trim() ?? '',
  }));
  const kind = sentAs === '' || sentAs.endsWith('/octet-stream') ? type : sentAs;
  if (!SOUND.test(kind) || bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    throw new ProviderFailure('Hedra', 'unreadable', null);
  }
  return new Blob([bytes], { type: kind });
}

/**
 * Gets JSON from Hedra.
 *
 * @param url - The address.
 * @param access - The key, and when to stop.
 */
async function getJson(url: string, { apiKey, signal }: Access): Promise<unknown> {
  const init = { signal, headers: { Authorization: `Bearer ${apiKey}` } };
  const text = await request(url, init, (response) => response.text());
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderFailure('Hedra', 'unreadable', null);
  }
}

/**
 * Gets something, and tries again for as long as it fails in a way that may pass: no connection, too
 * many requests, or a fault of the server. One bad moment must not lose a job that is paid for.
 *
 * @param url - The address.
 * @param init - The headers, and when to stop.
 * @param take - Reads what is needed of a good reply.
 * @throws {ProviderFailure} When it is refused, or when the time is up. It then names the last thing
 *   that went wrong, or a timeout when nothing did.
 */
async function request<T>(
  url: string,
  init: { readonly signal: AbortSignal; readonly headers?: Readonly<Record<string, string>> },
  take: (response: Response) => Promise<T>,
): Promise<T> {
  let failure = new ProviderFailure('Hedra', 'timeout', null);
  while (!init.signal.aborted) {
    let waitMs = LOOK_MS;
    try {
      const response = await fetch(url, init);
      if (response.ok) {
        return await take(response);
      }
      const { status, headers } = response;
      failure = new ProviderFailure('Hedra', isSlow(status) ? 'timeout' : 'refused', status);
      waitMs = Math.max(waitMs, Number(headers.get('Retry-After')) * 1000 || 0);
    } catch {
      if (init.signal.aborted) {
        break;
      }
      failure = new ProviderFailure('Hedra', 'unreachable', null);
    }
    const { status } = failure;
    if (status !== null && status < 500 && status !== 429 && !isSlow(status)) {
      break;
    }
    await pause(waitMs, init.signal);
  }
  throw failure;
}

/**
 * Tells whether a status says that something took too long.
 *
 * @param status - The HTTP status.
 */
function isSlow(status: number): boolean {
  return status === 408 || status === 504;
}

/**
 * Waits, but not past the end of the time there is.
 *
 * @param ms - How long, in milliseconds.
 * @param signal - Says when the time is up.
 */
async function pause(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end);
  });
}

/**
 * Reads a property of something that may not be an object.
 *
 * @param value - Anything.
 * @param key - The property.
 */
function read(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * Reads a setting of the deployment.
 *
 * @param name - The name of the setting.
 * @throws ConvexError when it is empty, saying which one.
 */
function readSetting(name: 'HEDRA_API_KEY' | 'HEDRA_VOICE_ID'): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new ConvexError(`${name} is not set, so no voice can be made.`);
  }
  return value;
}
