import {
  captureException,
  dedupeIntegration,
  type ErrorEvent,
  globalHandlersIntegration,
  init,
  makeFetchTransport,
} from '@sentry/react';
import { PAGE_FAILURES, type PageCode } from '../../shared/errors/codes';
import { type PageBuild, reportPage, rewrapPage } from '../../shared/errors/scrub';
import { readConsent } from '../session/consent';

type Transport = ReturnType<typeof makeFetchTransport>;
type TransportOptions = Parameters<typeof makeFetchTransport>[0];

/** The settings reporting reads when the page starts. */
export interface ReportingEnv {
  /** Where to report. With none, nothing is started. */
  readonly VITE_SENTRY_DSN?: string | undefined;
  /** The commit, which Vercel gives to a build. */
  readonly VITE_VERCEL_GIT_COMMIT_SHA?: string | undefined;
}

/**
 * Starts reporting failures of the page to Sentry. With no `VITE_SENTRY_DSN` it does nothing.
 *
 * Sentry's code is given two of its parts and no other: the one that hears of errors nobody caught,
 * and the one that drops a repeat. There is no replay, no tracing, no trail of what was clicked or
 * written, and no record of visits. What it collects about an error is written again by `reportPage`,
 * twice: in `beforeSend`, and at the last door, because some of what Sentry can send does not pass
 * the first.
 *
 * @param env - The settings the page was built with.
 */
export function startReporting(env: ReportingEnv): void {
  const dsn = env.VITE_SENTRY_DSN?.trim();
  if (!dsn) {
    return;
  }
  const readBuild = (): PageBuild => ({
    files: listLoadedCode(),
    release: env.VITE_VERCEL_GIT_COMMIT_SHA,
  });
  init({
    dsn,
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration(), dedupeIntegration()],
    maxBreadcrumbs: 0,
    sendClientReports: false,
    dataCollection: { userInfo: false },
    beforeSend: (event) => reportPage(event, readBuild()) as unknown as ErrorEvent,
    transport: (options) => guardDoor(options, readBuild),
  });
}

/**
 * Reports a failure that the page has caught and dealt with. It takes a code alone, so nothing a
 * person said can come with it. It does nothing where `startReporting` has started nothing.
 *
 * @param code - What went wrong, from the list.
 */
export function reportFailure(code: PageCode): void {
  captureException(new Error(PAGE_FAILURES[code]), { tags: { code } });
}

/**
 * Makes the one way out of the page to Sentry.
 *
 * Nothing passes before the person has agreed on the consent screen. What is stopped is not kept for
 * later.
 *
 * @param options - Where to send, from Sentry's code.
 * @param readBuild - Says what the page knows about itself.
 */
function guardDoor(options: TransportOptions, readBuild: () => PageBuild): Transport {
  const door = makeFetchTransport(options);
  return {
    flush: (timeout) => door.flush(timeout),
    send: async (envelope) => {
      const clean = readConsent().microphone ? rewrapPage(envelope, readBuild()) : null;
      return clean ? await door.send(clean as unknown as typeof envelope) : {};
    },
  };
}

/** Lists the addresses of the files of code that this page has loaded from its own host. */
function listLoadedCode(): string[] {
  const tags = document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
    'script[src], link[rel="modulepreload"]',
  );
  return Array.from(tags, (tag) => ('src' in tag ? tag.src : tag.href)).filter(
    (address) => URL.canParse(address) && new URL(address).origin === location.origin,
  );
}
