import type { ReactElement } from 'react';

/**
 * The last screen, a placeholder until unit 13 of the build plan.
 *
 * It asks the backend for nothing, so it stays when the session has been deleted.
 *
 * @param props.onLeave - Called when the person goes back to the start.
 */
export function Finished({ onLeave }: { onLeave: () => void }): ReactElement {
  return (
    <main className="page">
      <h1>Finished</h1>
      <p className="lead">This screen is not built yet.</p>
      <div className="actions">
        <button type="button" onClick={onLeave}>
          Back to the start
        </button>
      </div>
    </main>
  );
}
