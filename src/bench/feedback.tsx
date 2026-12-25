import { ConvexProvider, ConvexReactClient, useAction, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactElement, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../convex/_generated/api';
import { type Feedback as Review, parseFeedback } from '../../shared/feedback/parse';
import { redact } from '../../shared/redact/redact';
import { type Answer, ANSWERS, RECORDED } from '../../tests/fixtures/feedback/load';
import { type PageEnv, readConvexUrl } from '../config';
import { BetterAnswer } from '../review/BetterAnswer';
import { Feedback } from '../review/Feedback';
import { Consent } from '../screens/Consent';
import { readConsent } from '../session/consent';
import '../styles.css';

/** A review has to be on the screen this soon after it is asked for. */
const SOON_MS = 5000;

/** What came of asking for a review. */
interface Outcome {
  readonly answer: Answer;
  readonly notes: string;
  /** Who wrote the reply. */
  readonly made: string;
  /** The review, or a sentence that says why there is none. */
  readonly review: Review | string;
  /** When it was asked for, on the clock of the page. */
  readonly askedAt: number;
}

/**
 * The bench page of the review: a recorded reply read in the page, or a labelled answer sent to the
 * model.
 *
 * @param props.problem - Why no backend can be asked, or null when one can. Recorded replies need none.
 */
export function FeedbackBench({ problem }: { problem: string | null }): ReactElement {
  const [isAsked, setIsAsked] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [name, setName] = useState(RECORDED[0]?.name ?? '');

  if (isAsked) {
    const goBack = (): void => setIsAsked(false);
    return <Consent busy={false} onAgree={goBack} onRefuse={goBack} />;
  }

  const showRecorded = (): void => {
    const recording = RECORDED.find((one) => one.name === name);
    if (recording) {
      const { transcript, notes, reply, made } = recording;
      const askedAt = performance.now();
      setOutcome({
        ...{ answer: recording, notes, made, askedAt },
        review: readReply(reply, { answer: redact(transcript), notes: redact(notes) }),
      });
    }
  };

  return (
    <main className="page">
      <h1>Feedback</h1>
      <Choice label="A recorded reply" names={RECORDED} value={name} onChange={setName} />
      <div className="actions">
        <button type="button" onClick={showRecorded}>
          Show the review
        </button>
      </div>
      {problem === null ? (
        <LiveReview onNoYes={() => setIsAsked(true)} onOutcome={setOutcome} />
      ) : (
        <p className="notice">No answer can be sent to the model. {problem}</p>
      )}
      {outcome && <Shown key={outcome.askedAt} outcome={outcome} />}
    </main>
  );
}

/**
 * A list to choose an answer from.
 *
 * @param props.label - What is chosen.
 * @param props.names - The choices.
 * @param props.value - The one that is chosen.
 * @param props.onChange - Told the name of another.
 */
function Choice({
  label,
  names,
  value,
  onChange,
}: {
  label: string;
  names: readonly { readonly name: string }[];
  value: string;
  onChange: (name: string) => void;
}): ReactElement {
  return (
    <label style={{ display: 'block', marginTop: '2rem' }}>
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ display: 'block', width: '100%', padding: '0.5rem', font: 'inherit' }}
      >
        {names.map(({ name }) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  );
}

/**
 * Sends a labelled answer to the model, in a session of its own that is deleted afterwards. The
 * backend has a placeholder for the question, and no notes.
 *
 * @param props.onNoYes - Told in place of starting a session when there is no yes to the microphone.
 * @param props.onOutcome - Told the review, or why there is none.
 */
function LiveReview({
  onNoYes,
  onOutcome,
}: {
  onNoYes: () => void;
  onOutcome: (outcome: Outcome) => void;
}): ReactElement {
  const startSession = useAction(api.sessions.start);
  const writeQuestions = useMutation(api.questions.writePlaceholders);
  const move = useMutation(api.sessions.move);
  const saveAnswer = useMutation(api.answers.save);
  const writeFeedback = useAction(api.feedback.write);
  const endSession = useMutation(api.retention.end);
  const [name, setName] = useState(ANSWERS[0]?.name ?? '');
  const [isBusy, setIsBusy] = useState(false);

  const send = async (): Promise<void> => {
    const { microphone } = readConsent();
    const answer = ANSWERS.find((one) => one.name === name);
    if (!microphone || !answer) {
      onNoYes();
      return;
    }
    setIsBusy(true);
    let secret: string | null = null;
    let askedAt = performance.now();
    let review: Outcome['review'];
    try {
      secret = await startSession({ microphone });
      const step = (to: 'asking' | 'answering' | 'reviewing') =>
        move({ secret: secret ?? '', to: { stage: 'live', question: 0, step: to } });
      await writeQuestions({ secret });
      await step('asking');
      await step('answering');
      const transcript = redact(answer.transcript);
      await saveAnswer({ secret, question: 0, transcript, nudges: [] });
      await step('reviewing');
      askedAt = performance.now();
      review = await writeFeedback({ secret, question: 0 });
    } catch (error) {
      review =
        error instanceof ConvexError && typeof error.data === 'string'
          ? error.data
          : 'The backend did not reply as it should.';
    }
    onOutcome({ answer, notes: '', made: 'Written by the model.', review, askedAt });
    if (secret !== null) {
      // A session that cannot be deleted now is swept when its two hours are up.
      await endSession({ secret }).catch(() => {});
    }
    setIsBusy(false);
  };

  return (
    <>
      <Choice label="A labelled answer" names={ANSWERS} value={name} onChange={setName} />
      <div className="actions">
        <button type="button" disabled={isBusy} onClick={send}>
          Send it to the model
        </button>
      </div>
    </>
  );
}

/**
 * Shows an answer with its review, and how long that took to come on the screen.
 *
 * @param props.outcome - What came of asking.
 */
function Shown({ outcome }: { outcome: Outcome }): ReactElement {
  const { answer, notes, made, review, askedAt } = outcome;
  const [took, setTook] = useState<number | null>(null);

  useEffect(() => {
    // After the next frame the review has been drawn.
    const frame = requestAnimationFrame(() => setTook(performance.now() - askedAt));
    return () => cancelAnimationFrame(frame);
  }, [askedAt]);

  return (
    <>
      <p className="notice" role="status">
        {took !== null &&
          `On the screen after ${Math.round(took)} ms, ${took <= SOON_MS ? 'within' : 'later than'} five seconds.`}{' '}
        {made}
      </p>
      <details style={{ marginTop: '1rem' }}>
        <summary>{answer.question}</summary>
        <p>{answer.transcript}</p>
        {notes !== '' && <p style={{ whiteSpace: 'pre-line' }}>Notes: {notes}</p>}
      </details>
      {typeof review === 'string' ? (
        <p className="notice" role="alert">
          {review}
        </p>
      ) : (
        <>
          <Feedback comments={review.comments} />
          <BetterAnswer sentences={review.betterAnswer} />
        </>
      )}
    </>
  );
}

/**
 * Reads a recorded reply as the backend does.
 *
 * @param reply - The text of the reply.
 * @param given - The answer and the notes, redacted.
 * @returns The review, or why there is none.
 */
function readReply(
  reply: string,
  given: { readonly answer: string; readonly notes: string },
): Review | string {
  try {
    return parseFeedback(reply, given);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Draws the bench page.
 *
 * @param container - The element to draw in.
 * @param env - The settings the page was built with.
 */
export function drawBench(container: HTMLElement, env: PageEnv): void {
  const root = createRoot(container);
  try {
    const client = new ConvexReactClient(readConvexUrl(env));
    root.render(
      <StrictMode>
        <ConvexProvider client={client}>
          <FeedbackBench problem={null} />
        </ConvexProvider>
      </StrictMode>,
    );
  } catch (error) {
    root.render(
      <StrictMode>
        <FeedbackBench problem={error instanceof Error ? error.message : String(error)} />
      </StrictMode>,
    );
  }
}

const container = document.getElementById('root');
if (container) {
  drawBench(container, import.meta.env);
}
