import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { type ReactElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './App';
import { BackendStatus } from './BackendStatus';
import { type PageEnv, readConvexUrl } from './config';

/**
 * Builds the page, connected to the backend when its address is usable.
 *
 * @param env - The settings the page was built with.
 * @returns The page. Without a usable address it says which setting to put right.
 */
function buildPage(env: PageEnv): ReactElement {
  let url: string;
  try {
    url = readConvexUrl(env);
  } catch (error) {
    return <App status={<p>{error instanceof Error ? error.message : String(error)}</p>} />;
  }
  return (
    <ConvexProvider client={new ConvexReactClient(url)}>
      <App status={<BackendStatus />} />
    </ConvexProvider>
  );
}

/**
 * Draws the page.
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
  root.render(<StrictMode>{buildPage(env)}</StrictMode>);
  return root;
}
