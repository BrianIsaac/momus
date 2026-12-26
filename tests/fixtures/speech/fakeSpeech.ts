import replies from './replies.json';

/** The replies Hedra's reference describes, written by hand. */
export const REPLIES = replies;

/** What the made-up service does with the job of one text. */
export type Course =
  /** It is under way for so many looks, or for so long after it was asked for; then there is a file. */
  | { readonly ends: 'ready'; readonly looks?: number; readonly afterMs?: number }
  | { readonly ends: 'failed'; readonly cost?: number }
  | { readonly ends: 'never' };

/** One request the service was sent. */
export interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
  /** When it came, in milliseconds. */
  readonly at: number;
  /** Whether it was turned away because there had been too many. */
  readonly isOverLimit: boolean;
}

/**
 * How many requests the key may make. A refused one takes no place, and a download is not counted,
 * because it goes to another host without the key.
 */
export interface Limit {
  readonly requests: number;
  /** Whether the count begins again with each minute of the clock, or looks back over the last one. */
  readonly window: 'fixed' | 'sliding';
  /** The seconds that a refused request is told to wait, or null when it is told nothing. */
  readonly retryAfter: string | null;
}

/** The limit in an example of Hedra's reference. Whether a real key has it is not known. */
export const EXAMPLE_LIMIT = { requests: 60, retryAfter: '30' } as const;
const WINDOW_MS = 60_000;

/** What a request is for. */
export type Kind = 'submit' | 'status' | 'job' | 'file';

/**
 * Says what happens to a request in place of the usual: another reply, or the usual one so many
 * milliseconds late. Nothing changes when it gives undefined.
 *
 * @param kind - What the request is for.
 * @param afterMs - How long ago its job was asked for. For a file it is the latest job.
 */
export type Trouble = (kind: Kind, afterMs: number) => Response | number | undefined;

/** A stand-in for Hedra's speech and for the store its files are fetched from. */
export interface FakeSpeech {
  /** Takes the place of `fetch`. It fails a test that asks for anything else. */
  readonly fetch: (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly sent: Sent[];
  /** Makes another call with the same key, such as a nudge, and tells whether it was let through. */
  readonly callElsewhere: () => boolean;
  /** The texts that were given to be spoken, in order. */
  readonly spoken: () => string[];
  /** Puts something in place of the next replies to one kind of request, one for each. */
  readonly interrupt: (kind: Kind, ...replies: (() => Response | Promise<Response>)[]) => void;
  /** Has a rule look at every request that the limit lets through. */
  readonly trouble: (rule: Trouble) => void;
  /** Counts the requests with the key in the fullest minute, the refused ones too. */
  readonly countFullestMinute: () => number;
}

const API = 'https://api.hedra.com/v3';
/** Where the made-up files are. */
export const FILES = 'https://files.example.com/';

/**
 * Makes a stand-in for the speech service.
 *
 * @param courseOf - What becomes of the job of a text. Every job ends well if it is left out.
 * @param limit - How many requests the key may make. There is no limit if it is left out.
 */
export function fakeSpeech(
  courseOf: (text: string) => Course = () => ({ ends: 'ready' }),
  limit?: Limit,
): FakeSpeech {
  const sent: Sent[] = [];
  const jobs: { readonly course: Course; readonly askedAt: number; looks: number }[] = [];
  let counted: number[] = [];
  const waiting = new Map<string, (() => Response | Promise<Response>)[]>();
  let rule: Trouble = () => undefined;
  const reply = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status });

  /** Counts a request made with the key, and tells whether there is room for it. */
  const letThrough = (): boolean => {
    if (!limit) {
      return true;
    }
    const now = Date.now();
    const from = limit.window === 'fixed' ? now - (now % WINDOW_MS) : now - WINDOW_MS + 1;
    counted = counted.filter((at) => at >= from);
    if (counted.length >= limit.requests) {
      return false;
    }
    counted.push(now);
    return true;
  };

  const answer = (kind: Kind, url: string, body: unknown): Response => {
    if (kind === 'submit') {
      const text = (body as { input: { text: string } }).input.text;
      jobs.push({ course: courseOf(text), askedAt: Date.now(), looks: 0 });
      return reply({ ...replies.submitted, job_id: `job_${jobs.length}` }, 202);
    }
    if (kind === 'file') {
      return new Response('the sound', { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    const id = /job_(\d+)/.exec(url)?.[0] ?? '';
    const job = jobs[Number(id.slice('job_'.length)) - 1];
    if (!job) {
      return reply({ error: { code: 'NOT_FOUND', message: 'Job not found.' } }, 404);
    }
    const { course } = job;
    if (kind === 'status') {
      job.looks += 1;
      const isUnderWay =
        course.ends === 'never' ||
        (course.ends === 'ready' &&
          (course.afterMs === undefined
            ? job.looks <= (course.looks ?? 1)
            : Date.now() < job.askedAt + course.afterMs));
      const ended = course.ends === 'failed' ? 'FAILED' : 'COMPLETED';
      return reply({
        ...replies.status,
        job_id: id,
        status: isUnderWay ? 'IN_PROGRESS' : ended,
      });
    }
    return course.ends === 'failed'
      ? reply({
          ...replies.failed,
          job_id: id,
          ...(course.cost !== undefined && { cost: course.cost, currency: 'USD' }),
        })
      : reply({ ...replies.completed, job_id: id });
  };

  return {
    sent,
    callElsewhere: letThrough,
    spoken: () =>
      sent.flatMap(({ body }) => {
        const text = (body as { input?: { text?: string } } | null)?.input?.text;
        return text === undefined ? [] : [text];
      }),
    interrupt: (kind, ...given) => {
      waiting.set(kind, [...(waiting.get(kind) ?? []), ...given]);
    },
    trouble: (given) => {
      rule = given;
    },
    countFullestMinute: () => {
      const times = sent.filter(({ headers }) => headers.has('Authorization')).map(({ at }) => at);
      return Math.max(
        0,
        ...times.map((from) => times.filter((at) => at >= from && at < from + WINDOW_MS).length),
      );
    },
    fetch: async (address, init) => {
      const url = String(address);
      const kind = readKind(url);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const isOverLimit = kind !== 'file' && !letThrough();
      sent.push({
        method: init?.method ?? 'GET',
        url,
        headers: new Headers(init?.headers),
        body,
        at: Date.now(),
        isOverLimit,
      });
      if (isOverLimit) {
        return new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), {
          status: 429,
          ...(limit?.retryAfter && { headers: { 'Retry-After': limit.retryAfter } }),
        });
      }
      const instead = waiting.get(kind)?.shift();
      if (instead) {
        return await instead();
      }
      const job = jobs[Number(/job_(\d+)/.exec(url)?.[1] ?? jobs.length) - 1];
      const met = rule(kind, kind === 'submit' || !job ? 0 : Date.now() - job.askedAt);
      if (met instanceof Response) {
        return met;
      }
      const usual = answer(kind, url, body);
      await arrive(met ?? 0, init?.signal);
      return usual;
    },
  };
}

/**
 * Lets a reply be on its way, unless whoever asked stops waiting for it.
 *
 * @param ms - How long it takes, in milliseconds.
 * @param signal - Says when it is not waited for any more.
 * @throws Error when it is not.
 */
async function arrive(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms > 0) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('Aborted.'));
      });
    });
  }
}

/**
 * Tells what a request is for by its address.
 *
 * @param url - The address.
 */
function readKind(url: string): Kind {
  if (url === `${API}/models/elevenlabs-v3`) {
    return 'submit';
  }
  if (url.startsWith(`${API}/jobs/`)) {
    return url.endsWith('/status') ? 'status' : 'job';
  }
  if (url.startsWith(FILES)) {
    return 'file';
  }
  throw new Error(`Nothing should be asked of ${url}.`);
}
