import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createServer, type InlineConfig, type Rolldown } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentPolicy } from '../shared/policy/contentPolicy.ts';
import config, { copyFaceEngine, listPages, writePolicy } from '../vite.config';

const ADDRESSES = {
  convexUrl: 'https://made-up-otter-1.convex.cloud',
  sentryDsn: 'https://0123abc@o1.ingest.example.com/42',
};

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pages-'));
});

afterEach(() => {
  rmSync(root, { recursive: true });
  vi.unstubAllEnvs();
});

/**
 * Builds pages without writing them.
 *
 * @param config - What to build, and how.
 * @returns The text of every file of the build, by its name.
 */
async function buildFiles(config: InlineConfig): Promise<Map<string, string>> {
  vi.stubEnv('VITE_CONVEX_URL', ADDRESSES.convexUrl);
  vi.stubEnv('VITE_SENTRY_DSN', ADDRESSES.sentryDsn);
  const built = await build({
    ...config,
    logLevel: 'silent',
    build: { write: false, ...config.build },
  });
  const { output } = built as Rolldown.RolldownOutput;
  return new Map(
    output.map((file) => [
      file.fileName,
      file.type === 'chunk' ? file.code : Buffer.from(file.source).toString(),
    ]),
  );
}

/**
 * Reads a built page as a browser does.
 *
 * @param html - The text of the page.
 * @returns The policies it holds, and everything it runs or loads.
 */
function readPage(html: string) {
  const tags = [...html.matchAll(/<(meta|script|link|style)\b[^>]*>/g)].map(([tag]) => tag);
  return {
    policies: tags
      .filter((tag) => tag.includes('http-equiv="Content-Security-Policy"'))
      .map((tag) => /content="([^"]*)"/.exec(tag)?.[1]?.replaceAll('&#39;', "'")),
    first: tags.findIndex((tag) => tag.includes('Content-Security-Policy')),
    firstLoaded: tags.findIndex((tag) => !tag.startsWith('<meta')),
    inline: [
      ...tags.filter((tag) => tag.startsWith('<style')),
      ...tags.filter((tag) => tag.startsWith('<script') && !tag.includes(' src=')),
      ...html.matchAll(/ (?:style|on\w+)="/g),
    ],
  };
}

describe('the built page', () => {
  it('holds the policy before anything it loads, and nothing the policy would stop', async () => {
    const files = await buildFiles({ configFile: 'vite.config.ts', mode: 'production' });
    const html = files.get('index.html') ?? '';
    const page = readPage(html);

    expect(page.policies).toEqual([contentPolicy(ADDRESSES)]);
    expect(page.first).toBeLessThan(page.firstLoaded);
    expect(page.inline).toEqual([]);
    // A browser looks for the character set in the first 1,024 bytes only.
    expect(html.indexOf('charset="utf-8"')).toBeGreaterThan(0);
    expect(Buffer.byteLength(html.slice(0, html.indexOf('charset="utf-8"')))).toBeLessThan(1000);
    const styles = [...files].filter(([name]) => name.endsWith('.css')).map(([, css]) => css);
    expect(styles).not.toEqual([]);
    expect(styles.filter((css) => css.includes('url(data:'))).toEqual([]);
  }, 30_000);

  it('is built in bench mode with each bench page, all of them under the policy', async () => {
    const files = await buildFiles({ configFile: 'vite.config.ts', mode: 'bench' });
    const names = [...files.keys()].filter((name) => name.endsWith('.html')).sort();

    expect(names).toEqual([
      'bench/camera.html',
      'bench/failure.html',
      'bench/feedback.html',
      'bench/nudges.html',
      'bench/transcription.html',
      'bench/voice.html',
      'index.html',
    ]);
    for (const name of names) {
      const page = readPage(files.get(name) ?? '');
      expect(page.policies, name).toEqual([contentPolicy(ADDRESSES)]);
      expect(page.first, name).toBeLessThan(page.firstLoaded);
      expect(page.inline, name).toEqual([]);
    }
  }, 30_000);

  it('never has a small file written into it as an address of its own', async () => {
    const icon = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    writeFileSync(join(root, 'dot.svg'), icon);
    writeFileSync(join(root, 'page.css'), 'body { background: url(./dot.svg); }');
    writeFileSync(
      join(root, 'index.html'),
      '<head><link rel="stylesheet" href="/page.css"></head>',
    );

    const { assetsInlineLimit } = config({ command: 'build', mode: 'production' }).build ?? {};
    const files = await buildFiles({
      configFile: false,
      root,
      build: { ...(assetsInlineLimit === undefined ? {} : { assetsInlineLimit }) },
    });

    expect([...files.keys()].filter((name) => name.endsWith('.svg'))).toHaveLength(1);
    expect([...files.values()].filter((text) => text.includes('data:image'))).toEqual([]);
  });
});

describe('writePolicy', () => {
  it('writes the policy into every page that is built', async () => {
    const pages = ['index.html', 'bench/camera.html'];
    mkdirSync(join(root, 'bench'));
    for (const page of pages) {
      writeFileSync(join(root, page), '<!doctype html><head><title>A page</title></head>');
    }

    const files = await buildFiles({
      configFile: false,
      root,
      plugins: [writePolicy()],
      build: { rolldownOptions: { input: pages.map((page) => join(root, page)) } },
    });

    for (const page of pages) {
      expect(readPage(files.get(page) ?? '').policies).toEqual([contentPolicy(ADDRESSES)]);
    }
  });

  it('stops a build with an address the page cannot use', async () => {
    writeFileSync(join(root, 'index.html'), '<head></head>');
    vi.stubEnv('VITE_CONVEX_URL', 'https://*.convex.cloud');

    await expect(
      build({ configFile: false, root, plugins: [writePolicy()], logLevel: 'silent' }),
    ).rejects.toThrow('VITE_CONVEX_URL');
  });

  it('leaves the pages of the development server alone', async () => {
    const server = await createServer({
      configFile: false,
      root,
      plugins: [writePolicy()],
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false },
    });
    const html = await server.transformIndexHtml('/', '<head></head>');
    await server.close();

    expect(html).not.toContain('Content-Security-Policy');
  });
});

describe('copyFaceEngine', () => {
  const PACKAGE = 'node_modules/@mediapipe/tasks-vision';
  const COPIES = [
    ['mediapipe/vision_wasm_internal.js', 'wasm/vision_wasm_internal.js', 'text/javascript'],
    ['mediapipe/vision_wasm_internal.wasm', 'wasm/vision_wasm_internal.wasm', 'application/wasm'],
    ['mediapipe/LICENSE', 'LICENSE', 'text/plain'],
    ['mediapipe/NOTICE', 'NOTICE', 'text/plain'],
  ] as const;

  it('puts the engine and its licence into the build, unchanged', async () => {
    writeFileSync(join(root, 'index.html'), '<head></head>');
    const outDir = join(root, 'dist');
    await build({
      configFile: false,
      root,
      plugins: [copyFaceEngine()],
      logLevel: 'silent',
      build: { outDir },
    });

    for (const [name, source] of COPIES) {
      const isSame = readFileSync(join(outDir, name)).equals(readFileSync(join(PACKAGE, source)));
      expect(isSame, name).toBe(true);
    }
  });

  it('is part of the build of the page', () => {
    const plugins = config({ command: 'build', mode: 'production' }).plugins?.flat() ?? [];

    expect(plugins.map((plugin) => plugin && 'name' in plugin && plugin.name)).toContain(
      copyFaceEngine().name,
    );
  });

  it('gives the development server the same files, and leaves it the rest', async () => {
    const server = await createServer({
      configFile: false,
      root,
      plugins: [copyFaceEngine()],
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, ws: false },
    });
    await server.listen();
    const address = server.httpServer?.address();
    const base = `http://127.0.0.1:${typeof address === 'object' ? address?.port : ''}`;

    for (const [name, source, type] of COPIES) {
      const reply = await fetch(`${base}/${name}?x`);
      expect(reply.headers.get('content-type')).toBe(type);
      const isSame = Buffer.from(await reply.arrayBuffer()).equals(
        readFileSync(join(PACKAGE, source)),
      );
      expect(isSame, name).toBe(true);
    }
    const other = await fetch(`${base}/mediapipe/other.js`);
    expect(other.headers.get('content-type')).not.toBe('application/wasm');
    await server.close();
  });
});

describe('listPages', () => {
  it('builds the app and every bench page in bench mode', () => {
    mkdirSync(join(root, 'bench'));
    writeFileSync(join(root, 'bench', 'voice.html'), '');
    writeFileSync(join(root, 'bench', 'camera.html'), '');
    writeFileSync(join(root, 'bench', 'notes.txt'), '');

    expect(listPages('bench', root)).toEqual([
      join(root, 'index.html'),
      join(root, 'bench', 'camera.html'),
      join(root, 'bench', 'voice.html'),
    ]);
  });

  it('builds the app alone in every other mode', () => {
    mkdirSync(join(root, 'bench'));
    writeFileSync(join(root, 'bench', 'voice.html'), '');

    expect(listPages('production', root)).toEqual([join(root, 'index.html')]);
  });

  it('builds the app when there is no bench page yet', () => {
    expect(listPages('bench', root)).toEqual([join(root, 'index.html')]);
  });
});
