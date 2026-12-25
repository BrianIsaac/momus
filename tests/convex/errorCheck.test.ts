import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import { run } from '../../convex/errorCheck';
import schema from '../../convex/schema';
import { modules } from './modules';

const send = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '1');
  vi.stubGlobal(
    'fetch',
    send.mockImplementation(async () => new Response('{}')),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  send.mockReset();
});

describe('errorCheck.run', () => {
  it('sends one report of a call that failed, costs nothing and leaves no hold', async () => {
    const backend = convexTest(schema, modules);

    const said = await backend.action(internal.errorCheck.run, {});

    expect(send).toHaveBeenCalledOnce();
    const report = String(send.mock.calls[0]?.[1]?.body);
    expect(report).toContain('"value":"A call to a provider failed."');
    expect(report).toContain('"transaction":"nothing"');
    expect(said).toContain('"A call to a provider failed." in "nothing"');
    const holds = await backend.run((ctx) => ctx.db.query('spendHolds').collect());
    expect(holds.filter(({ settledMicros }) => settledMicros !== 0)).toEqual([]);
  });

  it('says which setting is missing, and makes no call', async () => {
    const backend = convexTest(schema, modules);

    vi.stubEnv('SENTRY_DSN', '');
    await expect(backend.action(internal.errorCheck.run, {})).rejects.toThrow('SENTRY_DSN');
    vi.stubEnv('SENTRY_DSN', 'https://abc123@o1.ingest.example.com/42');
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '');
    await expect(backend.action(internal.errorCheck.run, {})).rejects.toThrow(
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    );

    expect(send).not.toHaveBeenCalled();
  });

  it('is out of reach of the page', () => {
    expect('isInternal' in run).toBe(true);
    expect('isPublic' in run).toBe(false);
  });
});
