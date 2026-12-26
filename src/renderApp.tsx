import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { type ReactElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './App';
import { type PageEnv, readConvexUrl } from './config';
import { WithErrorScreen } from './errors/ErrorScreen';

/** Stands before the setting that is wrong, for a visitor who has nothing to do with settings. */
const NO_INTERVIEW = 'momus cannot hold an interview at the moment, but the sample works.';

/**
 * Builds the page, with a client for the backend when its address is usable.
 *
 * @param env - The settings the page was built with.
 * @returns The page. Without a usable address, the way to the interview says which setting to put
 *   right, and the rest works.
 */
function buildPage(env: PageEnv): ReactElement {
  let url: string;
  try {
    url = readConvexUrl(env);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return <App problem={`${NO_INTERVIEW} ${why}`} />;
  }
  return (
    <ConvexProvider client={new ConvexReactClient(url)}>
      <App problem={null} />
    </ConvexProvider>
  );
}

/**
 * Draws the page, with the error screen in its place when it cannot be drawn.
 *
 * @param container - The element to draw in.
 * @param env - The settings the page was built with.
 * @returns The React root, so a caller can take the page down again.
 * @throws Error when there is no element to draw in.
 */
export function renderApp(container: HTMLElement | null, env: PageEnv): Root {
  if (!container) {
    throw new Error('The page has no element with the id "root".');
  }
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <WithErrorScreen>{buildPage(env)}</WithErrorScreen>
    </StrictMode>,
  );
  return root;
}
