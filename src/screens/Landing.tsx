import { type ReactElement, useState } from 'react';

/**
 * The first screen, a placeholder until unit 15 of the build plan. It needs no backend.
 *
 * @param props.problem - Why the backend cannot be used, or null when it can. It is shown in place
 *   of the consent screen.
 * @param props.onSample - Called when the person asks for the sample.
 * @param props.onStart - Called when the person wants an interview and the backend can be used.
 */
export function Landing({
  problem,
  onSample,
  onStart,
}: {
  problem: string | null;
  onSample: () => void;
  onStart: () => void;
}): ReactElement {
  const [showsProblem, setShowsProblem] = useState(false);

  return (
    <main className="page">
      <h1>momus</h1>
      <p className="lead">An AI interview coach in the making.</p>
      <p className="lead">This screen is not built yet.</p>
      <div className="actions">
        <button type="button" onClick={onSample}>
          See the sample
        </button>
        <button type="button" onClick={problem === null ? onStart : () => setShowsProblem(true)}>
          Start an interview
        </button>
      </div>
      <div role="alert">{showsProblem && <p className="notice">{problem}</p>}</div>
    </main>
  );
}
