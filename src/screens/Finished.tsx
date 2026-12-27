import { useMutation } from 'convex/react';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { writeAnswer } from '../report/buildReport';
import { withdrawConsent } from '../session/consent';
import { SaveSummary } from '../session/OnDevice';
import { forgetTab, noteSpoken, useTabRecord } from '../session/tabRecord';
import { useSession } from '../session/useSession';
import './Finished.css';

/** What is said of the deletion, in each of its states. */
const DELETION = {
  running: "Deleting the interview from momus's server.",
  done: "The interview is deleted from momus's server.",
  failed:
    "momus could not delete the interview just now. Try again, or leave it: it is deleted from momus's server no later than about two and a quarter hours after you started.",
} as const;

/**
 * The last screen. It deletes the session as soon as it is shown, and offers the summary, which is made
 * of what the tab holds and nothing else.
 *
 * @param props.onLeave - Called when the person goes back to the start.
 */
export function Finished({ onLeave }: { onLeave: () => void }): ReactElement {
  const record = useTabRecord();
  const { status } = useSession();
  const endSession = useMutation(api.retention.end);
  const [deletion, setDeletion] = useState<keyof typeof DELETION>('running');
  // After a reload the tab has the secret in its storage alone.
  const [secret] = useState(
    () => record.secret || (status.name === 'finished' ? status.secret : ''),
  );

  const remove = useCallback(async (): Promise<void> => {
    setDeletion('running');
    try {
      await endSession({ secret });
      setDeletion('done');
    } catch {
      setDeletion('failed');
    }
  }, [endSession, secret]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the screen comes up.
  useEffect(() => {
    // The interview is over, and so is every yes that was given for it.
    withdrawConsent();
    noteSpoken(false);
    void remove();
  }, []);

  const leave = (): void => {
    forgetTab();
    onLeave();
  };

  return (
    <main className="page sides finished">
      <div className="wall">
        <h1>Finished</h1>
        <p className="lead" role="status">
          {DELETION[deletion]}
        </p>
        {deletion === 'failed' && (
          <button type="button" className="finished-again" onClick={remove}>
            Try again
          </button>
        )}
      </div>
      <div className="table">
        {record.answers.length > 0 ? (
          <>
            <p>
              The summary holds your questions, your answers and their reviews. It is made on this
              device and sent nowhere. This tab forgets it when you leave, so save it before.
            </p>
            <ol className="finished-questions">
              {record.answers.map(({ question, text }) => (
                <li key={question}>{text}</li>
              ))}
            </ol>
          </>
        ) : (
          <p>This tab holds no answers, so there is no summary to save.</p>
        )}
      </div>
      <div className="foot">
        {record.answers.length > 0 && (
          <SaveSummary
            interview={record.interview}
            title={`momus interview summary, ${new Date().toLocaleDateString('en-GB', { dateStyle: 'long' })}`}
            questions={record.answers.map(({ question }) => question)}
            answers={record.answers.map(writeAnswer)}
          />
        )}
        <div className="finished-leave">
          <button type="button" onClick={leave}>
            Back to the start
          </button>
        </div>
      </div>
    </main>
  );
}
