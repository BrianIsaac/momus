/** The settings the page reads when it starts. */
export interface PageEnv {
  readonly VITE_CONVEX_URL?: string;
}

/** What puts an address right. A hosted page has no file that its settings are read from. */
const CORRECT_IT = 'Correct it where the page is built, and build the page again.';

/**
 * Reads the address of the Convex deployment.
 *
 * The client puts its own path behind whatever it is given, so an address that has anything after the
 * host, such as a `#`, would be taken and then never answer.
 *
 * @param env - The settings the page was built with.
 * @returns The address, in a form the Convex client accepts.
 * @throws Error when the address is missing or the client would refuse it, saying which setting
 *   to put right.
 */
export function readConvexUrl(env: PageEnv): string {
  const url = env.VITE_CONVEX_URL?.trim();
  if (!url) {
    throw new Error(
      'VITE_CONVEX_URL is not set. ' +
        'It is read when the page is built, so set it where that is done and build the page again.',
    );
  }
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) {
    throw new Error(
      'VITE_CONVEX_URL is not a full web address. ' +
        `It should look like https://example.convex.cloud. ${CORRECT_IT}`,
    );
  }
  const { hostname, origin, href } = new URL(url);
  if (hostname.endsWith('.convex.site')) {
    throw new Error(
      'VITE_CONVEX_URL ends in .convex.site. ' +
        `Use the address that ends in .convex.cloud. ${CORRECT_IT}`,
    );
  }
  if (href !== `${origin}/`) {
    throw new Error(
      'VITE_CONVEX_URL holds more than the address of a deployment. ' +
        `It should look like https://example.convex.cloud, with nothing after it. ${CORRECT_IT}`,
    );
  }
  return origin;
}
