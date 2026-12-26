import { execFile, execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { getFunctionName } from 'convex/server';
import { convexTest } from 'convex-test';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { main, PATIENCE_MS, type Send, send } from '../../harness/deployCheck.ts';
import { contentPolicy } from '../../shared/policy/contentPolicy.ts';
import { PRICES } from '../../shared/spend/prices';
import { modules } from '../convex/modules';

/** What `vercel.json` holds, as far as these tests read it. */
interface HostSettings {
  readonly buildCommand: string;
  readonly outputDirectory: string;
  readonly framework: string;
  readonly headers: readonly {
    readonly source: string;
    readonly headers: readonly { readonly key: string; readonly value: string }[];
  }[];
  readonly rewrites: readonly { readonly source: string; readonly destination: string }[];
}

/** One file as a stand-in server sends it. */
interface Served {
  readonly status?: number;
  readonly type: string;
  readonly body: string | Uint8Array;
}

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

const HOST: HostSettings = JSON.parse(readFileSync('vercel.json', 'utf8'));
const GUIDE = readFileSync('docs/deploy.md', 'utf8');
const SENTRY = 'https://o1.ingest.us.sentry.io';
/** For a case that starts Node afresh, which a busy machine can make slow. */
const FRESH_NODE_MS = 60_000;
/** What the check may not print or send, wherever it finds it. */
const SECRET = 'planted-secret';
const TYPES: Readonly<Record<string, string>> = {
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
};

const servers: Server[] = [];
const requests: { method: string; url: string; headers: string; body: string }[] = [];
let backend: string;
let answerBackend: Answer;
let ready: string;
let built: ReadonlyMap<string, Served>;

/**
 * Starts a stand-in server on this machine and writes down all it is asked.
 *
 * @param answer - How it answers.
 * @returns Its address.
 */
async function serve(answer: Answer): Promise<string> {
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) {
      body += part;
    }
    const { method = '', url = '', headers } = request;
    requests.push({ method, url, headers: JSON.stringify(headers), body });
    answer(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/**
 * Builds the page of this repository.
 *
 * @param sentryDsn - Where it is to report failures, if anywhere.
 * @returns Every file of the build, by its path.
 */
async function buildPage(sentryDsn = ''): Promise<Map<string, Served>> {
  vi.stubEnv('VITE_CONVEX_URL', backend);
  vi.stubEnv('VITE_SENTRY_DSN', sentryDsn);
  const result = await build({
    configFile: 'vite.config.ts',
    mode: 'production',
    logLevel: 'silent',
    build: { write: false },
  });
  vi.unstubAllEnvs();
  return new Map(
    (result as Rolldown.RolldownOutput).output.map((file) => [
      `/${file.fileName}`,
      {
        type: TYPES[file.fileName.split('.').pop() ?? ''] ?? 'application/octet-stream',
        body: file.type === 'chunk' ? file.code : file.source,
      },
    ]),
  );
}

/**
 * Serves a page as the host would: with the headers of `vercel.json` and its one-page fallback.
 *
 * @param change - What is to differ from the page that was built.
 * @returns The address of the page.
 */
async function servePage(
  change: {
    readonly files?: ReadonlyMap<string, Served>;
    readonly html?: (html: string) => string;
    readonly headers?: Readonly<Record<string, string | null>>;
    readonly delayMs?: number;
    readonly answers?: Readonly<Record<string, Answer>>;
  } = {},
): Promise<string> {
  const { files = built, html = (text) => text, headers = {}, delayMs = 0, answers = {} } = change;
  return serve(async (request, response) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const path = request.url === '/' ? '/index.html' : (request.url ?? '');
    const isFallback = HOST.rewrites.some(({ source }) => new RegExp(`^${source}$`).test(path));
    const file = files.get(path) ?? (isFallback ? files.get('/index.html') : undefined);
    for (const [name, value] of Object.entries({ ...headersOf(path), ...headers })) {
      if (value !== null) {
        response.setHeader(name, value);
      }
    }
    if (answers[path]) {
      answers[path](request, response);
      return;
    }
    if (!file) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const isPage = file === files.get('/index.html');
    response
      .writeHead(file.status ?? 200, { 'Content-Type': file.type })
      .end(isPage ? html(String(file.body)) : file.body);
  });
}

/**
 * Lists the headers that `vercel.json` sets on a path, in its order.
 *
 * @param path - The path, `/` for the page.
 * @returns The name and the value of each.
 */
function listHeaders(path: string): [string, string][] {
  return HOST.headers
    .filter(({ source }) => new RegExp(`^${source}$`).test(path))
    .flatMap(({ headers }) => headers.map(({ key, value }): [string, string] => [key, value]));
}

/** Gives the headers of a path by their names. */
function headersOf(path: string): Record<string, string> {
  return Object.fromEntries(listHeaders(path));
}

/**
 * Compresses what a file holds, as a host would. Brotli's own default is its slowest level, which
 * takes most of a second for the code of the page, and that second would count as the host's.
 */
function compress(coding: 'gzip' | 'br', body: string | Uint8Array): Buffer {
  const params = { [constants.BROTLI_PARAM_QUALITY]: 5 };
  return coding === 'gzip' ? gzipSync(body) : brotliCompressSync(body, { params });
}

/**
 * Finds a file that the built page names.
 *
 * @param type - The end of its name, `js` or `css`.
 * @returns Its path.
 */
function findNamed(type: string): string {
  const page = String(built.get('/index.html')?.body);
  return [...built.keys()].find((path) => path.endsWith(`.${type}`) && page.includes(path)) ?? '';
}

/**
 * Runs the check.
 *
 * @param args - The arguments of the command.
 * @param patienceMs - How long it waits before it gives up.
 * @returns The exit code and what was printed.
 */
async function check(
  args: readonly string[],
  patienceMs = 5000,
): Promise<{ code: 0 | 1; output: string }> {
  const printed: string[] = [];
  const code = await main({ args, send, patienceMs, print: (text) => printed.push(text) });
  return { code, output: printed.join('\n') };
}

/**
 * Reads a policy as a browser does.
 *
 * @param policy - The text of the policy.
 * @returns What each part allows, by the name of the part.
 */
function readPolicy(policy: string): Map<string, string> {
  return new Map(
    policy.split('; ').map((part) => {
      const [name = '', ...allowed] = part.split(' ');
      return [name, allowed.join(' ')];
    }),
  );
}

beforeAll(async () => {
  backend = await serve((request, response) => answerBackend(request, response));
  built = await buildPage();
  ready = JSON.stringify({
    status: 'success',
    value: await convexTest(schema, modules).query(api.health.check),
    logLines: [],
  });
}, 60_000);

beforeEach(() => {
  requests.length = 0;
  answerBackend = (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(ready);
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const server of servers.splice(1)) {
    server.closeAllConnections();
    server.close();
  }
});

afterAll(() => {
  servers[0]?.closeAllConnections();
  servers[0]?.close();
});

describe('deployCheck', () => {
  it('passes the page of this repository, built for the backend that answers', async () => {
    const { code, output } = await check([await servePage(), backend]);

    expect(output).toContain('PASSED');
    expect(output).toContain('no address to report failures to');
    expect(output.match(/^ok {5}/gm)).toHaveLength(4);
    expect(code).toBe(0);
  });

  it('asks for the files that the first file names as code or styles, and for no others', async () => {
    await check([await servePage(), backend]);

    const asked = requests.filter(({ method }) => method === 'GET').map(({ url }) => url);
    expect(asked.sort()).toEqual(['/', findNamed('css'), findNamed('js')].sort());
  });

  it('asks the backend the question that convex/health.ts answers', async () => {
    await check([await servePage(), backend]);

    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      expect.objectContaining({
        url: '/api/query',
        body: JSON.stringify({
          path: getFunctionName(api.health.check),
          args: {},
          format: 'json',
        }),
      }),
    ]);
  });

  it('passes a page that reports its failures to Sentry, and names where', async () => {
    const files = await buildPage(`${SENTRY.replace('//', `//${SECRET}@`)}/42`);
    const { code, output } = await check([await servePage({ files }), backend]);

    expect(output).toContain('o1.ingest.us.sentry.io');
    expect(output).not.toContain(SECRET);
    expect(code).toBe(0);
  });

  it.each([404, 500, 401])('fails a page that answers with HTTP %i', async (status) => {
    const page = await serve((_request, response) => {
      response.writeHead(status, { 'Content-Type': 'text/html' }).end('<title>momus</title>');
    });
    const { code, output } = await check([page, backend]);

    expect(output).toContain(`HTTP ${status}`);
    expect(output).toContain('FAILED');
    expect(code).toBe(1);
  });

  it('fails a page that sends a visitor elsewhere, without following or printing the way', async () => {
    const page = await serve((_request, response) => {
      response.writeHead(302, { Location: `https://login.example.com/in?token=${SECRET}` }).end();
    });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('login.example.com');
    expect(output).not.toContain(SECRET);
    expect(code).toBe(1);
  });

  it("fails another site's page", async () => {
    const { code, output } = await check([
      await servePage({
        html: () => '<!doctype html><title>Some shop</title><div id="root"></div>',
      }),
      backend,
    ]);

    expect(output).toContain('not the page of momus');
    expect(code).toBe(1);
  });

  it('fails something that is not a page', async () => {
    const page = await serve((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"momus":true}');
    });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('not a web page');
    expect(code).toBe(1);
  });

  it('knows the page by what index.html holds', async () => {
    const html = readFileSync('index.html', 'utf8');
    const { output } = await check([await servePage({ html: () => html }), backend]);

    expect(output).not.toContain('not the page of momus');
  });

  it.each([
    ['is missing', undefined],
    ['is the page again', { type: 'text/html', body: '<title>momus</title>' }],
    ['fails', { status: 500, type: 'text/javascript', body: '' }],
  ])('fails a page whose code %s', async (_name, file) => {
    const files = new Map(built);
    const code = [...built.keys()].find((path) =>
      String(built.get('/index.html')?.body).includes(`src="${path}"`),
    );
    files.delete(code ?? '');
    if (file) {
      files.set(code ?? '', file);
    }
    const result = await check([await servePage({ files }), backend]);

    expect(result.output).toContain(code);
    expect(result.code).toBe(1);
  });

  describe.each(['js', 'css'])('a page whose %s file', { timeout: 10_000 }, (type) => {
    const sent = { 'Content-Type': TYPES[type] };

    it.each<[string, string, Answer]>([
      [
        'sends its headers and never ends',
        'did not answer in full within 1.5 s',
        (_request, response) => {
          response.writeHead(200, sent).write('/* and so on');
        },
      ],
      [
        'is cut off in the middle of a stated length',
        'is cut off before its end',
        (_request, response) => {
          response.writeHead(200, { ...sent, 'Content-Length': 999 });
          response.write('ab', () => response.destroy());
        },
      ],
      [
        'is cut off in the middle of no stated length',
        'is cut off before its end',
        (_request, response) => {
          response.writeHead(200, sent);
          response.write('ab', () => response.destroy());
        },
      ],
      [
        'goes on for longer than any build',
        'far too long',
        (_request, response) => {
          response.writeHead(200, sent);
          const pour = (): void => {
            while (!response.destroyed && response.write('x'.repeat(65_536))) {}
          };
          response.on('drain', pour);
          pour();
        },
      ],
      ['is empty', 'is empty', (_request, response) => response.writeHead(200, sent).end()],
      ...(['gzip', 'br'] as const).map((coding): [string, string, Answer] => [
        `stops half way through its ${coding}, in an answer that says it is whole,`,
        'is cut off before its end',
        (_request, response) => {
          const whole = compress(coding, `/*${backend}*/${built.get(findNamed(type))?.body}`);
          const half = whole.subarray(0, whole.length / 2);
          response.writeHead(200, {
            ...sent,
            'Content-Encoding': coding,
            'Content-Length': half.length,
          });
          response.end(half);
        },
      ]),
    ])('%s is failed, and the file is named', async (_name, reason, answer) => {
      const path = findNamed(type);
      const page = await servePage({ answers: { [path]: answer } });
      const { code, output } = await check([page, backend], 1500);

      expect(path).not.toBe('');
      expect(output).toMatch(new RegExp(`^WRONG .*${path}, which .*${reason}`, 'm'));
      expect(output).not.toMatch(/^ok .*The page loads/m);
      expect(code).toBe(1);
    });
  });

  it.each(['gzip', 'br'] as const)('passes a page that is sent whole with %s', async (coding) => {
    const answerWith =
      (path: string): Answer =>
      (_request, response) => {
        const { type = '', body = '' } = built.get(path) ?? {};
        response.writeHead(200, { 'Content-Type': type, 'Content-Encoding': coding });
        response.end(compress(coding, body));
      };
    const paths = ['/index.html', findNamed('js'), findNamed('css')];
    const answers = Object.fromEntries(paths.map((path) => [path, answerWith(path)]));
    const { code, output } = await check([await servePage({ answers }), backend]);

    expect(output).toContain('PASSED');
    expect(code).toBe(0);
  });

  it('fails a page that is compressed in a way that was not asked for', async () => {
    const page = await servePage({ headers: { 'Content-Encoding': 'zstd' } });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('compressed in a way that was not asked for');
    expect(code).toBe(1);
  });

  it('passes a page whose code is ten times as long as it is today', async () => {
    const path = findNamed('js');
    const code = String(built.get(path)?.body);
    const body = `${code}/*${'x'.repeat(code.length * 9)}*/`;
    const files = new Map(built).set(path, { type: TYPES.js ?? '', body });
    const result = await check([await servePage({ files }), backend], 20_000);

    expect(result.output).toContain('PASSED');
    expect(result.code).toBe(0);
  }, 30_000);

  it("fails a page whose code is another site's", async () => {
    const path = findNamed('js');
    const files = new Map(built).set(path, { type: TYPES.js ?? '', body: 'alert("shop")' });
    const { code, output } = await check([await servePage({ files }), backend]);

    expect(output).toContain(`does not name the backend: ${path}`);
    expect(code).toBe(1);
  });

  it('fails a page whose code is there and needs a file named beside it that is not', async () => {
    const page = await servePage({
      html: (html) =>
        html.replace('</head>', '<link rel="modulepreload" href="/assets/part.js"></head>'),
    });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('/assets/part.js, which answers with HTTP 404');
    expect(code).toBe(1);
  });

  it('fails a page that loads no code', async () => {
    const page = await servePage({ html: (html) => html.replace(/<script.*<\/script>/, '') });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('loads no code');
    expect(code).toBe(1);
  });

  it.each([
    ['is missing', (html: string) => html.replace(/<meta http-equiv[^>]*>/, '')],
    [
      'is only in a comment',
      (html: string) => html.replace(/<meta http-equiv[^>]*>/, (tag) => `<!-- ${tag} -->`),
    ],
    [
      'comes after the code',
      (html: string) => {
        const tag = /<meta http-equiv[^>]*>/.exec(html)?.[0] ?? '';
        return html.replace(tag, '').replace('</head>', `${tag}</head>`);
      },
    ],
  ])('fails a page whose policy %s', async (_name, html) => {
    const { code, output } = await check([await servePage({ html }), backend]);

    expect(output).toContain('does not carry the policy');
    expect(code).toBe(1);
  });

  it.each([
    ['script-src', "script-src 'self'", "script-src 'self' 'unsafe-inline'"],
    ['default-src', "default-src 'none'; ", ''],
    ['connect-src', '; form-action', ' https://elsewhere.example.com; form-action'],
    ['connect-src', '; form-action', ' https://o1.sentry.io.example.com; form-action'],
    ['connect-src', "connect-src 'self'", 'connect-src * https://o1.ingest.sentry.io'],
    ['img-src', "img-src 'self'", 'img-src *'],
  ])('fails a page whose policy differs in %s', async (part, from, to) => {
    const html = (text: string) =>
      text.replaceAll('&#39;', "'").replace(from, () => {
        return to;
      });
    const { code, output } = await check([await servePage({ html }), backend]);

    expect(output).toContain(part);
    expect(output).toContain('differs');
    expect(code).toBe(1);
  });

  it('fails a page that was built for another backend', async () => {
    const other = await serve((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(ready);
    });
    const { code, output } = await check([await servePage(), other]);

    expect(output).toContain('built for another backend');
    expect(code).toBe(1);
  });

  it.each(Object.keys(headersOf('/')))('fails a host that leaves out %s', async (name) => {
    const { code, output } = await check([await servePage({ headers: { [name]: null } }), backend]);

    expect(output).toContain(name);
    expect(code).toBe(1);
  });

  it('fails a host that sends the code without its own policy', async () => {
    const page = headersOf('/')['Content-Security-Policy'] ?? '';
    const { code, output } = await check([
      await servePage({ headers: { 'Content-Security-Policy': page } }),
      backend,
    ]);

    expect(output).toMatch(/\/assets\/\S+\.js, which is sent without .*Content-Security-Policy/);
    expect(output).toContain('ok     The host sends the headers of vercel.json.');
    expect(code).toBe(1);
  });

  it.each([
    ['says it is not', { status: 'success', value: { service: 'momus', ready: false } }],
    ['is another service', { status: 'success', value: { service: 'shop', ready: true } }],
    ['fails at the question', { status: 'error', errorMessage: SECRET }],
    ['answers with nothing', null],
  ])('fails a backend that %s', async (_name, reply) => {
    answerBackend = (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
    };
    const { code, output } = await check([await servePage(), backend]);

    expect(output).toContain('not ready');
    expect(output).not.toContain(SECRET);
    expect(code).toBe(1);
  });

  it.each([
    [404, 'no such thing'],
    [200, '<title>momus</title>'],
  ])('fails a backend that answers HTTP %i with %s', async (status, body) => {
    answerBackend = (_request, response) => {
      response.writeHead(status).end(body);
    };
    const { code, output } = await check([await servePage(), backend]);

    expect(output).toContain('not ready');
    expect(code).toBe(1);
  });

  it('passes a page and a backend that are slow and still in time', async () => {
    const page = await servePage({ delayMs: 400 });
    answerBackend = (_request, response) => {
      setTimeout(() => response.writeHead(200).end(ready), 700);
    };
    const { code, output } = await check([page, backend]);

    // The page is asked for first and its files after it, so it takes twice the delay.
    expect(output).toMatch(/page loads, .* after (0\.[89]|[1-4]\.\d) s/);
    expect(output).toMatch(/ready, after (0\.[7-9]|[1-4]\.\d) s/);
    expect(code).toBe(0);
  });

  it.each([
    ['says nothing', () => undefined],
    [
      'starts and never ends',
      (_request: IncomingMessage, response: ServerResponse) => {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        const timer = setInterval(() => response.write('<!-- wait -->'), 50);
        response.on('close', () => clearInterval(timer));
      },
    ],
  ] satisfies [string, Answer][])('gives up on an address that %s', async (_name, answer) => {
    answerBackend = answer;
    const startedAt = performance.now();
    const { code, output } = await check([await serve(answer), backend], 400);

    expect(performance.now() - startedAt).toBeLessThan(2000);
    expect(output.match(/within 0\.4 s/g)).toHaveLength(2);
    expect(code).toBe(1);
  });

  it('stops reading an answer that is far too long', async () => {
    const page = await serve((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      const pour = (): void => {
        while (!response.destroyed && response.write('x'.repeat(65_536))) {}
      };
      response.on('drain', pour);
      pour();
    });
    const { code, output } = await check([page, backend]);

    expect(output).toContain('too long');
    expect(code).toBe(1);
  });

  it('says so when nothing is at an address', async () => {
    const { code, output } = await check(['http://127.0.0.1:1', backend]);

    expect(output).toContain('cannot be reached');
    expect(code).toBe(1);
  });

  it.each([
    [[]],
    [['https://page.example.com']],
    [['https://page.example.com', 'https://backend.example.com', 'more']],
    [['page.example.com', 'https://backend.example.com']],
    [['http://page.example.com', 'https://backend.example.com']],
    [[`https://me:${SECRET}@page.example.com`, 'https://backend.example.com']],
    [[`https://page.example.com/?bypass=${SECRET}`, 'https://backend.example.com']],
    [['https://page.example.com', `https://backend.example.com/${SECRET}`]],
  ])('sends nothing for the arguments %j, and does not print them', async (args) => {
    const printed: string[] = [];
    const ask = vi.fn<Send>();
    const code = await main({ args, send: ask, print: (text) => printed.push(text) });

    expect(ask).not.toHaveBeenCalled();
    expect(printed.join('\n')).toContain('node harness/deployCheck.ts');
    expect(printed.join('\n')).not.toContain(SECRET);
    expect(code).toBe(1);
  });

  it(
    'runs as a command, and neither prints nor sends a key it could read',
    async () => {
      const page = await servePage();
      const env = { ...process.env, CONVEX_DEPLOY_KEY: SECRET, HEDRA_API_KEY: SECRET };
      const run = (args: readonly string[]) =>
        new Promise<{ status: number | null; output: string }>((resolve) => {
          const child = execFile(
            process.execPath,
            ['harness/deployCheck.ts', ...args],
            { env },
            (_error, stdout, stderr) =>
              resolve({ status: child.exitCode, output: stdout + stderr }),
          );
        });

      const good = await run([page, backend]);
      expect(good).toMatchObject({ status: 0, output: expect.stringContaining('PASSED') });
      expect(await run(['http://127.0.0.1:1', backend])).toMatchObject({
        status: 1,
        output: expect.stringContaining('FAILED'),
      });
      expect(good.output).not.toContain(SECRET);
      expect(requests.length).toBeGreaterThan(2);
      expect(JSON.stringify(requests)).not.toContain(SECRET);
      expect(JSON.stringify(requests)).not.toMatch(/authorization|cookie/i);
    },
    FRESH_NODE_MS,
  );

  it(
    'ends as a command although an address goes on sending',
    async () => {
      const page = await serve((_request, response) => {
        response.writeHead(500, { 'Content-Type': 'text/html' });
        const timer = setInterval(() => response.write('<!-- wait -->'), 50);
        response.on('close', () => clearInterval(timer));
      });
      const startedAt = performance.now();
      const status = await new Promise<number | null>((resolve) => {
        const child = execFile(process.execPath, ['harness/deployCheck.ts', page, backend], () =>
          resolve(child.exitCode),
        );
      });

      expect(status).toBe(1);
      // An address that is not let go holds the command until its patience runs out.
      expect(performance.now() - startedAt).toBeLessThan(PATIENCE_MS * 0.75);
    },
    FRESH_NODE_MS,
  );

  it(
    'ends as a command although Node still waits for work that cannot be called off',
    async () => {
      // Stands in for a host name whose look-up hangs: both hold Node back in the same way.
      const busy = `data:text/javascript,${encodeURIComponent(
        "import { pbkdf2 } from 'node:crypto'; pbkdf2('a', 'b', 2 ** 31 - 1, 64, 'sha512', () => {});",
      )}`;
      // That work takes many minutes, so a command that ends within this limit did not wait for it.
      const { output, signal } = await new Promise<{ output: string; signal: unknown }>(
        (resolve) => {
          const args = ['--import', busy, 'harness/deployCheck.ts', 'http://127.0.0.1:1', backend];
          const options = { timeout: FRESH_NODE_MS / 2, killSignal: 'SIGTERM' } as const;
          execFile(process.execPath, args, options, (error, stdout) =>
            resolve({ output: stdout, signal: error?.signal }),
          );
        },
      );

      expect(output).toContain('FAILED');
      // Ended by itself, and not by the limit, which sends another signal.
      expect(signal).toBe('SIGKILL');
    },
    FRESH_NODE_MS,
  );

  it('gives up after the time that docs/deploy.md states', () => {
    expect(GUIDE).toContain(`gives up after ${PATIENCE_MS / 1000} seconds`);
  });
});

describe('vercel.json', () => {
  const first = readPolicy(
    contentPolicy({
      convexUrl: 'https://made-up-otter-1.convex.cloud',
      sentryDsn: 'https://0123abc@o1.ingest.example.com/42',
    }),
  );
  const second = readPolicy(contentPolicy({}));
  const header = readPolicy(headersOf('/')['Content-Security-Policy'] ?? '');

  it('says of each part what the policy in the page says, and adds who may frame it', () => {
    const { 'frame-ancestors': frames, ...same } = Object.fromEntries(header);

    expect(frames).toBe("'none'");
    expect(first.has('frame-ancestors')).toBe(false);
    expect(Object.keys(same)).not.toEqual([]);
    for (const [part, allowed] of Object.entries(same)) {
      expect(`${part} ${allowed}`).toBe(`${part} ${first.get(part)}`);
      expect(`${part} ${allowed}`).toBe(`${part} ${second.get(part)}`);
    }
  });

  it('leaves out only the parts that name an address of the build, and the one they fall back on', () => {
    const missing = [...first.keys()].filter((part) => !header.has(part));
    const perBuild = [...first.keys()].filter((part) => first.get(part) !== second.get(part));

    expect(missing).toEqual(['default-src', ...perBuild]);
    expect(perBuild).toEqual(['media-src', 'connect-src']);
  });

  it('sends its headers with every address, and forbids framing in the older way too', () => {
    for (const path of ['/', '/index.html', '/interview', '/a/b/', '/icon.svg', ...built.keys()]) {
      // Which of two values the host would send is not known, so no header may be set twice.
      expect(new Set(listHeaders(path).map(([key]) => key)).size, path).toBe(4);
      expect(listHeaders(path), path).toHaveLength(4);
      expect(headersOf(path), path).toMatchObject({
        'Content-Security-Policy': expect.stringMatching(/frame-ancestors 'none'$/),
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Permissions-Policy': expect.any(String),
      });
    }
  });

  it('allows nothing to code that is started as a worker, whose policy is not that of the page', () => {
    const code = [...built.keys()].filter((path) => path.endsWith('.js'));

    expect(code.length).toBeGreaterThan(1);
    for (const path of code) {
      expect(headersOf(path)['Content-Security-Policy'], path).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
    }
  });

  it('leaves momus the camera and the microphone, and no frame', () => {
    expect(headersOf('/')['Permissions-Policy']?.split(', ')).toEqual([
      'camera=(self)',
      'microphone=(self)',
      'display-capture=()',
      'geolocation=()',
    ]);
  });

  it('builds the page with the address of the backend it deploys', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;

    expect(HOST.buildCommand).toBe(
      "pnpm exec convex deploy --cmd 'pnpm build' --cmd-url-env-var-name VITE_CONVEX_URL",
    );
    expect(scripts.build).toBe('vite build');
    expect(HOST).toMatchObject({ outputDirectory: 'dist', framework: 'vite' });
  });

  it('gives the page for an address that is no file, and nothing for a file that is missing', () => {
    expect(HOST.rewrites).toHaveLength(1);
    const [{ source, destination } = { source: '', destination: '' }] = HOST.rewrites;
    const isPage = (path: string): boolean => new RegExp(`^${source}$`).test(path);

    expect(destination).toBe('/index.html');
    expect(['/', '/interview', '/a/b/'].filter((path) => !isPage(path))).toEqual([]);
    expect(
      ['/assets/index-old.js', '/mediapipe/gone.wasm', '/models/gone.task'].filter(isPage),
    ).toEqual([]);
  });
});

describe('docs/deploy.md', () => {
  const commands = [...GUIDE.matchAll(/^ *```sh\n([\s\S]*?)^ *```$/gm)].map(([, text = '']) =>
    text.trim(),
  );
  const search = commands.filter((command) => /^names=|^test -f dist\/index\.html/.test(command));
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dist-'));
    for (const path of ['.env.example', 'convex', 'harness', 'shared', 'src', 'vite.config.ts']) {
      cpSync(path, join(root, path), { recursive: true });
    }
    mkdirSync(join(root, 'dist/assets'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), '<title>momus</title>');
  });

  afterEach(() => {
    rmSync(root, { recursive: true });
  });

  /**
   * Runs the search that the guide gives.
   *
   * @param code - What the built page holds.
   * @returns The exit code and what was printed.
   */
  function searchFor(code: string): { status: number | null; stdout: string } {
    writeFileSync(join(root, 'dist/assets/index.js'), code);
    return spawnSync('sh', ['-c', search.join('\n') || 'exit 99'], { cwd: root, encoding: 'utf8' });
  }

  /** Lists the names in `.env.example` that are not public. */
  function listSecrets(): string[] {
    return (readFileSync('.env.example', 'utf8').match(/^[A-Z][A-Z0-9_]+(?==)/gm) ?? []).filter(
      (name) => !name.startsWith('VITE_'),
    );
  }

  /** The guide with each line break as a space, because a sentence may run over two lines. */
  const said = GUIDE.replace(/\s+/g, ' ');

  /**
   * Finds where the guide says something.
   *
   * @param text - What it says.
   * @returns The place in the guide. It fails the test when the guide does not say it.
   */
  function placeOf(text: string): number {
    const place = said.indexOf(text);
    expect(place, text).toBeGreaterThanOrEqual(0);
    return place;
  }

  it('says before its first step that no repository and no account is there yet, and then makes them', () => {
    const places = [
      'on no git host, and momus has no hosting account',
      '## 1. ',
      'Make an account on a git host',
      'make a **public**',
      'git remote add origin ',
      'git push -u origin main',
      'Sign in to Vercel',
      '## 2. ',
      'https://vercel.com/new',
    ].map(placeOf);

    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('keeps the address and the spending limit back before its first step, and in part 6 gives the order: deployment, check, limit, address', () => {
    const rule = /until the redaction work has been read and is on the production branch/gi;
    const places = [...said.matchAll(rule)].map(({ index }) => index);

    expect(places).toHaveLength(2);
    expect(places[0]).toBeLessThan(placeOf('## 1. '));
    expect(places[1]).toBeGreaterThan(placeOf('## 6. '));
    const order = [
      'Wait for its deployment to succeed',
      'Run the check of part 5',
      'Set `DAILY_SPEND_CAP_CENTS` on the production deployment',
      'Only then give the address to anybody',
      '## 7. ',
    ].map(placeOf);
    expect([places[1] ?? 0, ...order]).toEqual([places[1] ?? 0, ...order].sort((a, b) => a - b));
    expect(commands.filter((command) => command.includes('DAILY_SPEND_CAP_CENTS'))).toEqual([]);
  });

  it('repeats what a refused call says while no limit is set', async () => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refusal =
      'momus cannot use its paid services, because the most it may spend in a day has not been set.';
    const call = convexTest(schema, modules).mutation(internal.spend.startCall, {
      service: 'nothing',
      worst: {},
    });

    await expect(call).rejects.toThrow(refusal);
    expect(log.mock.calls.join()).toContain('DAILY_SPEND_CAP_CENTS');
    log.mockRestore();
    placeOf('The log of the production deployment, in the Convex dashboard, names the setting');
    placeOf(`\`${refusal}\``);
  });

  it('gives each command on one line, and what you should see after it', () => {
    const after = GUIDE.match(/^ *```sh\n[^\n]+\n *```\n\n *You should see /gm) ?? [];

    expect(commands.length).toBeGreaterThan(15);
    expect(after).toHaveLength(commands.length);
  });

  it('says at the head of each part in which folder it is done', () => {
    const heads = said.split(/ ## (?=\d\. )/).slice(1);
    const folders = heads.map(
      (part) => /(?:^| )In (the folder that holds `main`|`momus-build`)/.exec(part)?.[1],
    );

    expect(folders).toEqual([
      'the folder that holds `main`',
      'the folder that holds `main`',
      '`momus-build`',
      undefined,
      '`momus-build`',
      'the folder that holds `main`',
      'the folder that holds `main`',
    ]);
    expect(heads[3]).toContain('No folder is needed');
  });

  it.each([
    ['an account on the git host', '## 1. ', 'Make an account on a git host'],
    ['a password being refused', '## 1. ', 'GitHub refuses the password of your account'],
    ['a token or a key', '## 1. ', 'personal access token'],
    ['the network', '## 2. ', 'so it needs the network'],
    ['a warning of the build', '## 2. ', 'chunks are larger than 500 kB'],
    ['two questions before the sign-in', '## 3. ', 'press Enter for each'],
    ['which setting is written', '## 3. ', 'in place of `HEDRA_API_KEY`'],
    ['an account with Hedra', '## 3. ', 'a Hedra account and its key'],
    ['the parts before it', '## 4. ', 'the repository of part 1 and the deploy key of part 3'],
    ['a deployment', '## 5. ', 'the deployments of parts 3 and 4'],
    ['a word in capitals left in the check', '## 5. ', '`cannot be reached (ENOTFOUND)`'],
    ['a word in capitals left in a curl line', '## 5. ', 'prints nothing at all'],
    ['the removal being on main', '## 6. ', 'That work is on `main` now'],
    ['a deployment not to be built again', '## 7. ', 'do not redeploy it'],
  ])('says in its part what a step needs or does: %s', (_name, part, words) => {
    const rest = said.slice(placeOf(part));

    expect(rest.slice(0, rest.indexOf(' ## ', 1))).toContain(words);
  });

  it('says that a rollback leaves the backend, and that a later push publishes it behind the old page', () => {
    expect(HOST.buildCommand).toMatch(/^pnpm exec convex deploy /);
    placeOf('puts back the page alone and not the backend');
    placeOf('publishes the backend, while the page stays the old one');
    expect(said).not.toMatch(/do not go live/);
    expect(placeOf('### Not proven')).toBeGreaterThan(placeOf("### Vercel's own rollback"));
  });

  describe('followed on a stand-in for the git host', { timeout: 60_000 }, () => {
    let main: string;
    let host: string;
    let copy: string;

    /**
     * Runs a line of the guide.
     *
     * @param folder - Where.
     * @param line - The line. The guide has to give it, with nothing but the words in capitals replaced.
     * @param values - What to put in place of the words in capitals.
     * @returns The exit code and all that was printed, with the folder it ended in as the last line.
     */
    function follow(
      folder: string,
      line: string,
      values: Readonly<Record<string, string>> = {},
    ): { status: number | null; output: string } {
      expect(commands).toContain(line);
      return run(
        folder,
        line.replace(/[A-Z]+(-[A-Z]+)+|\bCOMMIT\b/g, (word) => values[word] ?? word),
      );
    }

    /** Runs any line, away from the settings of whoever runs the tests. */
    function run(folder: string, line: string): { status: number | null; output: string } {
      const { status, stdout, stderr } = spawnSync(
        'bash',
        ['-c', `${line}\nend=$?; pwd; exit $end`],
        {
          cwd: folder,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            LC_ALL: 'C',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_AUTHOR_NAME: 'made up',
            GIT_AUTHOR_EMAIL: 'made-up@example.com',
            GIT_COMMITTER_NAME: 'made up',
            GIT_COMMITTER_EMAIL: 'made-up@example.com',
          },
        },
      );
      return { status, output: stdout + stderr };
    }

    /** Lists what the stand-in host holds of a file, as a visitor of the repository would see it. */
    const hosted = (file: string): string => run(root, `git -C host.git show main:${file}`).output;

    const PUSH = 'git push';
    const REVERT = 'git revert --no-edit -m 1 COMMIT';
    const BACK = 'cd "$(git remote get-url origin)"';

    beforeEach(() => {
      root = realpathSync(root);
      main = join(root, 'main');
      host = join(root, 'host.git');
      copy = join(root, 'momus-build');
      mkdirSync(main);
      run(root, 'git init -q --bare -b main host.git');
      run(main, 'git init -q -b main; echo good > page; git add .; git commit -qm "feat: first"');
      expect(follow(main, 'git status --short --branch').output).toMatch(/^## main\n/);
      follow(main, 'git remote add origin YOUR-REPOSITORY-ADDRESS', {
        'YOUR-REPOSITORY-ADDRESS': host,
      });
      expect(follow(main, 'git push -u origin main').output).toMatch(
        /\[new branch\] +main -> main/,
      );
      const made = follow(main, 'git clone . ../momus-build');
      expect(made.output).toMatch(/Cloning into '\.\.\/momus-build'[\s\S]*done\./);
      expect(follow(main, 'cd ../momus-build')).toMatchObject({ status: 0, output: `${copy}\n` });
      // A change lands on main the way changes land there: as a merge.
      run(main, 'git switch -qc change; echo bad > page; git commit -qam "feat: page"');
      run(main, 'git switch -q main; git merge -q --no-ff -m "Merge the change" change');
    }, 60_000);

    it('goes back from the copy to the folder that holds main, and publishes and undoes a change there', () => {
      expect(follow(copy, BACK)).toEqual({ status: 0, output: `${main}\n` });
      expect(follow(main, 'git remote -v').output).toContain(host);
      expect(follow(main, PUSH)).toMatchObject({
        status: 0,
        output: expect.stringMatching(/\w+\.\.\w+ +main -> main/),
      });
      expect(hosted('page')).toMatch(/^bad\n/);

      const landed = follow(main, 'git log --first-parent --oneline -10').output;
      const [, commit = ''] = /^(\w+) Merge the change\n/.exec(landed) ?? [];
      expect(landed).toMatch(/^\w+ Merge the change\n\w+ feat: first\n/);
      expect(follow(main, REVERT, { COMMIT: commit })).toMatchObject({
        status: 0,
        output: expect.stringMatching(/^\[main \w+\] Revert "Merge the change"/),
      });
      expect(follow(main, PUSH).status).toBe(0);
      expect(hosted('page')).toMatch(/^good\n/);
    });

    it('says what the line back answers in any folder but the copy, and where to go from there', () => {
      placeOf(
        'From `momus-build`, the first command of part 6 takes you there. From anywhere else',
      );
      placeOf('If it says `not a git repository`, you are in neither folder');
      for (const line of [BACK, 'git remote -v']) {
        const { output } = follow(root, line);
        expect(output).toContain('not a git repository');
        expect(output.startsWith(`${root}\n`)).toBe(true);
      }

      placeOf('no such file or directory, you were not in `momus-build`');
      run(main, 'git remote set-url origin https://git.example.com/made-up/momus.git');
      const { output } = follow(main, BACK);
      expect(output).toContain('No such file or directory');
      expect(output.startsWith(`${main}\n`)).toBe(true);
    });

    it('brings an undone change back by undoing the commit that undid it, and not by the same merge', () => {
      placeOf('Merging the same branch again does not bring it back');
      follow(main, REVERT, { COMMIT: 'HEAD' });

      expect(run(main, 'git merge --no-ff --no-edit change').output).toContain(
        'Already up to date',
      );
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('good\n');
      expect(follow(main, REVERT, { COMMIT: 'HEAD' }).status).toBe(0);
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('bad\n');
    });

    it('gives a line that makes something to push when there is nothing new', () => {
      follow(main, PUSH);
      const before = readFileSync(join(main, 'page'), 'utf8');

      expect(follow(main, 'git commit --allow-empty -m "chore: build again"').output).toMatch(
        /^\[main \w+\] chore: build again\n/,
      );
      expect(follow(main, PUSH).output).toMatch(/\w+\.\.\w+ +main -> main/);
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe(before);
    });

    it('undoes a change that is no merge with the same line', () => {
      run(main, 'echo worse > page; git commit -qam "fix: page"');

      expect(follow(main, REVERT, { COMMIT: 'HEAD' }).output).toContain('Revert "fix: page"');
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('bad\n');
    });

    it('puts everything back when a later change stands in the way', () => {
      run(main, 'echo later > page; git commit -qam "fix: page"');
      placeOf('`CONFLICT`');

      expect(follow(main, REVERT, { COMMIT: 'HEAD~1' }).output).toContain('CONFLICT');
      expect(follow(main, 'git revert --abort')).toEqual({ status: 0, output: `${main}\n` });
      expect(run(main, 'git status --porcelain').output).toBe(`${main}\n`);
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('later\n');
    });

    it('says that a push from the copy is refused and reaches no host, as it is', () => {
      placeOf(
        'what you push there goes to the folder it was copied from and never to the git host. git refuses it',
      );
      run(copy, 'echo undone > page; git commit -qam "fix: page"');

      expect(follow(copy, PUSH)).toMatchObject({
        status: 1,
        output: expect.stringContaining('rejected]'),
      });
      expect(hosted('page')).toMatch(/^good\n/);
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('bad\n');
    });

    it('says that a push from a copy with no commit of its own answers up to date, and reaches no host', () => {
      placeOf(
        'answers `Everything up-to-date`, which there does not mean that the git host has your change',
      );
      follow(main, 'rm -rf ../momus-build');
      follow(main, 'git clone . ../momus-build');

      expect(follow(copy, PUSH)).toEqual({
        status: 0,
        output: `${copy}\nEverything up-to-date\n`,
      });
      expect(readFileSync(join(main, 'page'), 'utf8')).toBe('bad\n');
      expect(hosted('page')).toMatch(/^good\n/);
    });

    it('leaves the copy as it was when main moves, and gives the lines that make a new one', () => {
      placeOf('It does not follow `main`');
      expect(readFileSync(join(copy, 'page'), 'utf8')).toBe('good\n');

      expect(follow(main, 'rm -rf ../momus-build')).toEqual({ status: 0, output: `${main}\n` });
      expect(follow(main, 'git clone . ../momus-build').status).toBe(0);
      expect(readFileSync(join(copy, 'page'), 'utf8')).toBe('bad\n');
    });

    it.each([
      ['git remote add origin YOUR-REPOSITORY-ADDRESS', 'error: remote origin already exists.'],
      ['git clone . ../momus-build', 'already exists and is not an empty directory'],
      [REVERT, "fatal: bad revision 'COMMIT'"],
    ])('quotes what a second run, or a word in capitals left in, answers: %s', (line, answer) => {
      placeOf(`\`${answer}\``);

      const { status, output } = follow(main, line);
      expect(output).toContain(answer);
      expect(status).not.toBe(0);
    });

    it('puts an address right that was added with the words in capitals still in it', () => {
      const answer = 'does not appear to be a git repository';
      placeOf(`\`${answer}\``);
      const line = 'git remote set-url origin YOUR-REPOSITORY-ADDRESS';

      expect(follow(main, line).status).toBe(0);
      expect(follow(main, 'git push -u origin main').output).toContain(answer);
      follow(main, line, { 'YOUR-REPOSITORY-ADDRESS': host });
      expect(follow(main, 'git push -u origin main').status).toBe(0);
      expect(follow(main, PUSH).output).toContain('Everything up-to-date');
      placeOf('`Everything up-to-date`');
      expect(follow(main, 'git status --short --branch').output).toMatch(
        /^## main\.\.\.origin\/main\n\//,
      );
      placeOf('`## main...origin/main`');
    });
  });

  it('puts no value of a key on a command line, and prints none', () => {
    const setting = commands.filter((command) => /\bconvex env\b/.test(command));

    expect(setting).toHaveLength(2);
    for (const command of setting) {
      expect(command).toMatch(
        /^printf '%s' "\$VALUE" \| pnpm exec convex env set [A-Z_]+ --deployment YOUR-DEPLOYMENT$|^pnpm exec convex env list --names-only /,
      );
    }
    expect(commands.filter((command) => /\benv get\b|\becho "?\$VALUE/.test(command))).toEqual([]);
    const taken = commands.filter((command) => command === 'read -rs VALUE');
    expect(commands.filter((command) => command === 'unset VALUE')).toHaveLength(taken.length);
    const withKey = commands.filter((command) => command.includes('$VALUE'));
    expect(withKey.filter((command) => !command.startsWith('printf '))).toEqual([]);
  });

  it('names the versions of Node and pnpm that package.json asks for', () => {
    const { engines, packageManager } = JSON.parse(readFileSync('package.json', 'utf8'));

    placeOf(`Node \`${engines.node}\``);
    placeOf(`${packageManager.replace('@', ' ')}, and Node`);
  });

  it('says where the name of the text model is to be found, and what it is', () => {
    placeOf('the `model` of `HEDRA_TEXT` in `shared/spend/prices.ts`');
    expect(readFileSync('shared/spend/prices.ts', 'utf8')).toMatch(/^const HEDRA_TEXT\b/m);
    expect(PRICES.hedra_questions?.model).toMatch(/./);
    placeOf(`Today that is \`${PRICES.hedra_questions?.model}\``);
  });

  it('names no address of a deployment, no repository and no folder of a machine', () => {
    expect(GUIDE).not.toMatch(
      /[\w-]\.(convex\.cloud|convex\.site|vercel\.app)|(?<!docs\.)\bgithub\.com|\/(home|data|Users)\//,
    );
    expect(GUIDE).not.toMatch(/[\w.]+@[\w-]+\.[a-z]/);
  });

  it('says where every setting of .env.example goes, once', () => {
    const rows = [...GUIDE.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map(([, name]) => name);
    const names = readFileSync('.env.example', 'utf8').match(/^[A-Z][A-Z0-9_]+(?==)/gm) ?? [];

    expect(rows.filter((name) => name !== 'VITE_VERCEL_GIT_COMMIT_SHA').sort()).toEqual(
      [...names].sort(),
    );
  });

  it('gives one search, which passes a page that names only public settings', () => {
    const { status, stdout } = searchFor('e.VITE_SENTRY_DSN,e.VITE_CONVEX_URL');

    expect(search).toHaveLength(2);
    expect(stdout).toContain('No secret is named');
    expect(status).toBe(0);
  });

  it.each(listSecrets())('gives a search that finds %s', (name) => {
    const { status, stdout } = searchFor(`e.VITE_SENTRY_DSN,{"${name}":1}`);

    expect(stdout).toContain('dist/assets/index.js');
    expect(stdout).not.toContain('No secret is named');
    expect(status).not.toBe(0);
  });

  it('gives a search that finds a name only the code knows', () => {
    writeFileSync(join(root, 'convex/late.ts'), 'export const key = process.env.LATE_API_KEY;');

    expect(searchFor('"LATE_API_KEY"').status).not.toBe(0);
  });

  it('gives a search that fails when nothing was built', () => {
    rmSync(join(root, 'dist'), { recursive: true });
    mkdirSync(join(root, 'dist/assets'), { recursive: true });

    expect(searchFor('').status).not.toBe(0);
  });

  it('lists every setting that the backend reads, and says of no other that the backend reads it', () => {
    const files = execFileSync('git', ['ls-files', 'convex'], { encoding: 'utf8' })
      .split('\n')
      .filter((path) => path.endsWith('.ts') && !path.includes('_generated'))
      .map((path) => readFileSync(path, 'utf8'))
      .filter((code) => code.includes('process.env'));
    const read = files.flatMap(
      (code) => code.match(/(?<=\bprocess\.env\.|\breadSetting\(')[A-Z][A-Z0-9_]*\b/g) ?? [],
    );
    const rows = [...GUIDE.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|[^|]*\| The backend\b/gm)];

    expect(new Set(read).size).toBeGreaterThan(4);
    expect(read.filter((name) => !listSecrets().includes(name))).toEqual([]);
    expect([...new Set(read)].sort()).toEqual(rows.map(([, name]) => name).sort());
  });
});
