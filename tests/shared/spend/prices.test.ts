import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { hedraSpeech } from '../../../convex/lib/hedraSpeech';
import { toRedacted } from '../../../convex/lib/redacted';
import schema from '../../../convex/schema';
import { PRICES, SERVICES } from '../../../shared/spend/prices.ts';
import { modules } from '../../convex/modules';

const PRICED = SERVICES.flatMap((service) => {
  const price = PRICES[service];
  return price ? [{ service, price }] : [];
});

describe('the prices', () => {
  it('are known for these services and no others', () => {
    expect(PRICED.map(({ service }) => service)).toEqual([
      'hedra_questions',
      'hedra_judge',
      'hedra_feedback',
      'hedra_speech',
      'assemblyai_transcription',
      'firecrawl_scrape',
      'nothing',
    ]);
  });

  it.each(PRICED)('say where and when that of $service was read', ({ price }) => {
    const isFree = Object.keys(price.rates).length === 0;

    expect(price.source === null).toBe(isFree);
    if (price.source) {
      expect(price.source.page).toMatch(/^https:\/\//);
      expect(price.source.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it.each(PRICED)('are above zero for every unit of $service', ({ price }) => {
    const rates = Object.values(price.rates);

    expect(rates.filter(({ micros, per }) => !(micros > 0 && per > 0))).toEqual([]);
  });

  it('list one service that costs nothing', () => {
    const free = PRICED.filter(({ price }) => Object.keys(price.rates).length === 0);

    expect(free.map(({ service }) => service)).toEqual(['nothing']);
  });
});

const TEXT_MODEL = 'glm-5.3-flash';
const NO_PRICE = 'momus cannot use one of its services, because it has no price for it.';

/** Opens a backend with one session and one answer, on the real prices. */
async function openBackend() {
  const backend = convexTest(schema, modules);
  const owner = await backend.run(async (ctx) => {
    const session = await ctx.db.insert('sessions', {
      secretHash: 'a hash',
      state: { stage: 'preparing' },
      sample: false,
      expiresAt: Date.now() + 60_000,
    });
    const question = await ctx.db.insert('questions', {
      session,
      order: 0,
      text: 'A question',
      asks: [],
      because: '',
      voice: { state: 'waiting' },
    });
    const answer = await ctx.db.insert('answers', {
      session,
      question,
      transcript: '',
      nudges: [],
      judgeCallsLeft: 15,
    });
    return { session, answer };
  });
  return {
    backend,
    ...owner,
    readHolds: () => backend.run((ctx) => ctx.db.query('spendHolds').collect()),
  };
}

describe("Hedra's prices, as the backend looks them up", () => {
  beforeEach(() => {
    vi.stubEnv('DAILY_SPEND_CAP_CENTS', '100');
    vi.stubEnv('SENTRY_DSN', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Holds one call of the text model. The judge's limit is by the answer, as is that of feedback. */
  async function holdText(
    service: 'hedra_questions' | 'hedra_judge' | 'hedra_feedback',
    worst: { inputToken: number; outputToken: number },
    model?: string,
  ) {
    const { backend, session, answer, readHolds } = await openBackend();
    await backend.mutation(internal.spend.reserve, {
      service,
      ...(service === 'hedra_questions' ? { session } : { answer }),
      worst,
      calls: 1,
      ...(model !== undefined && { model }),
    });
    return (await readHolds()).map(({ callMicros }) => callMicros);
  }

  const USES = ['hedra_questions', 'hedra_judge', 'hedra_feedback'] as const;

  it.each(USES)('are 15 cents a million tokens in and 50 out for %s', async (service) => {
    const million = 1_000_000;

    await expect(
      holdText(service, { inputToken: million, outputToken: 1 }, TEXT_MODEL),
    ).resolves.toEqual([150_001]);
    await expect(
      holdText(service, { inputToken: 1, outputToken: million }, TEXT_MODEL),
    ).resolves.toEqual([500_001]);
  });

  it.each(
    USES.flatMap((service) =>
      [undefined, '', 'glm-5.3', 'glm-5.3-fast', 'GLM-5.3-Flash', 'elevenlabs-v3', 'unknown'].map(
        (model) => ({ service, model }),
      ),
    ),
  )('are refused to $service for the model $model', async ({ service, model }) => {
    await expect(holdText(service, { inputToken: 1, outputToken: 1 }, model)).rejects.toMatchObject(
      { data: NO_PRICE },
    );
  });

  it('are 35 cents for 1,000 characters of the voice, which is asked of elevenlabs-v3', async () => {
    vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
    vi.stubEnv('HEDRA_VOICE_ID', 'a-voice');
    const send = vi.fn<typeof fetch>(async () => new Response('{}', { status: 400 }));
    vi.stubGlobal('fetch', send);
    const { backend, session, readHolds } = await openBackend();
    const text = 'Why? '.repeat(200).trim().padEnd(1000, '?');

    await expect(
      backend.action(async (ctx) => {
        await hedraSpeech(ctx, session, toRedacted(text));
      }),
    ).rejects.toThrow('Hedra');

    expect(send.mock.calls.map(([url]) => url)).toEqual([
      'https://api.hedra.com/v3/models/elevenlabs-v3',
    ]);
    await expect(readHolds()).resolves.toMatchObject([
      { service: 'hedra_speech', callMicros: 350_000 },
    ]);
  });

  it('are refused to the voice when its order names a model, because no voice is ordered so', async () => {
    const { backend, session } = await openBackend();

    await expect(
      backend.mutation(internal.spend.startCall, {
        service: 'hedra_speech',
        session,
        worst: { character: 1 },
        model: 'another-voice-model',
      }),
    ).rejects.toMatchObject({ data: NO_PRICE });
  });

  it('were read in the list of models on 25 December 2026', () => {
    const source = { page: 'https://api.hedra.com/v3/models', readOn: '2026-12-25' };

    for (const service of [...USES, 'hedra_speech'] as const) {
      expect(PRICES[service]?.source).toEqual(source);
    }
  });
});
