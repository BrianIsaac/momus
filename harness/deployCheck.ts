import { existsSync, readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { type Duplex, PassThrough, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createBrotliDecompress, createGunzip } from 'node:zlib';
import { contentPolicy } from '../shared/policy/contentPolicy.ts';

/** How long the whole check may take before it gives up on what has not answered. */
export const PATIENCE_MS = 20_000;
/** The most it reads of the page or of the backend's answer. The page is about 1,000 characters. */
const MOST_BYTES = 1_000_000;
/** The most it reads of one file of code or styles. The largest that a build names is under 0.5 MB. */
const MOST_FILE_BYTES = 10_000_000;

const USAGE = `Give the address of the page and the address of the backend, and nothing else:
  node harness/deployCheck.ts https://YOUR-PAGE https://YOUR-BACKEND
Each is https:// and a host, with no name, path or question mark. This machine may be http://.`;

/** What an address is asked, and when to stop waiting for it. */
export interface Question {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
}

/** What an address answers. The body is uncompressed, and throws when it stops before its end. */
export interface Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly body: AsyncIterable<Uint8Array>;
}

/** Asks an address something. It never follows a reply that sends it elsewhere. */
export type Send = (address: string, question: Question) => Promise<Reply>;

/** What the check needs from outside. */
export interface Surroundings {
  readonly args: readonly string[];
  readonly send: Send;
  readonly print: (text: string) => void;
  /** How long to wait in all. `PATIENCE_MS` when left out. */
  readonly patienceMs?: number;
}

/** What one part of the check found: a sentence, and whether it is as it should be. */
interface Finding {
  readonly good: boolean;
  readonly text: string;
}

/** What is read of `vercel.json`. Each `source` in it is also a regular expression. */
interface HostSettings {
  readonly headers: readonly {
    readonly source: string;
    readonly headers: readonly { readonly key: string; readonly value: string }[];
  }[];
}

/** Asks an address for something, and gives up when the time of the whole check is over. */
type Ask = (address: string, question?: Omit<Question, 'signal'>) => Promise<Reply>;

/** Something is wrong with an answer. The message is a sentence for the person who runs the check. */
class Fault extends Error {}

/** How to undo each compression that is asked for. Each fails when the data stops before its end. */
const DECODERS: ReadonlyMap<string, () => Duplex> = new Map<string, () => Duplex>([
  ['identity', () => new PassThrough()],
  ['gzip', () => createGunzip()],
  ['br', () => createBrotliDecompress()],
]);

/**
 * Asks an address over HTTP, as a browser would: compressed answers are welcome.
 *
 * Node's `fetch` is not used because it takes compressed data that stops half way for the whole of it.
 *
 * @param address - The address, `http://` or `https://`.
 * @param question - What to ask.
 * @returns The answer, once its headers are there.
 */
export const send: Send = (address, { method = 'GET', headers = {}, body, signal }) =>
  new Promise((resolve, reject) => {
    const options = {
      method,
      headers: { Accept: '*/*', 'Accept-Encoding': 'gzip, br', 'User-Agent': 'node', ...headers },
      agent: false,
      signal,
    } as const;
    const { request } = address.startsWith('https:') ? https : http;
    request(address, options, (answer) => {
      const coding = answer.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
      const decoder = DECODERS.get(coding)?.();
      if (!decoder) {
        answer.destroy();
        reject(new Fault('is compressed in a way that was not asked for'));
        return;
      }
      resolve({
        status: answer.statusCode ?? 0,
        headers: new Headers(
          Object.entries(answer.headersDistinct).flatMap(([name, values = []]) =>
            values.map((value): [string, string] => [name, value]),
          ),
        ),
        // Whoever reads the body is told of a failure. One that nobody reads may fail unheard.
        body: pipeline(answer, decoder, () => undefined),
      });
    })
      .on('error', reject)
      .end(body);
  });

/**
 * Asks a page and its backend whether they are deployed, belong together and carry the policy.
 *
 * It reads no setting and sends no key: a page and a question that anybody may ask.
 *
 * @param surroundings - The two addresses, how to send and where to print.
 * @returns The exit code: 0 when everything holds, 1 for anything else.
 */
export async function main(surroundings: Surroundings): Promise<0 | 1> {
  const { args, send, print, patienceMs = PATIENCE_MS } = surroundings;
  const [page, backend] = args.map(readOrigin);
  if (args.length !== 2 || !page || !backend) {
    print(USAGE);
    return 1;
  }
  const late = AbortSignal.timeout(patienceMs);
  const finished = new AbortController();
  const signal = AbortSignal.any([late, finished.signal]);
  const ask: Ask = (address, question) => send(address, { ...question, signal });
  const explain = (error: unknown): string => explainFailure(error, late, patienceMs);

  const findings = (
    await Promise.all([checkPage(ask, page, backend, explain), checkBackend(ask, backend, explain)])
  ).flat();
  // Lets go of an address that is still sending.
  finished.abort();
  for (const { good, text } of findings) {
    print(`${good ? 'ok    ' : 'WRONG '} ${text}`);
  }
  const passed = findings.every(({ good }) => good);
  print(passed ? 'PASSED' : 'FAILED');
  return passed ? 0 : 1;
}

/**
 * Reads an address from the command line.
 *
 * @param text - What was given.
 * @returns The scheme, host and port, or null when it holds anything more or would be reached
 *   without encryption. What it holds is not repeated: it could be a password.
 */
function readOrigin(text: string): string | null {
  if (!URL.canParse(text)) {
    return null;
  }
  const url = new URL(text);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const isSafe = url.protocol === 'https:' || (url.protocol === 'http:' && isLocal);
  const isHost = /^[a-z0-9.-]+$/.test(url.hostname) && url.href === `${url.origin}/`;
  return isSafe && isHost ? url.origin : null;
}

/**
 * Checks that the page loads, was built for the backend, and is sent with its policy and headers.
 *
 * @param ask - How to ask.
 * @param page - The address of the page.
 * @param backend - The address of the backend it should have been built for.
 * @param explain - Says in words why something failed.
 * @returns What was found. Without a page of momus there is nothing more to look at.
 */
async function checkPage(
  ask: Ask,
  page: string,
  backend: string,
  explain: (error: unknown) => string,
): Promise<Finding[]> {
  const startedAt = performance.now();
  let html: string;
  let headers: Headers;
  try {
    const response = await ask(`${page}/`);
    refuseUnlessOk(response, page);
    if (!isType(response, 'text/html')) {
      throw new Fault('answers with something that is not a web page');
    }
    html = (await readText(response)).replace(/<!--[\s\S]*?-->/g, '');
    headers = response.headers;
    if (!/<title>[^<]*\bmomus\b/i.test(html) || !/<div id="root">/.test(html)) {
      throw new Fault('answers, but not the page of momus');
    }
  } catch (error) {
    return [{ good: false, text: `The page ${explain(error)}.` }];
  }
  const wrong = await checkFiles(ask, page, html, backend, explain);
  return [
    wrong ?? {
      good: true,
      text: `The page loads, and all the code and styles it names, after ${secondsSince(startedAt)}.`,
    },
    checkPolicy(html, backend),
    checkHeaders(headers),
  ];
}

/**
 * Reads the code and the styles that a page names, each to its end. What that code would load later,
 * such as the face engine, is not asked for.
 *
 * The build writes the address of the backend into the code, so code without it is not this page's.
 *
 * @param ask - How to ask.
 * @param page - The address of the page.
 * @param html - The text of the page.
 * @param backend - The address of the backend the code should have been built for.
 * @param explain - Says in words why something failed.
 * @returns What is wrong, or null when all of them came whole.
 */
async function checkFiles(
  ask: Ask,
  page: string,
  html: string,
  backend: string,
  explain: (error: unknown) => string,
): Promise<Finding | null> {
  const scripts = [...html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(([, src = '']) => src);
  const listLinks = (kind: string): string[] =>
    [...html.matchAll(/<link\b[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => tag.includes(`rel="${kind}"`))
      .map((tag) => /\shref="([^"]+)"/.exec(tag)?.[1] ?? '');
  if (scripts.length === 0) {
    return { good: false, text: 'The page loads no code.' };
  }
  const files = [
    ...[...scripts, ...listLinks('modulepreload')].map((path) => ({
      path,
      type: 'text/javascript',
    })),
    ...listLinks('stylesheet').map((path) => ({ path, type: 'text/css' })),
  ];
  let isBuiltForBackend = false;
  const faults = await Promise.all(
    files.map(async ({ path, type }) => {
      if (!/^\/[\w./-]+$/.test(path) || path.startsWith('//')) {
        return 'The page loads a file that is not its own.';
      }
      try {
        const response = await ask(`${page}${path}`);
        refuseUnlessOk(response, page);
        if (!isType(response, type)) {
          throw new Fault(`is not sent as ${type}`);
        }
        const wrong = listWrongHeaders(path, response.headers);
        if (wrong.length > 0) {
          throw new Fault(`is sent without what vercel.json says of ${wrong.join(', ')}`);
        }
        const text = await readText(response, MOST_FILE_BYTES);
        if (text === '') {
          throw new Fault('is empty');
        }
        isBuiltForBackend ||= type === 'text/javascript' && text.includes(backend);
        return null;
      } catch (error) {
        return `The page needs ${path}, which ${explain(error)}.`;
      }
    }),
  );
  const found = faults.filter((fault) => fault !== null);
  if (found.length === 0 && !isBuiltForBackend) {
    return {
      good: false,
      text: `The code of the page does not name the backend: ${scripts.join(', ')}.`,
    };
  }
  return found.length > 0 ? { good: false, text: found.join(' ') } : null;
}

/**
 * Compares the policy that a page carries with the one `shared/policy/` builds.
 *
 * Which Sentry address the page was built with is not known here. So one address of Sentry's is let
 * through, and named for the reader to compare.
 *
 * @param html - The text of the page, without its comments.
 * @param backend - The address of the backend it should have been built for.
 */
function checkPolicy(html: string, backend: string): Finding {
  const tag = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/i.exec(html);
  const firstLoaded = html.search(/<(?:script|link|style|body)\b/i);
  const served = /\scontent="([^"]*)"/.exec(tag?.[0] ?? '')?.[1]?.replaceAll('&#39;', "'");
  if (!tag || served === undefined || (firstLoaded >= 0 && firstLoaded < tag.index)) {
    return { good: false, text: 'The page does not carry the policy ahead of all it loads.' };
  }
  const parts = readParts(served);
  const sentry = parts
    .get('connect-src')
    ?.split(' ')
    .find((origin) => /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.sentry\.io$/.test(origin));
  const policy = contentPolicy({ convexUrl: backend, sentryDsn: sentry });
  if (served === policy) {
    return {
      good: true,
      text: sentry
        ? `The page carries the policy, and reports failures to ${new URL(sentry).host}.`
        : 'The page carries the policy. It was built with no address to report failures to.',
    };
  }
  if (!parts.get('connect-src')?.split(' ').includes(backend)) {
    return { good: false, text: 'The page was built for another backend, or for none.' };
  }
  const expected = readParts(policy);
  const names = [...expected.keys()].filter((name) => expected.get(name) !== parts.get(name));
  return {
    good: false,
    text: `The policy of the page differs from shared/policy/ in ${names.join(', ') || 'its order or in a part of its own'}.`,
  };
}

/**
 * Splits a policy into its parts.
 *
 * @param policy - The text of the policy.
 * @returns What each part allows, by its name. Of two with one name a browser reads the first.
 */
function readParts(policy: string): Map<string, string> {
  const parts = new Map<string, string>();
  for (const part of policy.split(';')) {
    const [name = '', ...allowed] = part.trim().split(/\s+/);
    if (!parts.has(name)) {
      parts.set(name, allowed.join(' '));
    }
  }
  return parts;
}

/**
 * Compares the headers that came with the page with those of `vercel.json`.
 *
 * @param headers - The headers of the page.
 */
function checkHeaders(headers: Headers): Finding {
  const wrong = listWrongHeaders('/', headers);
  return wrong.length === 0
    ? { good: true, text: 'The host sends the headers of vercel.json.' }
    : {
        good: false,
        text: `The host does not send what vercel.json says of ${wrong.join(', ')}.`,
      };
}

/**
 * Lists the headers that `vercel.json` sets on a path and that did not come as it says.
 *
 * @param path - The path that was asked for.
 * @param headers - The headers that came.
 */
function listWrongHeaders(path: string, headers: Headers): string[] {
  const file = fileURLToPath(new URL('../vercel.json', import.meta.url));
  const settings: HostSettings = JSON.parse(readFileSync(file, 'utf8'));
  return settings.headers
    .filter(({ source }) => new RegExp(`^${source}$`).test(path))
    .flatMap((rule) => rule.headers)
    .filter(({ key, value }) => headers.get(key) !== value)
    .map(({ key }) => key);
}

/**
 * Asks the backend whether it is ready, by the question `convex/health.ts` answers.
 *
 * @param ask - How to ask.
 * @param backend - The address of the backend.
 * @param explain - Says in words why something failed.
 */
async function checkBackend(
  ask: Ask,
  backend: string,
  explain: (error: unknown) => string,
): Promise<Finding[]> {
  const startedAt = performance.now();
  try {
    const response = await ask(`${backend}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'health:check', args: {}, format: 'json' }),
    });
    refuseUnlessOk(response, backend);
    if (!isReady(await readText(response))) {
      throw new Fault('answers, but not that momus is ready');
    }
    return [{ good: true, text: `The backend is ready, after ${secondsSince(startedAt)}.` }];
  } catch (error) {
    return [{ good: false, text: `The backend is not ready: it ${explain(error)}.` }];
  }
}

/**
 * Tells whether the backend said that momus is ready.
 *
 * @param text - What it answered.
 */
function isReady(text: string): boolean {
  try {
    const reply = JSON.parse(text);
    return (
      reply?.status === 'success' && reply.value?.service === 'momus' && reply.value.ready === true
    );
  } catch {
    return false;
  }
}

/**
 * Refuses an answer that is not a plain success.
 *
 * @param response - The answer.
 * @param address - The address that gave it.
 * @throws Fault when it is an error, or sends the visitor somewhere else.
 */
function refuseUnlessOk(response: Reply, address: string): void {
  const { status } = response;
  if (status === 200) {
    return;
  }
  const target = response.headers.get('Location') ?? '';
  if (status >= 300 && status < 400 && URL.canParse(target, address)) {
    throw new Fault(`sends a visitor on to ${new URL(target, address).host}`);
  }
  throw new Fault(`answers with HTTP ${status}`);
}

/**
 * Tells whether an answer is of a kind.
 *
 * @param response - The answer.
 * @param type - The kind, such as `text/html`.
 */
function isType(response: Reply, type: string): boolean {
  const sent = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  return sent === type || (type === 'text/javascript' && sent === 'application/javascript');
}

/**
 * Reads the text of an answer to its end.
 *
 * @param response - The answer.
 * @param most - How many bytes to read at most.
 * @throws Fault when it goes on for longer than that, or is cut off.
 */
async function readText(response: Reply, most = MOST_BYTES): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    for await (const part of response.body) {
      size += part.byteLength;
      if (size > most) {
        throw new Fault('sends an answer that is far too long');
      }
      text += decoder.decode(part, { stream: true });
    }
  } catch (error) {
    throw error instanceof Fault ? error : new Fault('is cut off before its end');
  }
  return text + decoder.decode();
}

/**
 * Says in words why something failed. It never repeats what an address sent.
 *
 * @param error - What was thrown.
 * @param signal - Runs out with the time of the whole check.
 * @param patienceMs - How long that is.
 */
function explainFailure(error: unknown, signal: AbortSignal, patienceMs: number): string {
  // Asked first, because what is called off for being late is cut off as well.
  if (signal.aborted) {
    return `did not answer in full within ${patienceMs / 1000} s`;
  }
  if (error instanceof Fault) {
    return error.message;
  }
  const code = error instanceof Error && 'code' in error ? error.code : '';
  return typeof code === 'string' ? `cannot be reached (${code})` : 'cannot be reached';
}

/**
 * Says how long ago something started.
 *
 * @param startedAt - When, by the clock of `performance.now()`.
 */
function secondsSince(startedAt: number): string {
  return `${((performance.now() - startedAt) / 1000).toFixed(1)} s`;
}

/**
 * Tells whether Node was started with this file, rather than importing it. `harness/run.ts` says why
 * `import.meta.main` is not asked.
 *
 * @param script - The path Node was started with, if any.
 * @returns True when it leads to this file, through links too.
 */
function isStarted(script: string | undefined): boolean {
  return (
    script !== undefined &&
    existsSync(script) &&
    realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
  );
}

if (isStarted(process.argv[1])) {
  process.exitCode = await main({ args: process.argv.slice(2), send, print: console.log });
  // Node ends only when a host name it is looking up has been answered, and nothing calls that off,
  // not even `process.exit`. A check that passed has no such question open.
  if (process.exitCode !== 0) {
    setTimeout(() => process.kill(process.pid, 'SIGKILL'), 500).unref();
  }
}
