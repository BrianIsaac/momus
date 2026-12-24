import type { ReactElement } from 'react';
import type { LiveState } from '../../shared/interview/types';
import type { SessionHandle } from '../session/useSession';

/**
 * The screen that follows an answer, a placeholder until unit 13 of the build plan.
 *
 * @param props.state - The question in hand, which is at `reviewing` or `done`.
 * @param props.questionCount - How many questions the interview has.
 * @param props.session - What can be done with the session.
 */
export function Review({
  state,
  questionCount,
  session,
}: {
  state: LiveState;
  questionCount: number;
  session: SessionHandle;
}): ReactElement {
  const isDone = state.step === 'done';
  const next = state.question + 1;

  return (
    <main className="page">
      <h1>Review</h1>
      <p className="lead">This screen is not built yet.</p>
      <p className="progress" role="status">
        Question {next} of {questionCount}, step {isDone ? 4 : 3} of 4
      </p>
      <div className="actions">
        {!isDone && (
          <button
            type="button"
            disabled={session.busy}
            onClick={() => session.move({ ...state, step: 'done' })}
          >
            Next step
          </button>
        )}
        {isDone && next < questionCount && (
          <button
            type="button"
            disabled={session.busy}
            onClick={() => session.move({ stage: 'live', question: next, step: 'asking' })}
          >
            Next question
          </button>
        )}
        {isDone && (
          <button
            type="button"
            disabled={session.busy}
            onClick={() => session.move({ stage: 'finished' })}
          >
            Finish
          </button>
        )}
      </div>
    </main>
  );
}
