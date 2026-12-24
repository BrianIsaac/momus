/** The addresses the page is built with. One that is not set is left out of the policy. */
export interface PageAddresses {
  /** `VITE_CONVEX_URL`: the backend, which also serves the voice of the questions. */
  readonly convexUrl?: string | undefined;
  /** `VITE_SENTRY_DSN`: where the page reports its failures. */
  readonly sentryDsn?: string | undefined;
}

const SELF = "'self'";
const NOTHING = "'none'";

/** Where one zone of AssemblyAI listens, and where it gives out the tokens to connect with. */
export interface TranscriptionAddresses {
  readonly stream: string;
  readonly token: string;
}

/**
 * The zones of AssemblyAI that momus can use. `nearest` may handle the sound in the United States or
 * in Europe, `europe` in Europe alone. A token is asked for in the zone that will be connected to.
 */
export const TRANSCRIPTION_ZONES = {
  nearest: { stream: 'wss://streaming.assemblyai.com', token: 'https://token.assemblyai.com' },
  europe: { stream: 'wss://streaming.eu.assemblyai.com', token: 'https://token.eu.assemblyai.com' },
} as const satisfies Readonly<Record<string, TranscriptionAddresses>>;

/**
 * The zone in use. This one word decides where the page connects, what the policy allows and where
 * the backend asks for a token, so the page and the backend have to be deployed together after it.
 */
const TRANSCRIPTION_ZONE: keyof typeof TRANSCRIPTION_ZONES = 'nearest';

/** The addresses in use. */
export const TRANSCRIPTION: TranscriptionAddresses = TRANSCRIPTION_ZONES[TRANSCRIPTION_ZONE];

/**
 * Builds the content security policy of the page: what it may load, and where it may send.
 *
 * It starts from nothing and adds what the page uses. It cannot stop code from sending something to
 * a host it allows, and it does not say where the page may navigate, because browsers have no
 * policy for that. `tests/pageSends.test.ts` searches the code for the second.
 *
 * @param addresses - The addresses the page is built with.
 * @returns The policy, as one line.
 * @throws Error when an address is set and cannot be used, naming the setting.
 */
export function contentPolicy({ convexUrl, sentryDsn }: PageAddresses): string {
  const convex = readOrigin('VITE_CONVEX_URL', convexUrl);
  const sentry = readOrigin('VITE_SENTRY_DSN', sentryDsn);
  const parts: Readonly<Record<string, readonly string[]>> = {
    'default-src': [NOTHING],
    // The face engine is WebAssembly, which a browser compiles only with this word.
    'script-src': [SELF, "'wasm-unsafe-eval'"],
    'worker-src': [SELF],
    'style-src': [SELF],
    'font-src': [SELF],
    'img-src': [SELF],
    'media-src': [SELF, ...convex],
    'connect-src': [
      SELF,
      ...convex,
      ...convex.map((origin) => origin.replace(/^http/, 'ws')),
      TRANSCRIPTION.stream,
      ...sentry,
    ],
    'form-action': [NOTHING],
    'base-uri': [NOTHING],
    'object-src': [NOTHING],
    'frame-src': [NOTHING],
  };
  return Object.entries(parts)
    .map(([name, allowed]) => [name, ...allowed].join(' '))
    .join('; ');
}

/**
 * Reads the scheme, host and port of an address. Nothing else of it goes into the policy.
 *
 * @param setting - The name of the setting it comes from.
 * @param address - The address, if one is set.
 * @returns The origin, or nothing when no address is set.
 * @throws Error when it is not one plain host, or would be reached without encryption.
 */
function readOrigin(setting: string, address: string | undefined): string[] {
  const text = address?.trim();
  if (!text) {
    return [];
  }
  const url = URL.canParse(text) ? new URL(text) : null;
  const isLocal = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
  const isUsable = url?.protocol === 'https:' || (url?.protocol === 'http:' && isLocal);
  if (!url || !isUsable || !/^[a-z0-9.-]+$/.test(url.hostname)) {
    throw new Error(
      `${setting} is not an address the page can use. It should start with https:// and name one host.`,
    );
  }
  return [url.origin];
}
