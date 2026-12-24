import type { ReactElement } from 'react';

/**
 * The sample interview, a placeholder until unit 14 of the build plan. It needs no backend.
 *
 * @param props.onLeave - Called when the person goes back to the start.
 */
export function SampleInterview({ onLeave }: { onLeave: () => void }): ReactElement {
  return (
    <main className="page">
      <h1>Sample</h1>
      <p className="lead">This screen is not built yet.</p>
      <div className="actions">
        <button type="button" onClick={onLeave}>
          Back to the start
        </button>
      </div>
    </main>
  );
}
