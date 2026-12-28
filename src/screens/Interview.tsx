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
import { sayPlainly } from '../session/failures';
import { CameraWatch } from '../session/OnDevice';
import {
  type KeptAnswer,
  keepAnswer,
  keepFeedback,
  noteInTab,
  noteSpoken,
  readSpoken,
  useTabRecord,
} from '../session/tabRecord';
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
 * count of none would be untrue if it does not. Reading a known number of them aloud would show it.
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
/** What is said when a press did not do what it was for, while the answer is still in hand. */
const STUCK = {
  review: 'momus could not go on to the review yet.',
  stop: 'momus could not stop the interview yet. Your answer is still here.',
} as const;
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
    <main className="page sides plain" />
  );
}

/**
 * The part of `Agreed` that has an open session.
 *
 * A question that is at `answering` as this comes up was being answered when the page was loaded again.
 * If words were heard, they are lost, unless they were saved and only the step after that had failed.
 * Past the answer it says only whether one is saved. That is read for as long as this asks again, because
 * a stop that fails on its way leaves the person here with the next screen.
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
  const [wasAnswering] = useState(state.step === 'answering');
  const begun = useQuery(
    api.answers.get,
    wasAnswering || place !== 'agreed' ? { secret, question: state.question } : 'skip',
  );
  const [wasSpoken] = useState(readSpoken);
  const isLost = wasAnswering && wasSpoken;
  const said = begun && (begun.transcript !== '' ? 'saved' : isLost ? 'lost' : 'none');
  useFocusOnHeading(place);
  useEffect(() => {
    if (state.step !== 'answering') {
      noteSpoken(false);
    }
  }, [state.step]);

  const isGiven = !isEnding && (isAnswered(state) || said === 'saved');
  const given = (questions ?? [])
    .filter(({ order }) => order < state.question || (order === state.question && isGiven))
    .map((each) => ({ ...each, answer: answers.find(({ question }) => question === each.order) }));

  return (
    <>
      {given.map(({ order, text, answer }) =>
        answer?.feedback ? null : (
          <Recall key={order} {...{ secret, text }} question={order} isMissing={!answer} />
        ),
      )}
      {place === 'agreed' && children(secret)}
      {place === 'told' && (
        <AskAgain {...screen} said={said ?? null} onGoOn={() => setPlace('consent')} />
      )}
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
 * Reads one answer back from the backend into the tab, with its review whenever that comes. It draws
 * nothing.
 *
 * @param props.question - The place of the question.
 * @param props.text - The question.
 * @param props.isMissing - Whether the tab has nothing of the answer.
 */
function Recall({
  secret,
  question,
  text,
  isMissing,
}: {
  secret: string;
  question: number;
  text: string;
  isMissing: boolean;
}): null {
  const kept = useQuery(api.answers.get, { secret, question });

  useEffect(() => {
    if (kept && isMissing) {
      const { transcript, feedback } = kept;
      keepAnswer(secret, {
        ...{ question, text, transcript, feedback },
        ...{ delivery: null, isTimeUp: false, isSaved: true },
      });
    } else if (kept?.feedback) {
      keepFeedback(secret, question, kept.feedback);
    }
  }, [kept, isMissing, secret, question, text]);
  return null;
}

/**
 * What a person sees after a reload in the middle of the interview, before anything is opened. A name
 * that is given here is kept until another one is given, also when the box is left empty.
 *
 * @param props.said - What became of the answer to the question in hand: whether it was saved, and if
 *   not, whether words of it were heard. Null when none has been started.
 * @param props.onGoOn - Called when the person wants to be asked for consent again.
 */
function AskAgain({
  secret,
  state,
  questionCount,
  session,
  said,
  onGoOn,
}: OpenScreen & {
  readonly said: 'lost' | 'saved' | 'none' | null;
  readonly onGoOn: () => void;
}): ReactElement {
  const end = useEnding({ secret, state, session });
  const noted = useTabRecord(secret).ownName;
  const [ownName, setOwnName] = useState(noted);
  const id = useId();

  const noteName = (): void => {
    if (ownName.trim() !== '') {
      noteInTab(secret, { ownName });
    }
  };
  const goOn = (event: FormEvent): void => {
    event.preventDefault();
    noteName();
    onGoOn();
  };
  const stop = (): void => {
    noteName();
    void end();
  };

  return (
    <main className="page sides again">
      <form onSubmit={goOn}>
        <div className="wall">
          <h1>Interview</h1>
          <Progress state={state} questionCount={questionCount} />
          <p className="lead">
            This page was loaded again, so momus asks you again before it opens the microphone or
            the camera.
          </p>
          <p>
            The interview is still here.
            {said === 'lost' && ' What you had said to this question is lost.'}
            {said === 'saved' && ' Your answer to this question is saved.'}
            {said === 'none' && ' No answer to this question is saved.'}
          </p>
        </div>
        <div className="table interview-field">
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
            {noted === ''
              ? 'momus has forgotten it. It stays in this tab, and momus uses it to take your name out of your text.'
              : 'momus has noted the name you gave here. It stays in this tab, and momus uses it to take your name out of your text, also when you leave the box empty.'}
          </p>
        </div>
        <div className="foot">
          <div className="actions">
            <button type="submit" disabled={session.busy}>
              Go on
            </button>
            <button type="button" disabled={session.busy} onClick={stop}>
              Stop the interview
            </button>
          </div>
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
  const { interview, checkedUnder, wantsNudges, isEnding, answers, ...record } =
    useTabRecord(secret);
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
  /** The words of this answer that the backend has, so that they are not sent twice. */
  const saved = useRef<string | null>(null);
  /** What the last press was for, if it could not be done. */
  const [stuck, setStuck] = useState<keyof typeof STUCK | null>(null);
  const [wantsStop, setWantsStop] = useState(false);

  const needsCheck = readConsent().camera && checkedUnder !== readConsent();
  const isBefore = phase === 'idle' && !needsCheck && !isEnding;
  const isOver = phase === 'over' && !isEnding;
  const isLive = phase !== 'idle' && phase !== 'over' && !isEnding;
  const isHeard = phase === 'listening' || phase === 'reconnecting';
  /** Whether there is a place for the person's own picture, which stands beside the question. */
  const showsCamera = readConsent().camera && (needsCheck || isBefore || isLive);
  const hasWords = words.length > 0;
  const needsTyping = isOver && (problem !== null || !hasWords);
  const hasAnswer = hasWords || typed.trim() !== '';
  /** Whether an answer to this question was saved before the page was loaded again. */
  const wasSaved = isBefore && answers.some((each) => each.question === order);

  const isAsking = state.step === 'asking' && isBefore && !hasBegun;
  const voice = useQuestionVoice(question, isAsking);
  const asks = question?.asks ?? NO_PARTS;
  const cameraReminders = readConsent().cameraReminders === true;
  const { nudge, setOn, account, opportunity } = useNudges({
    cameraReminders,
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

  useEffect(() => {
    if (hasWords) {
      noteSpoken(true);
    }
  }, [hasWords]);

  const begin = async (): Promise<void> => {
    // The question is not asked any more, so the voice stops before anything below is done.
    setHasBegun(true);
    noteSpoken(false);
    ending.current = GOING_ON;
    setStuck(null);
    setStartedAt(null);
    setIsTimeUp(false);
    let isOpen = state.step === 'answering';
    if (!isOpen) {
      await session.attempt(async () => {
        await move({ secret, to: { ...state, step: 'answering' } });
        isOpen = true;
      });
    }
    if (!isOpen) {
      // The question is still being asked, so it can be heard again.
      setHasBegun(false);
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

  /** Puts together what the tab keeps of the answer that has just ended. */
  const readAnswer = (): KeptAnswer => {
    const kept = transcript.readRedacted(ownName);
    return {
      question: order,
      text: question?.text ?? '',
      transcript: kept,
      delivery: measureDelivery({ words, specifics: 'notChecked', countFillers: COUNTS_FILLERS }),
      feedback: null,
      isTimeUp: ending.current.isTimeUp,
      isSaved: saved.current === kept,
    };
  };

  const goOn = async (): Promise<void> => {
    await move({ secret, to: { ...state, step: 'reviewing' } });
  };

  const submit = (): Promise<void> =>
    session.attempt(async () => {
      try {
        const answer = readAnswer();
        keepAnswer(secret, answer);
        if (!answer.isSaved) {
          await save({
            ...{ secret, question: order, transcript: answer.transcript },
            nudges: account.shown.map(({ kind, shownAtMs }) => ({ kind, shownAtMs })),
          });
          saved.current = answer.transcript;
          keepAnswer(secret, { ...answer, isSaved: true });
        }
        await goOn();
      } catch (error) {
        setStuck('review');
        throw error;
      }
    });

  const stop = (): void => {
    noteInTab(secret, { isEnding: true });
    ending.current = { ...ending.current, isDone: true };
    setWantsStop(true);
    void transcript.finish();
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

  // The microphone is closed by now. The last words are waited for, so that a step that fails loses none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the press and the last words matter.
  useEffect(() => {
    if (wantsStop && (phase === 'idle' || phase === 'over')) {
      setWantsStop(false);
      // It is seen only if the interview does not end.
      setStuck('stop');
      void end(phase === 'over' ? readAnswer() : null);
    }
  }, [wantsStop, phase]);

  return (
    <main className={showsCamera ? 'page sides interview interview-seen' : 'page sides interview'}>
      <div className="wall">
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
      </div>
      <CameraWatch
        reminders={cameraReminders && wantsNudges && phase === 'listening'}
        opportunityAt={opportunity?.at ?? null}
        answerAgeMs={opportunity?.ageMs ?? 0}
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
      <div className="table">
        {isBefore && (
          <p className="interview-hint">
            You have up to three minutes. Press “Done” when you have finished. A silence does not
            end your answer.
          </p>
        )}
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
            {stuck && hasAnswer
              ? STUCK[stuck]
              : needsTyping
                ? (problem ?? NOTHING_HEARD)
                : PHASES.over}
          </p>
        )}
        {needsTyping && (
          <TypedAnswer
            heard={words.map(({ text }) => text).join(' ')}
            typed={typed}
            onType={transcript.type}
          />
        )}
        {wasSaved && (
          <p className="interview-said">
            Your answer to this question is saved. You can go on to the review, or answer again.
          </p>
        )}
        {isEnding && (
          <p className="interview-said" role="status">
            Stopping the interview.
          </p>
        )}
      </div>
      <div className="foot">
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
            {wasSaved && (
              <button
                type="button"
                disabled={session.busy}
                onClick={() => void session.attempt(goOn)}
              >
                Go on to the review
              </button>
            )}
            {isBefore && (
              <button type="button" disabled={session.busy || !question} onClick={begin}>
                {wasSaved ? 'Answer again' : 'Start my answer'}
              </button>
            )}
            {isLive && (
              <button type="button" disabled={phase === 'ending'} onClick={finish}>
                Done
              </button>
            )}
            {(needsTyping || (isOver && stuck)) && (
              <button type="button" disabled={session.busy} onClick={submit}>
                {hasAnswer ? 'Go on to the review' : 'Go on without an answer'}
              </button>
            )}
            {needsTyping && !hasWords && (
              <button type="button" disabled={session.busy} onClick={begin}>
                Answer again
              </button>
            )}
          </div>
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
      </div>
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
 * @returns A function that does it. It never rejects. It is given the answer that goes with the
 *   interview, if there is one. When the interview gets past that answer but not to its end, the tab
 *   keeps the answer.
 */
export function useEnding({
  secret,
  state,
  session,
}: Pick<OpenScreen, 'secret' | 'state' | 'session'>): (
  inHand?: KeptAnswer | null,
) => Promise<void> {
  const move = useMutation(api.sessions.move);

  return (inHand = null) =>
    session.attempt(async () => {
      noteInTab(secret, { isEnding: true });
      let isPast = false;
      try {
        const steps = ['asking', 'answering', 'reviewing', 'done'] as const;
        for (const step of steps.slice(steps.indexOf(state.step) + 1)) {
          await move({ secret, to: { ...state, step } });
          isPast ||= step === 'reviewing';
        }
        await move({ secret, to: { stage: 'finished' } });
      } catch (error) {
        if (isPast && inHand && inHand.transcript !== '') {
          keepAnswer(secret, inHand);
        }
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
 * Tells whether the question in hand has had its answer.
 *
 * @param state - The question.
 */
function isAnswered({ step }: LiveState): boolean {
  return step === 'reviewing' || step === 'done';
}
