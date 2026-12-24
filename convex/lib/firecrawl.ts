import { ConvexError } from 'convex/values';
import { MAX_POST_LENGTH, MIN_POST_LENGTH } from '../../shared/questions/prompt';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { paidCall } from './paidCall';
import { toRedacted } from './redacted';
import { ProviderFailure, postJson } from './report';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const SCRAPE = 'https://api.firecrawl.dev/v2/scrape';
/** How long Firecrawl may take, and how long we wait for it, in milliseconds. */
const READ_MS = 20_000;
const WAIT_MS = 25_000;
const MAX_LINK_LENGTH = 2000;
/** The longest page that is looked at, in characters. A job post is far shorter. */
const MAX_PAGE_LENGTH = 100_000;

const NOT_PUBLIC =
  'momus reads public pages only, from a link that starts with https://. Paste the text instead.';
const SOCIAL =
  'momus does not read this page, because it is on Instagram, TikTok, X or LinkedIn. Paste the text instead.';
const UNREADABLE = 'momus could not read that page. Paste the text instead.';

/** Two labels or more, the last of which starts with a letter. No number is a host of that form. */
const NAMED_HOST = /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*$/;
/** Endings that are kept for private networks, for one machine or for examples. */
const PRIVATE_ENDINGS = new Set(
  'localhost local localdomain internal intranet private lan home corp arpa test example invalid onion'.split(
    ' ',
  ),
);
/** Sites whose pages are about people. Firecrawl buys them from others, at more than one credit. */
const SOCIAL_SITES = ['instagram.com', 'tiktok.com', 'twitter.com', 'x.com'];

/**
 * Checks that a link leads to a public page. It looks at the address alone and asks nobody, so a
 * public name that points to a private address is not noticed.
 *
 * @param link - What the person gave, or where a page turned out to be.
 * @returns The address, without the part after `#`.
 * @throws ConvexError when it is refused. The sentence never repeats the link.
 */
export function readPublicLink(link: string): string {
  const text = link.trim();
  const url = text.length <= MAX_LINK_LENGTH && URL.canParse(text) ? new URL(text) : null;
  const host = url?.hostname ?? '';
  const isPublic =
    url?.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    NAMED_HOST.test(host) &&
    !PRIVATE_ENDINGS.has(host.slice(host.lastIndexOf('.') + 1));
  if (!url || !isPublic) {
    throw new ConvexError(NOT_PUBLIC);
  }
  if (isSocial(host, url.pathname)) {
    throw new ConvexError(SOCIAL);
  }
  url.hash = '';
  return url.href;
}

/**
 * Reads a job post from a link, through Firecrawl. An interview may do so once.
 *
 * @param ctx - The action that is running.
 * @param session - The session it is for.
 * @param link - What the person gave.
 * @returns The text of the page, with names and contact details removed. Nothing is kept.
 * @throws ConvexError with a sentence for the person. It never holds the link.
 */
export async function readJobPost(
  ctx: Pick<ActionCtx, 'runMutation'>,
  session: Id<'sessions'>,
  link: string,
): Promise<string> {
  const url = readPublicLink(link);
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) {
    throw new ConvexError(
      'FIRECRAWL_API_KEY is not set, so momus cannot read a link. Paste the text instead.',
    );
  }
  const page = await paidCall(
    ctx,
    { service: 'firecrawl_scrape', session, worst: { credit: 1 } },
    async (spent) => {
      spent({ credit: 1 });
      const { status, body } = await scrape(url, apiKey);
      const bought = read(read(read(body, 'data'), 'metadata'), 'provider');
      const credits = read(bought, 'creditsCost');
      if (typeof credits === 'number' && credits > 1) {
        spent({ credit: credits });
      }
      return readPage(body, status);
    },
  ).catch((error: unknown) => {
    throw error instanceof ProviderFailure ? new ConvexError(UNREADABLE) : error;
  });
  if (!page || page.markdown.length > MAX_PAGE_LENGTH) {
    throw new ConvexError(UNREADABLE);
  }
  readPublicLink(page.address);
  const text = cut(toRedacted(toPlainText(page.markdown)));
  if (text.length < MIN_POST_LENGTH) {
    throw new ConvexError(UNREADABLE);
  }
  return text;
}

/**
 * Asks Firecrawl for a page. A PDF is read up to its first page, because each page is a credit.
 *
 * @param url - The address, already checked.
 * @param apiKey - The key.
 * @returns The HTTP status and the JSON of the reply.
 * @throws {ProviderFailure} When there is no JSON to read.
 */
async function scrape(url: string, apiKey: string): ReturnType<typeof postJson> {
  return await postJson('Firecrawl', {
    url: SCRAPE,
    authorization: `Bearer ${apiKey}`,
    body: {
      url,
      formats: [{ type: 'markdown', includeLinks: false, includeImages: false }],
      onlyMainContent: true,
      parsers: [{ type: 'pdf', maxPages: 1 }],
      timeout: READ_MS,
      storeInCache: false,
    },
    waitMs: WAIT_MS,
  });
}

/**
 * Finds the page in a reply. That a page did not load is no failure of Firecrawl.
 *
 * @param body - The JSON of the reply.
 * @param status - The HTTP status it came with.
 * @returns The text and where the link led, or null when the page did not load.
 * @throws {ProviderFailure} When Firecrawl says that it failed, or the reply does not say what it was
 *   asked for.
 */
function readPage(
  body: unknown,
  status: number,
): { readonly markdown: string; readonly address: string } | null {
  if (read(body, 'success') === false) {
    throw new ProviderFailure('Firecrawl', 'refused', status);
  }
  const data = read(body, 'data');
  const metadata = read(data, 'metadata');
  const markdown = read(data, 'markdown');
  const address = read(metadata, 'url');
  const loaded = read(metadata, 'statusCode');
  if (read(body, 'success') !== true || typeof loaded !== 'number') {
    throw new ProviderFailure('Firecrawl', 'unreadable', status);
  }
  if ((loaded < 200 || loaded >= 300) && loaded !== 304) {
    return null;
  }
  if (typeof address !== 'string' || typeof markdown !== 'string') {
    throw new ProviderFailure('Firecrawl', 'unreadable', status);
  }
  return { markdown, address };
}

/**
 * Takes the marks of Markdown out of a text, so that a line can be quoted as a person reads it.
 *
 * @param markdown - The page.
 */
function toPlainText(markdown: string): string {
  return markdown
    .replace(/!\[[^[\]\n]{0,300}\]\([^()\n]{0,2000}\)/g, '')
    .replace(/\[([^[\]\n]{0,300})\]\([^()\n]{0,2000}\)/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\\([\\*_{}[\]()#+.!|>-])/g, '$1')
    .replace(/\n\s*\n/g, '\n\n')
    .trim();
}

/**
 * Shortens a text to what may be sent, at the end of a line or at least of a word. Names are removed
 * before, because one cut in half would not be found.
 *
 * @param text - The text, already redacted.
 */
function cut(text: string): string {
  if (text.length <= MAX_POST_LENGTH) {
    return text;
  }
  const start = text.slice(0, MAX_POST_LENGTH);
  const line = start.lastIndexOf('\n');
  return start.slice(0, line > 0 ? line : start.lastIndexOf(' ')).trimEnd();
}

/**
 * Tells whether an address is on Instagram, TikTok, X or LinkedIn. On LinkedIn the pages below
 * `/jobs/` are read. Other social media are not known here, so they are read too.
 *
 * @param host - The host.
 * @param path - The path below it.
 */
function isSocial(host: string, path: string): boolean {
  const isOn = (site: string): boolean => host === site || host.endsWith(`.${site}`);
  return SOCIAL_SITES.some(isOn) || (isOn('linkedin.com') && !path.startsWith('/jobs/'));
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
