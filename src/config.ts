/** The settings the page reads when it starts. */
export interface PageEnv {
  readonly VITE_CONVEX_URL?: string;
}

/**
 * Reads the address of the Convex deployment.
 *
 * @param env - The settings the page was built with.
 * @returns The address.
 * @throws Error when the address is missing, saying which setting to fill in.
 */
export function readConvexUrl(env: PageEnv): string {
  const url = env.VITE_CONVEX_URL?.trim();
  if (!url) {
    throw new Error('VITE_CONVEX_URL is not set. Copy .env.example to .env.local and fill it in.');
  }
  return url;
}
