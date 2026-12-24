/** The settings the page reads when it starts. */
export interface PageEnv {
  readonly VITE_CONVEX_URL?: string;
}

/**
 * Reads the address of the Convex deployment.
 *
 * @param env - The settings the page was built with.
 * @returns The address, in a form the Convex client accepts.
 * @throws Error when the address is missing or the client would refuse it, saying which setting
 *   to put right.
 */
export function readConvexUrl(env: PageEnv): string {
  const url = env.VITE_CONVEX_URL?.trim();
  if (!url) {
    throw new Error('VITE_CONVEX_URL is not set. Copy .env.example to .env.local and fill it in.');
  }
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) {
    throw new Error(
      'VITE_CONVEX_URL is not a full web address. ' +
        'It should look like https://example.convex.cloud. Correct it in .env.local.',
    );
  }
  if (new URL(url).hostname.endsWith('.convex.site')) {
    throw new Error(
      'VITE_CONVEX_URL ends in .convex.site. ' +
        'Use the address that ends in .convex.cloud. Correct it in .env.local.',
    );
  }
  return url;
}
