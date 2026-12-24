import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { contentPolicy } from './shared/policy/contentPolicy.ts';

/**
 * Lists the pages to build. Only `pnpm bench` builds the bench pages, so they are never published.
 *
 * @param mode - The mode Vite was started in.
 * @param root - The folder that holds `index.html` and `bench/`.
 * @returns The full path of each page, the app first.
 */
export function listPages(mode: string, root: string): string[] {
  const app = join(root, 'index.html');
  const bench = join(root, 'bench');
  if (mode !== 'bench' || !existsSync(bench)) {
    return [app];
  }
  const benchPages = readdirSync(bench)
    .filter((name) => name.endsWith('.html'))
    .sort()
    .map((name) => join(bench, name));
  return [app, ...benchPages];
}

/**
 * Writes the content security policy into every page that is built, ahead of all it loads.
 *
 * The development server goes without: it puts a script of its own inside the page.
 */
export function writePolicy(): Plugin {
  let policy = '';
  return {
    name: 'momus:content-policy',
    apply: 'build',
    configResolved({ env }) {
      policy = contentPolicy({ convexUrl: env.VITE_CONVEX_URL, sentryDsn: env.VITE_SENTRY_DSN });
    },
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}

/** Where the face engine is installed, and what of it momus serves. Its licence has to go with it. */
const ENGINE = join(import.meta.dirname, 'node_modules/@mediapipe/tasks-vision');
const ENGINE_FILES: Readonly<Record<string, string>> = {
  'mediapipe/vision_wasm_internal.js': 'wasm/vision_wasm_internal.js',
  'mediapipe/vision_wasm_internal.wasm': 'wasm/vision_wasm_internal.wasm',
  'mediapipe/LICENSE': 'LICENSE',
  'mediapipe/NOTICE': 'NOTICE',
};

/**
 * Serves the engine that finds a face from momus itself, so that the page asks no other host for it.
 *
 * The files are copied into every build as they are, and the development server reads them from the
 * package. Their addresses are the ones `src/camera/faceLandmarker.ts` asks for.
 */
export function copyFaceEngine(): Plugin {
  return {
    name: 'momus:face-engine',
    generateBundle() {
      for (const [fileName, source] of Object.entries(ENGINE_FILES)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(join(ENGINE, source)) });
      }
    },
    configureServer({ middlewares }) {
      middlewares.use((request, response, next) => {
        const source = ENGINE_FILES[request.url?.split('?')[0]?.slice(1) ?? ''];
        if (!source) {
          next();
          return;
        }
        const type = source.endsWith('.js')
          ? 'text/javascript'
          : source.endsWith('.wasm')
            ? 'application/wasm'
            : 'text/plain';
        response.setHeader('Content-Type', type);
        response.end(readFileSync(join(ENGINE, source)));
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), writePolicy(), copyFaceEngine()],
  build: {
    rolldownOptions: { input: listPages(mode, import.meta.dirname) },
    // A small file written into the page as a `data:` address would be stopped by the policy.
    assetsInlineLimit: 0,
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'page',
          environment: 'jsdom',
          include: ['tests/src/**/*.test.{ts,tsx}'],
        },
      },
      {
        extends: true,
        test: {
          name: 'convex',
          environment: 'edge-runtime',
          include: ['tests/convex/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/*.test.ts', 'tests/{fixtures,shared,harness}/**/*.test.ts'],
        },
      },
    ],
  },
}));
