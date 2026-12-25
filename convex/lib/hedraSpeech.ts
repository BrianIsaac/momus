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
/** How long a voice may take, from asking for it to having the file. */
export const VOICE_MS = 60_000;
/**
 * When a job is looked at, counted from asking for it. What failed for now is made again at one of
 * these moments too, in place of a look. An example in Hedra's reference allows a key 60 requests a
 * minute. The six jobs of an interview make 42 at most, whatever fails: each is asked for, has these
 * five turns, and is read once straight after the look that finds it ended. The other 18 are as many
 * as the cap lets the text model have for writing the questions (2), the nudges of one answer (15)
 * and its feedback (1).
 */
const LOOKS_AT_MS = [2000, 6000, 14_000, 30_000, 55_000] as const;
/** When the last of them is. It leaves time to read the job and fetch the file. */
const LAST_LOOK_MS = Math.max(...LOOKS_AT_MS);
/** The largest file that is taken, in bytes. A question is about half a minute of sound at most. */
const MAX_BYTES = 10_000_000;
const SOUND = /^audio\/[\w.+-]+$/;

/** What every request about a job is made with. */
interface Access {
  readonly apiKey: string;
  /** The moments for a request that are still to come. A turn takes one, whatever it is used for. */
  readonly turns: number[];
  /** When the time is up. */
  readonly endsAt: number;
  /** Ends whatever is being waited for once the time is up. */
  readonly signal: AbortSignal;
  /** Ends a look or a read that has no reply when the last turn comes, so that this one is taken. */
  readonly lastTurn: AbortSignal;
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
    const lastTurn = new AbortController();
    const timers = [
      setTimeout(() => deadline.abort(), VOICE_MS),
      setTimeout(() => lastTurn.abort(), LAST_LOOK_MS),
    ];
    const askedAt = Date.now();
    const turns = LOOKS_AT_MS.map((lookAt) => askedAt + lookAt);
    const access = {
      apiKey,
      turns,
      endsAt: askedAt + VOICE_MS,
      signal: deadline.signal,
      lastTurn: lastTurn.signal,
    };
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
      return await download(await findFile(job, access, free), access);
    } finally {
      timers.forEach(clearTimeout);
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
 * Looks at a job, a turn for each look, until it has ended.
 *
 * @param job - The address of the job.
 * @param access - The key, the turns that are left, and when to stop.
 * @returns The state it ended in, or anything else that is not a state of a job under way.
 * @throws {ProviderFailure} When it had not ended at the last look, once the time is up.
 */
async function waitForEnd(job: string, access: Access): Promise<unknown> {
  while (await takeTurn(access)) {
    const state = read(await getJson(`${job}/status`, access), 'status');
    if (state !== 'IN_QUEUE' && state !== 'IN_PROGRESS') {
      return state;
    }
  }
  throw new ProviderFailure('Hedra', 'timeout', null);
}

/**
 * Waits for the next turn. A moment that went by while something else was waited for is left out,
 * but never the last one: that is taken late.
 *
 * @param access - The turns that are left, when the time is up, and when to stop.
 * @param waitMs - How long the service said to wait. When that is longer than there is time, only the
 *   last turn is left, and it is taken when it comes.
 * @returns Whether there was a turn. If there was none, the time is up.
 */
async function takeTurn({ turns, endsAt, signal }: Access, waitMs = 0): Promise<boolean> {
  const now = Date.now();
  const last = turns.at(-1);
  if (last === undefined) {
    await pause(endsAt - now, signal);
    return false;
  }
  const next = Math.max(turns.find((turn) => turn >= now) ?? last, now + waitMs);
  const at = next < endsAt ? next : last;
  turns.splice(0, turns.filter((turn) => turn <= at).length);
  await pause(at - now, signal);
  return !signal.aborted;
}

/**
 * Waits for a job to end, and finds its sound.
 *
 * @param job - The address of the job.
 * @param access - The key, the turns that are left, and when to stop.
 * @param free - Called when a failed job says that it cost nothing.
 * @returns Where the sound is, and what kind of file it is said to be.
 */
async function findFile(
  job: string,
  access: Access,
  free: () => void,
): Promise<{ readonly url: string; readonly type: string }> {
  const state = await waitForEnd(job, access);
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
 * Fetches the sound. The key is not sent along: the link is signed, and leads to another host. A file
 * that is still coming when the last turn comes is waited for, because it may be nearly there.
 *
 * @param file - Where it is, and what it is said to be.
 * @param access - The turns that are left, and when to stop.
 */
async function download(
  { url, type }: { readonly url: string; readonly type: string },
  access: Access,
): Promise<Blob> {
  const { bytes, sentAs } = await request(
    url,
    {},
    { ...access, lastTurn: access.signal },
    async (response) => ({
      bytes: await response.arrayBuffer(),
      sentAs: response.headers.get('Content-Type')?.split(';')[0]?.trim() ?? '',
    }),
  );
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
 * @param access - The key, the turns that are left, and when to stop.
 */
async function getJson(url: string, access: Access): Promise<unknown> {
  const headers = { Authorization: `Bearer ${access.apiKey}` };
  const text = await request(url, headers, access, (response) => response.text());
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderFailure('Hedra', 'unreadable', null);
  }
}

/**
 * Gets something, and tries again when it fails in a way that may pass: no connection, too many
 * requests, or a fault of the server. One bad moment must not lose a job that is paid for. Each new
 * try takes a turn, so that a job whose requests keep failing makes no more than the most that one
 * whose requests succeed makes.
 *
 * @param url - The address.
 * @param headers - What to send along.
 * @param access - The turns that are left, and when to stop.
 * @param take - Reads what is needed of a good reply.
 * @throws {ProviderFailure} When it is refused, or when the time is up. It then names the last thing
 *   that went wrong, or a timeout when nothing did.
 */
async function request<T>(
  url: string,
  headers: Readonly<Record<string, string>>,
  access: Access,
  take: (response: Response) => Promise<T>,
): Promise<T> {
  const { signal, turns } = access;
  let failure = new ProviderFailure('Hedra', 'timeout', null);
  for (;;) {
    let waitMs = 0;
    const stop = turns.length > 0 ? access.lastTurn : signal;
    try {
      const response = await fetch(url, { headers, signal: stop });
      if (response.ok) {
        return await take(response);
      }
      const { status } = response;
      failure = new ProviderFailure('Hedra', isSlow(status) ? 'timeout' : 'refused', status);
      waitMs = Number(response.headers.get('Retry-After')) * 1000 || 0;
    } catch {
      if (!signal.aborted) {
        failure = new ProviderFailure('Hedra', stop.aborted ? 'timeout' : 'unreachable', null);
      }
    }
    const { status } = failure;
    const isFinal = status !== null && status < 500 && status !== 429 && !isSlow(status);
    if (isFinal || !(await takeTurn(access, waitMs))) {
      throw failure;
    }
  }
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
  if (ms <= 0 || signal.aborted) {
    return;
  }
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
