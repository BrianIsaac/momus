import { useMutation } from 'convex/react';
import type { ReactElement } from 'react';
import { api } from '../../convex/_generated/api';
import type { SessionView } from '../../shared/interview/types';
import type { SessionHandle } from '../session/useSession';

/**
 * The screen where the interview is prepared, a placeholder until unit 4 of the build plan.
 *
 * @param props.secret - The secret of the session.
 * @param props.view - The session, which is `preparing` or `ready`.
 * @param props.session - What can be done with the session.
 */
export function Setup({
  secret,
  view,
  session,
}: {
  secret: string;
  view: SessionView;
  session: SessionHandle;
}): ReactElement {
  const writePlaceholders = useMutation(api.questions.writePlaceholders);
  const isReady = view.state.stage === 'ready';

  return (
    <main className="page">
      <h1>Set-up</h1>
      <p className="lead">This screen is not built yet.</p>
      <p className="progress" role="status">
        Step {isReady ? 2 : 1} of 2
      </p>
      <div className="actions">
        <button
          type="button"
          disabled={session.busy}
          onClick={() =>
            isReady
              ? session.move({ stage: 'live', question: 0, step: 'asking' })
              : session.attempt(() => writePlaceholders({ secret }))
          }
        >
          Next step
        </button>
      </div>
    </main>
  );
}
