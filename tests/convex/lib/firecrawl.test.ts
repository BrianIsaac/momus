import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readJobPost, readPublicLink } from '../../../convex/lib/firecrawl';
import schema from '../../../convex/schema';
import { MAX_POST_LENGTH } from '../../../shared/questions/prompt';
import { modules } from '../modules';

const LINK = 'https://jobs.example.com/planner?id=7';
const PAGE = `# Planner

**Plan** the shifts of [two warehouses](https://example.com/w), every week, with C\\+\\+.

- Keep the cold store full but never blocked
- Write to jobs@example.com or ask Priya`;

/**
 * Writes the body of a reply, in the shape Firecrawl's reference page gives.
 *
 * @param metadata - What to change in what is said about the page.
 * @param markdown - The page.
 * @param success - Whether Firecrawl says that it worked.
 */
function reply(
  metadata: Record<string, unknown> = {},
  markdown: unknown = PAGE,
  success = true,
): Response {
  return new Response(
    JSON.stringify({
      success,
      data: { markdown, metadata: { sourceURL: LINK, url: LINK, statusCode: 200, ...metadata } },
    }),
  );
}

const send = vi.fn<typeof fetch>();

/** Opens a backend that holds one session, and reads a link in it. */
async function openBackend() {
  const backend = convexTest(schema, modules);
  const session = await backend.run((ctx) =>
    ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + 60_000,
    }),
  );
  return {
    backend,
    readPage: (link = LINK) => backend.action((ctx) => readJobPost(ctx, session, link)),
    /** The credits the day counts, at 2,000 millionths of a dollar each. */
    credits: async () => {
      const day = await backend.run((ctx) => ctx.db.query('spendDays').first());
      return (day?.committedMicros ?? 0) / 2000;
    },
  };
}

beforeEach(() => {
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '10');
  vi.stubEnv('FIRECRAWL_API_KEY', 'YOUR_KEY_HERE');
  send.mockReset().mockImplementation(async () => reply());
  vi.stubGlobal('fetch', send);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a call to Firecrawl', () => {
  /** What unit 6 plants. None of it may be found in a report. */
  const WORDS = 'Bronagh Example of 14 Acacia Avenue cut the bill';
  const PRIVATE_LINK = 'https://jobs.example.org/Bronagh?token=tok_9f31';
  const PRIVATE = /Bronagh|Acacia|bill|jobs\.example|tok_9f31|YOUR_KEY_HERE/;
  const reports: string[] = [];
  /** What the day had counted when each report left. */
  const counted: number[] = [];

  /**
   * Opens a backend in which Firecrawl does one thing, and Sentry takes what it is sent.
   *
   * @param firecrawl - What Firecrawl does.
   */
  async function openWith(firecrawl: (init?: RequestInit) => Promise<Response>) {
    const opened = await openBackend();
    send.mockImplementation(async (url, init) => {
      if (String(url).startsWith('https://api.firecrawl.dev/')) {
        return await firecrawl(init);
      }
      reports.push(String(init?.body));
      counted.push(await opened.credits());
      return new Response('{}');
    });
    return opened;
  }

  beforeEach(() => {
    reports.length = 0;
    counted.length = 0;
    vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  });

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it.each<[string, string, string | undefined, () => Promise<Response>]>([
    ['is refused', 'call_refused', '402', async () => json({ error: WORDS }, 402)],
    [
      'is answered by Firecrawl with its own timeout',
      'call_timed_out',
      '408',
      async () => json({ success: false, code: 'SCRAPE_TIMEOUT', error: WORDS }, 408),
    ],
    [
      'takes too long for the gateway of Firecrawl',
      'call_timed_out',
      '504',
      async () => new Response(`<html>${WORDS}</html>`, { status: 504 }),
    ],
    ['is refused in words', 'call_refused', undefined, async () => reply({}, WORDS, false)],
    [
      'finds nobody',
      'call_unreachable',
      undefined,
      async () => Promise.reject(new TypeError(`${WORDS} ${PRIVATE_LINK}`)),
    ],
    [
      'breaks off',
      'call_unreachable',
      undefined,
      async () =>
        new Response(
          new ReadableStream({ start: (stream) => stream.error(new TypeError(PRIVATE_LINK)) }),
        ),
    ],
    [
      'is answered with something else',
      'call_unreadable',
      undefined,
      async () => new Response(`<html>${WORDS}</html>`),
    ],
    ['is answered with nothing of use', 'call_unreadable', undefined, async () => json([WORDS])],
    [
      'is answered without a page status',
      'call_unreadable',
      undefined,
      async () => reply({ statusCode: WORDS }),
    ],
    [
      'is answered without the text',
      'call_unreadable',
      undefined,
      async () => reply({}, { text: WORDS }),
    ],
    [
      'is answered without the address',
      'call_unreadable',
      undefined,
      async () => reply({ url: undefined }, WORDS),
    ],
  ])('that %s is reported once as %s, at its one credit', async (_, code, status, firecrawl) => {
    const { readPage, credits } = await openWith(firecrawl);

    await expect(readPage(PRIVATE_LINK)).rejects.toMatchObject({
      data: 'momus could not read that page. Paste the text instead.',
    });

    expect(reports).toHaveLength(1);
    const report = JSON.parse(reports[0]?.split('\n')[2] ?? '');
    expect(report.tags).toEqual({ code, ...(status && { status }) });
    expect(report.transaction).toBe('firecrawl_scrape');
    expect(reports[0]).not.toMatch(PRIVATE);
    expect(counted).toEqual([1]);
    expect(await credits()).toBe(1);
  });

  it('that takes too long is reported once as call_timed_out, at its one credit', async () => {
    const { readPage, credits } = await openWith(
      (init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error(PRIVATE_LINK)));
        }),
    );
    vi.useFakeTimers();
    const reading = expect(readPage(PRIVATE_LINK)).rejects.toMatchObject({
      data: 'momus could not read that page. Paste the text instead.',
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(25_000);
    await reading;

    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('"tags":{"code":"call_timed_out"}');
    expect(reports[0]).not.toMatch(PRIVATE);
    expect(await credits()).toBe(1);
  });

  it('counts what a page cost that was dearer, also when the reply cannot be used', async () => {
    const { readPage } = await openWith(async () =>
      reply({ provider: { creditsCost: 5 }, url: undefined }),
    );

    await expect(readPage()).rejects.toThrow('momus could not read that page.');

    expect(counted).toEqual([5]);
  });

  it.each([
    ['is not there', () => reply({ statusCode: 404 })],
    ['is not there and has no text', () => reply({ statusCode: 404, url: undefined }, null)],
    ['holds next to nothing', () => reply({}, 'Sign in')],
    ['is far too long', () => reply({}, 'word '.repeat(20_001))],
    ['led on to a private address', () => reply({ url: 'https://10.0.0.5/' })],
    ['is good', () => reply()],
  ])('that worked is not reported when the page %s', async (_, make) => {
    const { readPage } = await openWith(async () => make());

    await readPage().catch(() => {});

    expect(send).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([]);
  });
});

describe('readPublicLink', () => {
  it.each([
    ['https://jobs.example.com/a?b=c', 'https://jobs.example.com/a?b=c'],
    [' https://EXAMPLE.com/a#apply ', 'https://example.com/a'],
    ['https://example.com:443/a', 'https://example.com/a'],
    ['https://bücher.example.com/', 'https://xn--bcher-kva.example.com/'],
    ['https://www.linkedin.com/jobs/view/1', 'https://www.linkedin.com/jobs/view/1'],
    ['https://netflix.com/jobs', 'https://netflix.com/jobs'],
  ])('takes %s', (link, address) => {
    expect(readPublicLink(link)).toBe(address);
  });

  it.each([
    ['nothing', ''],
    ['no address', 'the planner job'],
    ['no scheme', 'jobs.example.com/a'],
    ['plain http', 'http://jobs.example.com/a'],
    ['another scheme', 'file:///etc/hosts'],
    ['a script', 'javascript:alert(1)'],
    ['a name and a password', 'https://me:secret@example.com/'],
    ['a name', 'https://me@example.com/'],
    ['another port', 'https://example.com:8443/'],
    ['this machine', 'https://localhost/'],
    ['this machine with a dot', 'https://localhost./'],
    ['this machine under a name', 'https://app.localhost/'],
    ['this machine by number', 'https://127.0.0.1/'],
    ['this machine by a short number', 'https://127.1/'],
    ['this machine by one number', 'https://2130706433/'],
    ['this machine in base 16', 'https://0x7f.0.0.1/'],
    ['this machine in base 8', 'https://0177.0.0.1/'],
    ['this machine in full-width digits', 'https://１２７.0.0.1/'],
    ['this machine in IPv6', 'https://[::1]/'],
    ['any machine', 'https://0.0.0.0/'],
    ['the private range 10', 'https://10.0.0.5/'],
    ['the private range 172.16', 'https://172.16.0.5/'],
    ['the private range 192.168', 'https://192.168.1.1/'],
    ['the range of one link', 'https://169.254.169.254/latest/meta-data/'],
    ['the shared range', 'https://100.64.0.1/'],
    ['a private range in IPv6', 'https://[fd00::1]/'],
    ['IPv4 in IPv6', 'https://[::ffff:10.0.0.1]/'],
    ['a public address without a name', 'https://93.184.216.34/'],
    ['a public address in IPv6', 'https://[2606:4700::1111]/'],
    ['a name without a dot', 'https://intranet/'],
    ['a private ending', 'https://jobs.internal/'],
    ['a private ending with a dot', 'https://jobs.internal./'],
    ['a printer', 'https://printer.local/'],
    ['a router', 'https://router.lan/'],
    ['a home', 'https://nas.home.arpa/'],
    ['an onion', 'https://abc.onion/'],
    ['a very long link', `https://example.com/${'a'.repeat(2000)}`],
  ])('refuses %s, and does not repeat it', (_, link) => {
    expect(() => readPublicLink(link)).toThrow(
      new ConvexError(
        'momus reads public pages only, from a link that starts with https://. Paste the text instead.',
      ),
    );
  });

  it.each([
    'https://www.linkedin.com/in/somebody',
    'https://uk.linkedin.com/company/fernhollow',
    'https://linkedin.com/posts/1',
    'https://x.com/somebody',
    'https://mobile.twitter.com/somebody',
    'https://instagram.com/somebody',
    'https://www.tiktok.com/@somebody/video/1',
    'https://www.linkedin.com/jobs?currentJobId=1',
    'https://www.linkedin.com/authwall',
  ])('refuses %s, which is about people and dearer than one credit', (link) => {
    expect(() => readPublicLink(link)).toThrow(
      'momus does not read this page, because it is on Instagram, TikTok, X or LinkedIn. ' +
        'Paste the text instead.',
    );
  });

  it.each([
    'https://www.facebook.com/somebody',
    'https://www.threads.net/@somebody',
    'https://www.reddit.com/user/somebody',
    'https://www.youtube.com/@somebody',
  ])('takes %s, a site the refusal does not name', (link) => {
    expect(readPublicLink(link)).toBe(link);
  });
});

describe('readJobPost', () => {
  it('gives the page as plain text, without names and contact details', async () => {
    const { readPage } = await openBackend();

    await expect(readPage()).resolves.toBe(`Planner

Plan the shifts of two warehouses, every week, with C++.

- Keep the cold store full but never blocked
- Write to [contact] or ask [name]`);
  });

  it('asks Firecrawl for one page at one credit, and to keep no copy', async () => {
    const { readPage, credits } = await openBackend();

    await readPage(`${LINK}#apply`);

    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('https://api.firecrawl.dev/v2/scrape');
    expect(JSON.parse(String(init?.body))).toEqual({
      url: LINK,
      formats: [{ type: 'markdown', includeLinks: false, includeImages: false }],
      onlyMainContent: true,
      parsers: [{ type: 'pdf', maxPages: 1 }],
      timeout: 20_000,
      storeInCache: false,
    });
    expect(await credits()).toBe(1);
  });

  it('counts what a page cost that was dearer', async () => {
    const { readPage, credits } = await openBackend();
    send.mockImplementation(async () => reply({ provider: { id: 'somebody', creditsCost: 5 } }));

    await readPage();

    expect(await credits()).toBe(5);
  });

  it('reads one link for an interview and no second', async () => {
    const { readPage } = await openBackend();
    await readPage();

    await expect(readPage()).rejects.toThrow('This interview has used all it may');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a link that is refused', LINK.replace('https', 'http'), {}, 'Paste the text instead.'],
    [
      'no key',
      LINK,
      { FIRECRAWL_API_KEY: '' },
      'FIRECRAWL_API_KEY is not set, so momus cannot read a link. Paste the text instead.',
    ],
    [
      'no cap',
      LINK,
      { DAILY_SPEND_CAP_CENTS: '' },
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    ],
    ['no room', LINK, { DAILY_SPEND_CAP_CENTS: '0.1' }, 'momus has reached what it may spend'],
  ])('makes no call with %s', async (_, link, settings, sentence) => {
    for (const [name, value] of Object.entries(settings)) {
      vi.stubEnv(name, value);
    }
    const { readPage, credits } = await openBackend();

    await expect(readPage(link)).rejects.toThrow(sentence);

    expect(send).not.toHaveBeenCalled();
    expect(await credits()).toBe(0);
  });

  it.each([
    ['is not there', () => reply({ statusCode: 404 })],
    ['asks to sign in', () => reply({ statusCode: 403 })],
    ['has no status', () => reply({ statusCode: undefined })],
    ['holds next to nothing', () => reply({}, 'Sign in')],
    ['holds no text', () => reply({}, null)],
    ['is far too long', () => reply({}, 'word '.repeat(20_001))],
    ['does not say where it led', () => reply({ url: undefined })],
    ['is refused by Firecrawl', () => new Response(`{"error":"${LINK}"}`, { status: 402 })],
    ['has failed', () => reply({}, PAGE, false)],
    ['is answered with something else', () => new Response(`<html>${LINK}</html>`)],
  ])('says to paste the text when the page %s, and does not repeat the link', async (_, make) => {
    const { readPage } = await openBackend();
    send.mockImplementation(async () => make());

    const failure = await readPage().catch((error) => error);

    expect(failure).toBeInstanceOf(ConvexError);
    expect(failure.data).toBe('momus could not read that page. Paste the text instead.');
    expect(`${failure.stack}${failure.cause}`).not.toContain('jobs.example.com');
  });

  it('says the same when Firecrawl cannot be reached or never replies', async () => {
    const sentence = 'momus could not read that page. Paste the text instead.';
    send.mockRejectedValue(new Error(`No way to ${LINK}`));
    await expect((await openBackend()).readPage()).rejects.toMatchObject({ data: sentence });

    const { readPage } = await openBackend();
    vi.useFakeTimers();
    send.mockImplementation(
      (_, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const reading = expect(readPage()).rejects.toMatchObject({ data: sentence });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(25_000);
    await reading;
  });

  it.each([
    'http://jobs.example.com/',
    'https://127.0.0.1/',
    'https://192.168.0.1/admin',
    'https://localhost/',
    'https://jobs.internal/',
  ])('gives nothing of a page that led on to %s', async (url) => {
    const { readPage } = await openBackend();
    send.mockImplementation(async () => reply({ url }));

    await expect(readPage()).rejects.toThrow('momus reads public pages only');
  });

  it('cuts a long page at the end of a line, after the names are gone', async () => {
    const { readPage } = await openBackend();
    const line = 'You will plan with my manager Sarah Chen every single week of the year.';
    send.mockImplementation(async () => reply({}, `${line}\n`.repeat(400)));

    const text = await readPage();

    expect(text.length).toBeLessThanOrEqual(MAX_POST_LENGTH);
    expect(text.length).toBeGreaterThan(MAX_POST_LENGTH - line.length);
    expect(new Set(text.split('\n'))).toEqual(new Set([line.replace('Sarah Chen', '[name]')]));
  });

  it('cuts a long line at the end of a word', async () => {
    const { readPage } = await openBackend();
    send.mockImplementation(async () => reply({}, 'planning '.repeat(3000)));

    expect((await readPage()).endsWith(' planning')).toBe(true);
  });
});
