import { useMutation, useQuery } from 'convex/react';
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { api } from '../../convex/_generated/api';
import { measureDelivery } from '../../shared/delivery/measure';
import type { AskedPart, LiveState } from '../../shared/interview/types';
import { useBackendJudge } from '../nudges/backendJudge';
import { Nudge, NudgeSwitch } from '../nudges/Nudge';
import { useNudges } from '../nudges/useNudges';
import { SampleInterview } from '../sample/SampleInterview';
import { readConsent } from '../session/consent';
import { CameraWatch } from '../session/OnDevice';
import { keepAnswer, noteInTab, useTabRecord } from '../session/tabRecord';
import type { SessionHandle } from '../session/useSession';
import { LONGEST_ANSWER_MS } from '../transcription/assemblyai';
import { type Transcript, useTranscript } from '../transcription/useTranscript';
import { QuestionPlayer } from '../voice/QuestionPlayer';
import { useQuestionVoice } from '../voice/useQuestionVoice';
import { Consent } from './Consent';
import { readOwnName } from './Setup';
import './Interview.css';

/** What a screen of the interview is given. */
export interface LiveScreen {
  readonly state: LiveState;
  readonly questionCount: number;
  readonly session: SessionHandle;
}

/** The same, once the session is known to be open. */
export type OpenScreen = LiveScreen & { readonly secret: string };

/**
 * Whether "um" and "uh" are counted. Nobody has shown yet that the transcriber writes them down, and a
 * count of none would be untrue if it does not. `docs/handover/unit-7-2026-12-25.md` says how to find out.
 */
const COUNTS_FILLERS = false;
/** A timer can fire a little early, and the last words take a moment. */
const TIMER_SLACK_MS = 1_000;
const GOING_ON = { isDone: false, isTimeUp: false, isNoted: false };
const NO_PARTS: readonly AskedPart[] = [];

/** What the line below the question says while the person answers. */
const PHASES: Readonly<Record<Transcript['phase'], string>> = {
  idle: '',
  starting: 'Turning the microphone on. Your browser may ask you to allow it.',
  listening: 'Listening.',
  reconnecting: 'The connection dropped. Connecting again, and you can go on speaking.',
  ending: 'Waiting for your last words.',
  over: 'Saving your answer.',
};
const CONNECTING = 'Connecting. You can speak already.';
const NOTHING_HEARD = 'momus heard no words. You can answer again, or type your answer.';
const NOT_SAVED = 'Your answer is not saved yet.';
const TIME_UP = 'Your three minutes are up.';
const NO_TRANSCRIBER =
  'momus cannot turn speech into text at the moment. You can type your answer.';

/**
 * The screen where a question is asked and answered: the voice asks, the person answers out loud, and
 * at most two nudges are shown meanwhile. An answer ends with "Done" or after three minutes.
 *
 * It calls the backend, so it never holds the camera or what it counted: `OnDevice.tsx` does.
 *
 * @param props.state - The question in hand, which is at `asking` or `answering`.
 * @param props.questionCount - How many questions the interview has.
 * @param props.session - What can be done with the session.
 */
export function Interview(props: LiveScreen): ReactElement {
  return <Agreed {...props}>{(secret) => <Asked {...props} secret={secret} />}</Agreed>;
}

/**
 * Shows a screen of the interview once the person has said yes to the microphone, and asks again when
 * a reload has forgotten that yes. It also reads back what the tab has lost of the answers so far.
 *
 * @param props.children - Draws the screen, given the secret of the session.
 */
export function Agreed({
  children,
  ...screen
}: LiveScreen & { readonly children: (secret: string) => ReactNode }): ReactElement {
  const { status } = screen.session;
  return status.name === 'open' ? (
    <Gate {...screen} secret={status.secret}>
      {children}
    </Gate>
  ) : (
    <main className="page" />
  );
}

/**
 * The part of `Agreed` that has an open session.
 *
 * @param props.children - Draws the screen, given the secret of the session.
 */
function Gate({
  children,
  ...screen
}: OpenScreen & { readonly children: (secret: string) => ReactNode }): ReactElement {
  const { secret, state } = screen;
  const { answers, isEnding } = useTabRecord(secret);
  const questions = useQuery(api.questions.list, { secret });
  const [place, setPlace] = useState<'told' | 'consent' | 'sample' | 'agreed'>(() =>
    readConsent().microphone ? 'agreed' : 'told',
  );
  useFocusOnHeading(place);

  const isPast = (order: number): boolean =>
    order < state.question || (order === state.question && !isEnding && isAnswered(state));
  const lost = (questions ?? []).filter(
    ({ order }) => isPast(order) && !answers.some(({ question }) => question === order),
  );

  return (
    <>
      {lost.map(({ order, text }) => (
        <Recall key={order} secret={secret} question={order} text={text} />
      ))}
      {place === 'agreed' && children(secret)}
      {place === 'told' && <AskAgain {...screen} onGoOn={() => setPlace('consent')} />}
      {place === 'consent' && (
        <Consent
          busy={screen.session.busy}
          onAgree={() => setPlace('agreed')}
          onRefuse={() => setPlace('sample')}
        />
      )}
      {place === 'sample' && <SampleInterview onLeave={() => setPlace('told')} />}
    </>
  );
}

/**
 * Reads one answer back from the backend into the tab, and draws nothing.
 *
 * @param props.question - The place of the question.
 * @param props.text - The question.
 */
function Recall({
  secret,
  question,
  text,
}: {
  secret: string;
  question: number;
  text: string;
}): null {
  const kept = useQuery(api.answers.get, { secret, question });

  useEffect(() => {
    if (kept) {
      const { transcript, feedback } = kept;
      keepAnswer(secret, {
        ...{ question, text, transcript, feedback },
        ...{ delivery: null, isTimeUp: false },
      });
    }
  }, [kept, secret, question, text]);
  return null;
}

/**
 * What a person sees after a reload in the middle of the interview, before anything is opened.
 *
 * @param props.onGoOn - Called when the person wants to be asked for consent again.
 */
function AskAgain({
  secret,
  state,
  questionCount,
  session,
  onGoOn,
}: OpenScreen & { readonly onGoOn: () => void }): ReactElement {
  const end = useEnding({ secret, state, session });
  const [ownName, setOwnName] = useState('');
  const id = useId();

  const goOn = (event: FormEvent): void => {
    event.preventDefault();
    noteInTab(secret, { ownName });
    onGoOn();
  };

  return (
    <main className="page interview">
      <h1>Interview</h1>
      <Progress state={state} questionCount={questionCount} />
      <p className="lead">
        This page was loaded again, so momus asks you again before it opens the microphone or the
        camera.
      </p>
      <p>
        The interview is still here.
        {state.step === 'answering' && ' What you had said to this question is lost.'}
      </p>
      <form onSubmit={goOn}>
        <div className="interview-field">
          <label htmlFor={`${id}-name`}>Your name, if you gave it before</label>
          <input
            id={`${id}-name`}
            type="text"
            autoComplete="off"
            aria-describedby={`${id}-hint`}
            value={ownName}
            onChange={(event) => setOwnName(event.target.value)}
          />
          <p id={`${id}-hint`} className="interview-hint">
            momus has forgotten it. It stays in this tab, and momus uses it to take your name out of
            your text.
          </p>
        </div>
        <div className="actions">
          <button type="submit" disabled={session.busy}>
            Go on
          </button>
          <button type="button" disabled={session.busy} onClick={end}>
            Stop the interview
          </button>
        </div>
      </form>
    </main>
  );
}

/**
 * One question, from the camera check to the end of the answer.
 *
 * @param props.secret - The secret of the session.
 */
function Asked({ secret, state, questionCount, session }: OpenScreen): ReactElement {
  const order = state.question;
  const { interview, checkedUnder, wantsNudges, isEnding, ...record } = useTabRecord(secret);
  const ownName = readOwnName(secret) || record.ownName || undefined;
  const question =
    useQuery(api.questions.list, { secret })?.find((each) => each.order === order) ?? null;
  const save = useMutation(api.answers.save);
  const move = useMutation(api.sessions.move);
  const end = useEnding({ secret, state, session });

  const transcript = useTranscript();
  const { phase, words, typed } = transcript;
  const problem = transcript.problem && sayPlainly(transcript.problem, NO_TRANSCRIBER);
  /** How the answer ended: by the person or by the clock. */
  const ending = useRef(GOING_ON);
  const isHere = useRef(true);
  const [hasBegun, setHasBegun] = useState(false);
  /** When the answer started. The three minutes of the transcriber count from there. */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [isTimeUp, setIsTimeUp] = useState(false);

  const needsCheck = readConsent().camera && checkedUnder !== readConsent();
  const isBefore = phase === 'idle' && !needsCheck && !isEnding;
  const isOver = phase === 'over' && !isEnding;
  const isLive = phase !== 'idle' && phase !== 'over' && !isEnding;
  const isHeard = phase === 'listening' || phase === 'reconnecting';
  const hasWords = words.length > 0;
  const needsTyping = isOver && (problem !== null || !hasWords);
  const hasFailed = isOver && !session.busy && session.failure !== null;

  const isAsking = state.step === 'asking' && isBefore && !hasBegun;
  const voice = useQuestionVoice(question, isAsking);
  const asks = question?.asks ?? NO_PARTS;
  const { nudge, setOn, account } = useNudges({
    heard: transcript,
    question: { text: question?.text ?? '', asks },
    newJudge: useBackendJudge({
      ...{ secret, question: order, asks, ownName },
      readRedacted: transcript.readRedacted,
    }),
  });
  useLayoutEffect(() => setOn(wantsNudges), [setOn, wantsNudges]);
  // The button that was pressed goes away with each of these, and the focus would be lost with it.
  useFocusOnHeading(
    needsCheck ? 'check' : needsTyping ? 'typing' : phase === 'idle' ? 'question' : 'answer',
  );

  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const begin = async (): Promise<void> => {
    // The question is not asked any more, so the voice stops before anything below is done.
    setHasBegun(true);
    ending.current = GOING_ON;
    setStartedAt(null);
    setIsTimeUp(false);
    let isOpen = state.step === 'answering';
    if (!isOpen) {
      await session.attempt(async () => {
        await move({ secret, to: { ...state, step: 'answering' } });
        isOpen = true;
      });
    }
    // Once this screen is gone, nobody would close the microphone again.
    if (isOpen && isHere.current) {
      await transcript.start(secret);
      setStartedAt(performance.now());
    }
  };

  const finish = (): void => {
    ending.current = { ...GOING_ON, isDone: true };
    void transcript.finish();
  };

  const submit = (): Promise<void> =>
    session.attempt(async () => {
      const kept = transcript.readRedacted(ownName);
      keepAnswer(secret, {
        question: order,
        text: question?.text ?? '',
        transcript: kept,
        delivery: measureDelivery({
          words,
          specifics: 'notChecked',
          countFillers: COUNTS_FILLERS,
        }),
        feedback: null,
        isTimeUp: ending.current.isTimeUp,
      });
      await save({
        ...{ secret, question: order, transcript: kept },
        nudges: account.shown.map(({ kind, shownAtMs }) => ({ kind, shownAtMs })),
      });
      await move({ secret, to: { ...state, step: 'reviewing' } });
    });

  const stop = (): void => {
    noteInTab(secret, { isEnding: true });
    void transcript.finish();
    void end();
  };

  // The transcriber ends an answer after three minutes without saying why.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of the listening matters.
  useLayoutEffect(() => {
    const { isDone, isNoted } = ending.current;
    if ((phase === 'ending' || phase === 'over') && !isNoted) {
      const lasted = startedAt === null ? 0 : performance.now() - startedAt;
      const isUp = !isDone && lasted >= LONGEST_ANSWER_MS - TIMER_SLACK_MS;
      ending.current = { isDone, isTimeUp: isUp, isNoted: true };
      setIsTimeUp(isUp);
    }
  }, [phase]);

  // An answer that was heard to its end needs nothing more from the person.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of an answer matters.
  useEffect(() => {
    if (isOver && !needsTyping) {
      void submit();
    }
  }, [phase]);

  return (
    <main className="page interview">
      <h1>Interview</h1>
      <Progress state={state} questionCount={questionCount} />
      {needsCheck ? (
        <p className="lead">
          Check your camera before the question. You can also go on without it.
        </p>
      ) : question ? (
        <QuestionPlayer text={question.text} voice={voice} isAsking={isAsking} />
      ) : (
        <p className="lead" role="status">
          Loading the question.
        </p>
      )}
      <CameraWatch
        interview={interview}
        question={order}
        step={
          needsCheck
            ? 'check'
            : isEnding || isOver || phase === 'ending'
              ? 'after'
              : isHeard
                ? 'answering'
                : 'asking'
        }
      />
      {isLive && <Nudge nudge={nudge} />}
      {isLive && (
        <div className="interview-line">
          <p role="status">
            {phase === 'starting' && startedAt !== null ? CONNECTING : PHASES[phase]}
          </p>
          {startedAt !== null && phase !== 'ending' && <TimeLeft startedAt={startedAt} />}
        </div>
      )}
      {isLive && hasWords && (
        <section className="interview-words" aria-label="What momus has heard">
          <p>{words.map(({ text }) => text).join(' ')}</p>
        </section>
      )}
      {isOver && (
        <p className="interview-said" role="status">
          {isTimeUp && `${TIME_UP} `}
          {needsTyping ? (problem ?? NOTHING_HEARD) : hasFailed ? NOT_SAVED : PHASES.over}
        </p>
      )}
      {needsTyping && (
        <TypedAnswer
          heard={words.map(({ text }) => text).join(' ')}
          typed={typed}
          onType={transcript.type}
        />
      )}
      {isEnding && (
        <p className="interview-said" role="status">
          Stopping the interview.
        </p>
      )}
      {!isEnding && (
        <div className="actions">
          {needsCheck && (
            <button
              type="button"
              onClick={() => noteInTab(secret, { checkedUnder: readConsent() })}
            >
              Go on to the question
            </button>
          )}
          {isBefore && (
            <button type="button" disabled={session.busy || !question} onClick={begin}>
              Start my answer
            </button>
          )}
          {isLive && (
            <button type="button" disabled={phase === 'ending'} onClick={finish}>
              Done
            </button>
          )}
          {(needsTyping || hasFailed) && (
            <button type="button" disabled={session.busy} onClick={submit}>
              {hasWords || typed.trim() !== '' ? 'Go on to the review' : 'Go on without an answer'}
            </button>
          )}
          {needsTyping && !hasWords && (
            <button type="button" disabled={session.busy} onClick={begin}>
              Answer again
            </button>
          )}
        </div>
      )}
      {isBefore && (
        <p className="interview-hint">
          You have up to three minutes. Press “Done” when you have finished. A silence does not end
          your answer.
        </p>
      )}
      {(isBefore || isLive) && (
        <NudgeSwitch
          isOn={wantsNudges}
          onChange={(isOn) => noteInTab(secret, { wantsNudges: isOn })}
        />
      )}
      {!isEnding && (
        <div className="interview-stop">
          <button type="button" disabled={session.busy} onClick={stop}>
            Stop the interview
          </button>
        </div>
      )}
    </main>
  );
}

/**
 * Says which question of the interview is in hand.
 *
 * @param props.state - The question.
 * @param props.questionCount - How many there are.
 */
export function Progress({
  state,
  questionCount,
}: Pick<LiveScreen, 'state' | 'questionCount'>): ReactElement {
  return (
    <p className="progress">
      Question {state.question + 1} of {questionCount}
    </p>
  );
}

/**
 * Counts down the time that is left for an answer.
 *
 * @param props.startedAt - When it started, by `performance.now()`.
 */
function TimeLeft({ startedAt }: { startedAt: number }): ReactElement {
  const [now, setNow] = useState(() => performance.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.ceil((LONGEST_ANSWER_MS - (now - startedAt)) / 1000));
  return (
    <p className="interview-time">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left
    </p>
  );
}

/**
 * The box for what could not be heard.
 *
 * @param props.heard - The words that were heard, which stay in front of what is typed.
 * @param props.typed - What is in the box.
 * @param props.onType - Told what the person types.
 */
function TypedAnswer({
  heard,
  typed,
  onType,
}: {
  heard: string;
  typed: string;
  onType: (text: string) => void;
}): ReactElement {
  const id = useId();

  return (
    <div className="interview-field">
      {heard !== '' && (
        <section aria-label="What momus has heard">
          <p className="interview-heard">{heard}</p>
        </section>
      )}
      <label htmlFor={id}>{heard === '' ? 'Your answer' : 'The rest of your answer'}</label>
      <textarea id={id} rows={6} value={typed} onChange={(event) => onType(event.target.value)} />
    </div>
  );
}

/**
 * Takes the interview to its end from wherever it is, one allowed step after the other. The last screen
 * then deletes it. When a step fails, the person is told and the interview is where it got to.
 *
 * @param screen - The question in hand and its session.
 * @returns A function that does it. It never rejects.
 */
export function useEnding({
  secret,
  state,
  session,
}: Pick<OpenScreen, 'secret' | 'state' | 'session'>): () => Promise<void> {
  const move = useMutation(api.sessions.move);

  return () =>
    session.attempt(async () => {
      noteInTab(secret, { isEnding: true });
      try {
        const steps = ['asking', 'answering', 'reviewing', 'done'] as const;
        for (const step of steps.slice(steps.indexOf(state.step) + 1)) {
          await move({ secret, to: { ...state, step } });
        }
        await move({ secret, to: { stage: 'finished' } });
      } catch (error) {
        noteInTab(secret, { isEnding: false });
        throw error;
      }
    });
}

/**
 * Moves the focus to the heading when a screen shows something else in its own place, as `App.tsx` does
 * between screens. What is shown first is left alone.
 *
 * @param shown - The name of what is shown.
 */
export function useFocusOnHeading(shown: string): void {
  const last = useRef(shown);

  useEffect(() => {
    if (last.current === shown) {
      return;
    }
    last.current = shown;
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [shown]);
}

/**
 * Keeps a sentence of the backend from the person when it names a setting or a service as the code
 * does. Such a sentence is written for whoever runs momus.
 *
 * @param sentence - The sentence.
 * @param instead - What the person is told in its place.
 */
export function sayPlainly(sentence: string, instead: string): string {
  return /[a-z0-9]_[a-z0-9]/i.test(sentence) ? instead : sentence;
}

/**
 * Tells whether the question in hand has had its answer.
 *
 * @param state - The question.
 */
function isAnswered({ step }: LiveState): boolean {
  return step === 'reviewing' || step === 'done';
}
