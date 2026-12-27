import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import { measureDelivery } from '../../shared/delivery/measure';
import { SAMPLE_ANSWER } from '../../shared/sample/answer';
import { SAMPLE_CANDIDATE } from '../../shared/sample/candidate';
import { FIRST_POINT, SAMPLE_FEEDBACK } from '../../shared/sample/feedback';
import { SAMPLE_JOB_POST } from '../../shared/sample/jobPost';
import { Nudge } from '../nudges/Nudge';
import { BetterAnswer } from '../review/BetterAnswer';
import { Delivery } from '../review/Delivery';
import { Feedback } from '../review/Feedback';
import { findNudgeStart, usePlayedAnswer } from './playWords';
import './SampleInterview.css';

const WHOLE_ANSWER = SAMPLE_ANSWER.words.map(({ text }) => text).join(' ');
const LENGTH = Math.floor(SAMPLE_ANSWER.answerEndsAt / 1_000);
const DELIVERY = measureDelivery({
  words: SAMPLE_ANSWER.words,
  specifics: FIRST_POINT,
  countFillers: false,
});

/**
 * The sample: a made-up answer that is played as if somebody gave it, with the nudge it earns, and
 * then its review. It needs no backend, no microphone and no key, and asks for nothing.
 *
 * @param props.onLeave - Called when the person goes back to the start.
 */
export function SampleInterview({ onLeave }: { onLeave: () => void }): ReactElement {
  const [step, setStep] = useState<'answer' | 'review'>('answer');
  const page = useRef<HTMLElement>(null);
  const shown = useRef(step);

  // As `App` does it when a screen changes. The first one is left to `App`.
  useEffect(() => {
    if (shown.current !== step) {
      shown.current = step;
      page.current?.querySelector('h1')?.focus();
    }
  }, [step]);

  return (
    <main
      className={step === 'answer' ? 'page sides sample' : 'page sides sample-review'}
      ref={page}
    >
      {step === 'answer' ? (
        <Answer onReview={() => setStep('review')} onLeave={onLeave} />
      ) : (
        <Review onAgain={() => setStep('answer')} onLeave={onLeave} />
      )}
    </main>
  );
}

/**
 * The answer while it is given, and what it was prepared from.
 *
 * @param props.onReview - Called when the person wants the review.
 * @param props.onLeave - Called when the person goes back to the start.
 */
function Answer({
  onReview,
  onLeave,
}: {
  onReview: () => void;
  onLeave: () => void;
}): ReactElement {
  const [play, setPlay] = useState({ count: 0, from: 0 });
  const goToNudge = (): void =>
    setPlay(({ count }) => ({ count: count + 1, from: findNudgeStart(SAMPLE_ANSWER) }));

  return (
    <>
      <div className="wall">
        <h1 tabIndex={-1}>Sample</h1>
        <p className="lead">
          Watch a made-up answer arrive word by word. When the person stalls, momus nudges.
        </p>
        <Prepared>
          <h2>The question</h2>
          <p className="sample-question">{SAMPLE_ANSWER.question}</p>
        </Prepared>
      </div>
      <SampleReplay key={play.count} from={play.from} />
      <div className="foot">
        <div className="actions">
          <button type="button" onClick={goToNudge}>
            Go to the nudge
          </button>
          <button type="button" onClick={onReview}>
            See the review
          </button>
          <button type="button" onClick={onLeave}>
            Back to the start
          </button>
        </div>
      </div>
      <div className="table">
        <details>
          <summary>Who is answering, and for which job</summary>
          <Prepared>
            <h2>{SAMPLE_CANDIDATE.name}</h2>
            <p>{SAMPLE_CANDIDATE.about}</p>
          </Prepared>
          <Notes />
          <Prepared>
            <h2>
              {SAMPLE_JOB_POST.role}, {SAMPLE_JOB_POST.company}
            </h2>
            {SAMPLE_JOB_POST.post.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p className="sample-aside">The question comes from “{SAMPLE_JOB_POST.because}”</p>
          </Prepared>
        </details>
        <details>
          <summary>What is prepared here, and what is not</summary>
          <p>
            The person, the job post, the notes, the question, the answer, the comments and the
            better answer were written by hand. In a real interview a model reads the answer to find
            what has been said. Here a person marked that beforehand.
          </p>
          <p>
            The nudge is not prepared. The rules that choose it and its moment are those of a real
            interview, and they run on this page while the words arrive.
          </p>
          <p>The sample uses no sound, no microphone and no camera, and it sends nothing.</p>
        </details>
      </div>
    </>
  );
}

/**
 * The answer as it is given, with the nudge below it. It starts as soon as it is drawn; to start it
 * again, draw it with another `key`.
 *
 * @param props.from - Where in the answer to begin, in milliseconds. `findNudgeStart` gives a place
 *   shortly before the nudge.
 */
export function SampleReplay({ from = 0 }: { from?: number }): ReactElement {
  const { words, nudge, seconds, isOver } = usePlayedAnswer(from);

  return (
    <div className="sample-replay">
      <Prepared>
        <h2>The answer</h2>
        <div className="sample-words">
          <p>{words.map(({ text }) => text).join(' ')}</p>
        </div>
        <p className="sample-aside">
          {isOver
            ? `The answer is over. It took ${LENGTH} seconds.`
            : `Second ${seconds} of ${LENGTH}`}
        </p>
      </Prepared>
      <Nudge nudge={nudge} />
    </div>
  );
}

/**
 * The review of the answer, in the parts a real one has.
 *
 * @param props.onAgain - Called when the person wants the answer again.
 * @param props.onLeave - Called when the person goes back to the start.
 */
function Review({ onAgain, onLeave }: { onAgain: () => void; onLeave: () => void }): ReactElement {
  return (
    <>
      <div className="wall">
        <h1 tabIndex={-1}>Sample review</h1>
        <p className="lead">
          This is what follows an answer. The person is made up. The answer, the notes, the comments
          and the better answer were written by hand, and a person picked the first concrete point.
          momus counted the figures under Delivery.
        </p>
      </div>
      <div className="table columns">
        <Prepared>
          <h2>The answer</h2>
          <p className="sample-question">{SAMPLE_ANSWER.question}</p>
          <p>{WHOLE_ANSWER}</p>
        </Prepared>
        <Notes />
        <Prepared>
          <Feedback comments={SAMPLE_FEEDBACK.comments} />
        </Prepared>
        <Prepared>
          <BetterAnswer
            sentences={SAMPLE_FEEDBACK.betterAnswer}
            ofSources="Under each sentence is the source it was written from, by hand. momus does not check the sources on this page."
          />
        </Prepared>
        <Prepared>
          <Delivery delivery={DELIVERY} />
        </Prepared>
      </div>
      <div className="foot">
        <div className="actions">
          <button type="button" onClick={onAgain}>
            Watch the answer again
          </button>
          <button type="button" onClick={onLeave}>
            Back to the start
          </button>
        </div>
      </div>
    </>
  );
}

/** What the made-up person noted about their work. */
function Notes(): ReactElement {
  return (
    <Prepared>
      <h2>The notes</h2>
      <p>{SAMPLE_CANDIDATE.notes}</p>
    </Prepared>
  );
}

/**
 * A part that was prepared, with the words that say so above it.
 *
 * @param props.children - The part.
 */
function Prepared({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="prepared">
      <p className="prepared-label">prepared example</p>
      {children}
    </div>
  );
}
