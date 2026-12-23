import type { ReactElement, ReactNode } from 'react';

/**
 * The page: what momus is, and whether its backend can be reached.
 *
 * @param props.status - What to say about the backend.
 */
export function App({ status }: { status: ReactNode }): ReactElement {
  return (
    <main className="page">
      <h1>momus</h1>
      <p className="tagline">
        A spoken mock interview for a real job post, with coaching while you answer.
      </p>
      <div className="status" role="status">
        {status}
      </div>
    </main>
  );
}
