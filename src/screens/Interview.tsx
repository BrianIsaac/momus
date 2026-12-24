import type { ReactElement } from 'react';
import type { LiveState } from '../../shared/interview/types';
import type { SessionHandle } from '../session/useSession';

/**
 * The screen where a question is asked and answered, a placeholder until unit 13 of the build plan.
 *
 * @param props.state - The question in hand, which is at `asking` or `answering`.
 * @param props.questionCount - How many questions the interview has.
 * @param props.session - What can be done with the session.
 */
export function Interview({
  state,
  questionCount,
  session,
}: {
  state: LiveState;
  questionCount: number;
  session: SessionHandle;
}): ReactElement {
  const isAsking = state.step === 'asking';

  return (
    <main className="page">
      <h1>Interview</h1>
      <p className="lead">This screen is not built yet.</p>
      <p className="progress" role="status">
        Question {state.question + 1} of {questionCount}, step {isAsking ? 1 : 2} of 4
      </p>
      <div className="actions">
        <button
          type="button"
          disabled={session.busy}
          onClick={() => session.move({ ...state, step: isAsking ? 'answering' : 'reviewing' })}
        >
          Next step
        </button>
      </div>
    </main>
  );
}
