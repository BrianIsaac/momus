import { reportCall, wrapReport } from '../../shared/errors/scrub';
import type { Service } from '../../shared/spend/prices';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/** How long a report may keep the failure it is about from whoever waits for the call. */
const PATIENCE_MS = 2000;

/** How a call to a provider can fail, in the words that `readCallCode` knows. */
export type FailureKind = 'refused' | 'unreachable' | 'unreadable' | 'timeout';

const REASONS: Readonly<Record<FailureKind, string>> = {
  refused: 'refused the call',
  unreachable: 'could not be reached',
  unreadable: 'gave a reply that cannot be read',
  timeout: 'did not reply in time',
};

/**
 * The statuses with which a provider says that it took too long. Firecrawl's reference gives both:
 * 408 when a page took longer than it was allowed, 504 when its gateway did. AssemblyAI's names
 * neither for a token.
 */
const TIMEOUT_STATUSES: readonly number[] = [408, 504];

/**
 * A call to a provider that gave nothing to use. Throw it inside the `Call` of `paidCall`, which
 * reports its kind and status. Its message is a sentence of our own: what a provider or the network
 * says can repeat a link or a key, so that is left behind.
 */
export class ProviderFailure extends Error {
  readonly kind: FailureKind;
  /** The HTTP status, or null when there was none. */
  readonly status: number | null;

  /**
   * @param provider - The name of the provider.
   * @param kind - What went wrong.
   * @param status - The HTTP status, if there was one.
   */
  constructor(provider: string, kind: FailureKind, status: number | null) {
    super(`${provider} ${REASONS[kind]}${status === null ? '.' : ` (${status}).`}`);
    this.kind = kind;
    this.status = status;
  }
}

/**
 * Posts JSON to a provider and reads the JSON of its reply.
 *
 * @param provider - The name of the provider, for the message of a failure.
 * @param request - The address, the value of the `Authorization` header, what to send, and how long
 *   to wait for the whole reply, in milliseconds.
 * @returns The HTTP status and the value that was read, which can be anything.
 * @throws {ProviderFailure} When there is no JSON to read.
 */
export async function postJson(
  provider: string,
  request: {
    readonly url: string;
    readonly authorization: string;
    readonly body: unknown;
    readonly waitMs: number;
  },
): Promise<{ readonly status: number; readonly body: unknown }> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), request.waitMs);
  let response: Response;
  let text: string;
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: { Authorization: request.authorization, 'Content-Type': 'application/json' },
      signal: deadline.signal,
      body: JSON.stringify(request.body),
    });
    text = response.ok ? await response.text() : '';
  } catch {
    throw new ProviderFailure(provider, deadline.signal.aborted ? 'timeout' : 'unreachable', null);
  } finally {
    clearTimeout(timer);
  }
  const { ok, status } = response;
  if (!ok) {
    const kind = TIMEOUT_STATUSES.includes(status) ? 'timeout' : 'refused';
    throw new ProviderFailure(provider, kind, status);
  }
  try {
    return { status, body: JSON.parse(text) };
  } catch {
    throw new ProviderFailure(provider, 'unreadable', status);
  }
}

/**
 * Reports a failed call to a provider to Sentry. With no `SENTRY_DSN` it does nothing.
 *
 * It says which service failed, how, the HTTP status and the type of the error, never what the error
 * says. It never throws: a report that cannot be sent must not change what becomes of the call.
 *
 * @param service - The service that was called.
 * @param error - What the call threw.
 */
export async function reportFailedCall(service: Service, error: unknown): Promise<void> {
  const address = process.env.SENTRY_DSN?.trim();
  if (!address) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Sentry did not reply.')), PATIENCE_MS);
  });
  try {
    await Promise.race([send(address, service, error), isLate]);
  } catch {
    // What went wrong is left out: it could hold the address.
    console.error('A failed call was not reported. If this goes on, look at SENTRY_DSN.');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends one report.
 *
 * @param address - The setting `SENTRY_DSN`: a key, a host and the number of a project.
 * @param service - The service that was called.
 * @param error - What the call threw.
 * @throws Error when the address cannot be used or Sentry refuses the report.
 */
async function send(address: string, service: Service, error: unknown): Promise<void> {
  const { protocol, origin, username, pathname } = new URL(address);
  const [, folder, project] = /^(.*)\/(\d+)$/.exec(pathname) ?? [];
  if (protocol !== 'https:' || !username || !project) {
    throw new Error('This is no address of a Sentry project.');
  }
  const [header, [[itemHeader, report]]] = wrapReport(reportCall(service, error));
  const reply = await fetch(`${origin}${folder}/api/${project}/envelope/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=momus/1, sentry_key=${username}`,
    },
    body: [header, itemHeader, report].map((part) => JSON.stringify(part)).join('\n'),
  });
  if (!reply.ok) {
    throw new Error('Sentry refused the report.');
  }
}
