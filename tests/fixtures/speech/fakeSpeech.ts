import replies from './replies.json';

/** The replies Hedra's reference describes, written by hand. */
export const REPLIES = replies;

/** What the made-up service does with the job of one text. */
export type Course =
  /** It is under way for so many looks, and then there is a file. */
  | { readonly ends: 'ready'; readonly looks?: number }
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
}

/** A stand-in for Hedra's speech and for the store its files are fetched from. */
export interface FakeSpeech {
  /** Takes the place of `fetch`. It fails a test that asks for anything else. */
  readonly fetch: (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly sent: Sent[];
  /** The texts that were given to be spoken, in order. */
  readonly spoken: () => string[];
  /** Puts something in place of the next replies to one kind of request, one for each. */
  readonly interrupt: (
    kind: 'submit' | 'status' | 'job' | 'file',
    ...replies: (() => Response | Promise<Response>)[]
  ) => void;
}

const API = 'https://api.hedra.com/v3';
/** Where the made-up files are. */
export const FILES = 'https://files.example.com/';

/**
 * Makes a stand-in for the speech service.
 *
 * @param courseOf - What becomes of the job of a text. Every job ends well if it is left out.
 */
export function fakeSpeech(
  courseOf: (text: string) => Course = () => ({ ends: 'ready' }),
): FakeSpeech {
  const sent: Sent[] = [];
  const jobs: { readonly course: Course; looks: number }[] = [];
  const waiting = new Map<string, (() => Response | Promise<Response>)[]>();
  const reply = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status });

  const answer = (kind: string, url: string, body: unknown): Response => {
    if (kind === 'submit') {
      const text = (body as { input: { text: string } }).input.text;
      jobs.push({ course: courseOf(text), looks: 0 });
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
        course.ends === 'never' || (course.ends === 'ready' && job.looks <= (course.looks ?? 1));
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
    spoken: () =>
      sent.flatMap(({ body }) => {
        const text = (body as { input?: { text?: string } } | null)?.input?.text;
        return text === undefined ? [] : [text];
      }),
    interrupt: (kind, ...given) => {
      waiting.set(kind, [...(waiting.get(kind) ?? []), ...given]);
    },
    fetch: async (address, init) => {
      const url = String(address);
      const kind = readKind(url);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      sent.push({
        method: init?.method ?? 'GET',
        url,
        headers: new Headers(init?.headers),
        body,
        at: Date.now(),
      });
      const instead = waiting.get(kind)?.shift();
      return instead ? await instead() : answer(kind, url, body);
    },
  };
}

/**
 * Tells what a request is for by its address.
 *
 * @param url - The address.
 */
function readKind(url: string): 'submit' | 'status' | 'job' | 'file' {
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
