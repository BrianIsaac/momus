import { afterEach, expect, it, vi } from 'vitest';
import { startReporting } from '../../src/errors/sentry';
import { renderApp } from '../../src/renderApp';

vi.mock('../../src/renderApp', () => ({ renderApp: vi.fn() }));
vi.mock('../../src/errors/sentry', () => ({ startReporting: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
});

it('starts reporting, then draws the app, each with its own settings and no others', async () => {
  vi.stubEnv('VITE_CONVEX_URL', 'https://example.convex.cloud');
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  vi.stubEnv('VITE_VERCEL_GIT_COMMIT_SHA', 'a commit');
  vi.stubEnv('VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME', 'a name');
  document.body.innerHTML = '<div id="root"></div>';

  await import('../../src/main');

  expect(startReporting).toHaveBeenCalledExactlyOnceWith({
    VITE_SENTRY_DSN: 'https://abc123@o1.ingest.example.com/42',
    VITE_VERCEL_GIT_COMMIT_SHA: 'a commit',
  });
  expect(renderApp).toHaveBeenCalledExactlyOnceWith(document.getElementById('root'), {
    VITE_CONVEX_URL: 'https://example.convex.cloud',
  });
  expect(vi.mocked(startReporting).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(renderApp).mock.invocationCallOrder[0] ?? 0,
  );
});
