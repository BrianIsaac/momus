import { ErrorBoundary } from '@sentry/react';
import { type ReactElement, type ReactNode, useEffect, useRef } from 'react';

/** What the person sees in place of a screen that could not be drawn. It needs no backend. */
export function ErrorScreen(): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);

  // Whatever had the focus is gone, so a keyboard or a screen reader starts at the top.
  useEffect(() => heading.current?.focus(), []);

  return (
    <main className="page sides plain">
      <div className="wall">
        <h1 ref={heading} tabIndex={-1}>
          This screen stopped working
        </h1>
        <p className="lead">The fault is in momus, not in anything you did.</p>
      </div>
      <div className="foot">
        <div className="actions">
          <button type="button" onClick={() => location.reload()}>
            Load the page again
          </button>
        </div>
      </div>
    </main>
  );
}

/**
 * Shows the error screen when anything inside it cannot be drawn, and has the failure reported.
 *
 * An error in a click or in something the page waits for does not come here: the screen is still
 * good then, and the failure is only reported.
 *
 * @param props.children - The page.
 */
export function WithErrorScreen({ children }: { children: ReactNode }): ReactElement {
  return <ErrorBoundary fallback={<ErrorScreen />}>{children}</ErrorBoundary>;
}
