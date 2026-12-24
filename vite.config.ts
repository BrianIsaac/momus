import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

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

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  build: { rolldownOptions: { input: listPages(mode, import.meta.dirname) } },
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
