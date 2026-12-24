import type { ReactElement } from 'react';

/**
 * The consent screen, a placeholder until unit 5 of the build plan.
 *
 * @param props.busy - True while the session is being started.
 * @param props.onAgree - Called when the person goes on. It starts the session.
 * @param props.onRefuse - Called when the person refuses. It leads to the sample, and works even
 *   while the backend does not reply.
 */
export function Consent({
  busy,
  onAgree,
  onRefuse,
}: {
  busy: boolean;
  onAgree: () => void;
  onRefuse: () => void;
}): ReactElement {
  return (
    <main className="page">
      <h1>Consent</h1>
      <p className="lead">This screen is not built yet.</p>
      <div className="actions">
        <button type="button" disabled={busy} onClick={onAgree}>
          Next step
        </button>
        <button type="button" onClick={onRefuse}>
          See the sample instead
        </button>
      </div>
    </main>
  );
}
