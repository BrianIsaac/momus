/**
 * Every job an outside service is paid for. One provider can do several, and each has a limit of
 * its own. `nothing` calls nobody's paid service: it is for proving that a failed call is reported.
 */
export const SERVICES = [
  'hedra_questions',
  'hedra_judge',
  'hedra_feedback',
  'hedra_speech',
  'assemblyai_transcription',
  'firecrawl_scrape',
  'nothing',
] as const;

/** The name of an outside service and of the job it does. */
export type Service = (typeof SERVICES)[number];

/** What a provider can count when it makes a bill. */
export type Unit = 'inputToken' | 'outputToken' | 'character' | 'second' | 'credit' | 'call';

/** How much of each unit a call uses. */
export type Amounts = Readonly<Partial<Record<Unit, number>>>;

/** So many millionths of a US dollar for so many units. */
export interface Rate {
  readonly micros: number;
  readonly per: number;
}

/** What a service costs. */
export interface Price {
  /** A rate for every unit on the bill. None at all means that the service is free. */
  readonly rates: Readonly<Partial<Record<Unit, Rate>>>;
  /** The one model this price is for, where the provider has several. Another cannot be called. */
  readonly model?: string;
  /** The page the price was read on, and the day. Null only for what is free. */
  readonly source: { readonly page: string; readonly readOn: string } | null;
}

/** Hedra's model list, read with an account's key on 25 December 2026. */
const HEDRA_MODELS = { page: 'https://api.hedra.com/v3/models', readOn: '2026-12-25' } as const;

/**
 * The hosted text model, by the token: 15 cents for a million in and 50 cents for a million out.
 *
 * The list has a third rate, 3 cents for a million tokens in that Hedra still had from an earlier
 * call. Nothing here counts those apart, so they are held and settled as any other token in.
 */
const HEDRA_TEXT: Price = {
  rates: {
    inputToken: { micros: 150_000, per: 1_000_000 },
    outputToken: { micros: 500_000, per: 1_000_000 },
  },
  model: 'glm-5.3-flash',
  source: HEDRA_MODELS,
};

/**
 * The interviewer's voice, for the model `elevenlabs-v3`, by the character.
 *
 * The list gives 10 cents for 1,000 characters, and up to 25 cents more for a voice of the Voice
 * Library that sets a rate of its own. Which voice speaks is a setting, so the price is the dearest:
 * 35 cents.
 *
 * It names no model, because `convex/lib/hedraSpeech.ts` calls this one alone and orders without a
 * name. A price that named it would refuse every voice.
 */
const HEDRA_SPEECH: Price = {
  rates: { character: { micros: 350_000, per: 1000 } },
  source: HEDRA_MODELS,
};

/**
 * Live transcription, by the hour a connection is open.
 *
 * The page opens the connection, so whoever holds its token chooses the model and the extras. The
 * price is therefore the dearest model with everything that can be added to it, in cents an hour:
 * 45 for the model, 12 to tell speakers apart, 5 for prompting, 15 for medical words, 15 for
 * veterinary words, 10 to follow one voice and 12 to remove personal details.
 */
const ASSEMBLYAI_TRANSCRIPTION: Price = {
  rates: { second: { micros: 1_140_000, per: 3600 } },
  source: { page: 'https://www.assemblyai.com/pricing', readOn: '2026-12-24' },
};

/**
 * Reading a page from a link, by the credit. A plain read of one page is one credit; anything more
 * than that has to be held as more credits. The rate is the dearest one, 5 dollars for 2,500 credits
 * bought beyond the free plan.
 */
const FIRECRAWL_SCRAPE: Price = {
  rates: { credit: { micros: 5_000_000, per: 2500 } },
  source: { page: 'https://www.firecrawl.dev/pricing', readOn: '2026-12-24' },
};

/** What each service costs. One whose price is null cannot be called. */
export const PRICES: Readonly<Record<Service, Price | null>> = {
  hedra_questions: HEDRA_TEXT,
  hedra_judge: HEDRA_TEXT,
  hedra_feedback: HEDRA_TEXT,
  hedra_speech: HEDRA_SPEECH,
  assemblyai_transcription: ASSEMBLYAI_TRANSCRIPTION,
  firecrawl_scrape: FIRECRAWL_SCRAPE,
  nothing: { rates: {}, source: null },
};
