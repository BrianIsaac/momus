import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { BetterAnswer } from '../review/BetterAnswer';
import { Delivery } from '../review/Delivery';
import { Feedback } from '../review/Feedback';
import { ConnectionLine } from '../session/ConnectionLine';
import { sayPlainly, wasCutOff } from '../session/failures';
import { CameraSentences } from '../session/OnDevice';
import { type KeptAnswer, keepFeedback, useTabRecord } from '../session/tabRecord';
import { Agreed, type LiveScreen, type OpenScreen, Progress, useEnding } from './Interview';
import './Review.css';

const GO_ON = 'You can go on with the interview.';
const NO_REVIEW = `momus could not write a review of this answer. ${GO_ON}`;
const NOT_SAVED = `This answer was not saved when you pressed “Stop the interview”, so momus cannot review it. Only this tab has its words. ${GO_ON}`;
const NO_WORDS = `There are no words of this answer, so there is nothing to review. ${GO_ON}`;

/**
 * The screen that follows an answer: what worked and what was missing, a better answer, and what could
 * be heard and seen. The way on is open from the start, also while the review is being written.
 *
 * @param props.state - The question in hand, which is at `reviewing` or `done`.
 * @param props.questionCount - How many questions the interview has.
 * @param props.session - What can be done with the session.
 */
export function Review(props: LiveScreen): ReactElement {
  return <Agreed {...props}>{(secret) => <Reviewed {...props} secret={secret} />}</Agreed>;
}

/**
 * The review of one answer.
 *
 * @param props.secret - The secret of the session.
 */
function Reviewed({ secret, state, questionCount, session }: OpenScreen): ReactElement {
  const { question } = state;
  const { interview, answers, isEnding } = useTabRecord(secret);
  const answer = answers.find((each) => each.question === question);
  const move = useMutation(api.sessions.move);
  const end = useEnding({ secret, state, session });
  const problem = useFeedback(secret, isEnding ? undefined : answer);
  const isLast = question + 1 >= questionCount;
  const isWriting = answer !== undefined && !answer.feedback && problem === null;

  const goOn = (): Promise<void> =>
    session.attempt(async () => {
      if (state.step === 'reviewing') {
        await move({ secret, to: { ...state, step: 'done' } });
      }
      await move({ secret, to: { stage: 'live', question: question + 1, step: 'asking' } });
    });

  if (isEnding) {
    return (
      <main className="page sides plain">
        <div className="wall">
          <h1>Review</h1>
          <p className="lead" role="status">
            Stopping the interview.
          </p>
        </div>
      </main>
    );
  }
  return (
    <main className="page sides review">
      <div className="wall">
        <h1>Review</h1>
        <Progress state={state} questionCount={questionCount} />
        {answer && (
          <>
            <p className="review-question">{answer.text}</p>
            {answer.isTimeUp && (
              <p>Your three minutes were up, so momus ended this answer there.</p>
            )}
          </>
        )}
      </div>
      <div className="table columns">
        <div className="whole review-news">
          <p className="review-status" role="status">
            {isWriting && 'momus is writing the review. It can take 20 seconds.'}
            {!answer?.feedback && (isLast ? problem?.replace(` ${GO_ON}`, '') : problem)}
          </p>
          {/* App says it for whatever was pressed. */}
          <ConnectionLine isWaiting={isWriting && !session.busy} />
        </div>
        {answer?.feedback && (
          <>
            <Feedback comments={answer.feedback.comments} />
            <BetterAnswer sentences={answer.feedback.betterAnswer} />
          </>
        )}
        {answer?.delivery && <Delivery delivery={answer.delivery} />}
        <CameraSentences interview={interview} question={question} />
        {answer && answer.transcript !== '' && (
          <details className="whole review-words">
            <summary>The words of your answer</summary>
            <p>{answer.transcript}</p>
          </details>
        )}
      </div>
      <div className="foot">
        <div className="actions">
          {!isLast && (
            <button type="button" disabled={session.busy} onClick={goOn}>
              Next question
            </button>
          )}
          <button type="button" disabled={session.busy} onClick={() => void end()}>
            Finish
          </button>
        </div>
        <p className="review-hint">
          “Finish” ends the interview and deletes it from momus's server. After that you can save a
          summary.
        </p>
      </div>
    </main>
  );
}

/**
 * Has the review of an answer written, and puts it into the record of the tab whenever it comes.
 *
 * It is asked for once, and not without words that the backend has. After a reload the first request may
 * still be running, and a second is then refused, so what the backend keeps is followed as well. A
 * request whose connection went is made once more, because it may never have arrived.
 *
 * @param secret - The secret of the session.
 * @param answer - The answer, or nothing as long as there is none to review.
 * @returns Why there is no review, in a sentence for the person, or null.
 */
function useFeedback(secret: string, answer: KeptAnswer | undefined): string | null {
  const write = useAction(api.feedback.write);
  const [problem, setProblem] = useState<string | null>(null);
  const wasAsked = useRef(false);
  const question = answer?.question;
  const hasWords = /[\p{L}\p{N}]/u.test(answer?.transcript ?? '');
  const isWanted = answer?.isSaved === true && hasWords && answer.feedback === null;
  const kept = useQuery(
    api.answers.get,
    isWanted && question !== undefined ? { secret, question } : 'skip',
  );

  useEffect(() => {
    if (isWanted && question !== undefined && !wasAsked.current) {
      wasAsked.current = true;
      write({ secret, question })
        .catch((error: unknown) => {
          if (wasCutOff(error)) {
            return write({ secret, question });
          }
          throw error;
        })
        .then(
          (feedback) => keepFeedback(secret, question, feedback),
          (error: unknown) => setProblem(explain(error)),
        );
    }
  }, [isWanted, question, secret, write]);

  useEffect(() => {
    if (kept?.feedback && question !== undefined) {
      keepFeedback(secret, question, kept.feedback);
    }
  }, [kept, question, secret]);

  if (answer && !hasWords) {
    return NO_WORDS;
  }
  return answer && !answer.isSaved ? NOT_SAVED : problem;
}

/**
 * Says why there is no review, and that the interview goes on.
 *
 * @param error - What was thrown. Only a `ConvexError` carries a sentence written for people.
 */
function explain(error: unknown): string {
  if (!(error instanceof ConvexError) || typeof error.data !== 'string') {
    return NO_REVIEW;
  }
  const sentence = sayPlainly(error.data, NO_REVIEW);
  return sentence.endsWith(GO_ON) ? sentence : `${sentence} ${GO_ON}`;
}
