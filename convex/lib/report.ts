import { reportCall, wrapReport } from '../../shared/errors/scrub';
import type { Service } from '../../shared/spend/prices';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/** How long a report may keep the failure it is about from whoever waits for the call. */
const PATIENCE_MS = 2000;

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
