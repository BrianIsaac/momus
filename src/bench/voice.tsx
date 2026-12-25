import { ConvexProvider, ConvexReactClient, useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactElement, StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../convex/_generated/api';
import post from '../../tests/fixtures/jobPosts/01-data-engineer.json';
import { type PageEnv, readConvexUrl } from '../config';
import { Consent } from '../screens/Consent';
import { readConsent } from '../session/consent';
import { QuestionPlayer } from '../voice/QuestionPlayer';
import { type QuestionVoice, useQuestionVoice } from '../voice/useQuestionVoice';
import '../styles.css';

/** A question as the backend lists it, as far as its voice goes. */
interface Voiced {
  readonly order: number;
  readonly text: string;
  readonly voice: 'waiting' | 'making' | 'ready' | 'failed';
  readonly voiceUrl: string | null;
}

/** When the voice of each made-up question ends, in milliseconds, and whether there is a file then. */
const MADE_UP: readonly { readonly endsAt: number; readonly isMade: boolean }[] = [
  { endsAt: 1000, isMade: true },
  { endsAt: 2000, isMade: true },
  { endsAt: 3000, isMade: false },
  { endsAt: 6000, isMade: true },
  // This one never ends, so it is cut off, as the backend does.
  { endsAt: 60_000, isMade: false },
  { endsAt: 9000, isMade: true },
];

/** The element of the bench page that says where the made-up sound is. Nothing plays it there. */
export const MADE_UP_SOUND = 'made-up-sound';

const NOT_OURS = 'The backend did not reply as it should.';

/**
 * The bench page of the voice: six questions, when each has its voice, and the player.
 *
 * @param props.problem - Why there is no backend to ask, or null when there is one.
 */
export function VoiceBench({ problem }: { problem: string | null }): ReactElement {
  const [place, setPlace] = useState<'choice' | 'made up' | 'consent' | 'real'>('choice');

  if (place === 'made up') {
    return <MadeUp onEnd={() => setPlace('choice')} />;
  }
  if (place === 'consent') {
    return (
      <Consent busy={false} onAgree={() => setPlace('real')} onRefuse={() => setPlace('choice')} />
    );
  }
  if (place === 'real') {
    return <Real onEnd={() => setPlace('choice')} onNoYes={() => setPlace('consent')} />;
  }
  return (
    <main className="page">
      <h1>Voice</h1>
      <p className="lead">Six questions, and the voice of each.</p>
      <div className="actions">
        <button type="button" onClick={() => setPlace('made up')}>
          Use made-up voices
        </button>
        <button type="button" disabled={problem !== null} onClick={() => setPlace('consent')}>
          Use the real service
        </button>
      </div>
      <p className="notice">
        {problem ?? 'The real service is paid for, up to the cap that is set.'}
      </p>
    </main>
  );
}

/**
 * Plays the part of the backend. Nothing leaves the page.
 *
 * @param props.onEnd - Called when the person ends the interview.
 */
function MadeUp({ onEnd }: { onEnd: () => void }): ReactElement {
  const [passedMs, setPassedMs] = useState(0);
  const [file] = useState(
    () => document.querySelector<HTMLAudioElement>(`#${MADE_UP_SOUND}`)?.src ?? null,
  );

  useEffect(() => {
    const timers = MADE_UP.map(({ endsAt }) => setTimeout(() => setPassedMs(endsAt), endsAt));
    return () => timers.forEach(clearTimeout);
  }, []);

  const questions = MADE_UP.map(({ endsAt, isMade }, order): Voiced => {
    const isReady = isMade && passedMs >= endsAt;
    return {
      order,
      text: post.kept[order]?.text ?? '',
      voice: passedMs < endsAt ? 'making' : isMade ? 'ready' : 'failed',
      voiceUrl: isReady ? file : null,
    };
  });
  return <Trial questions={questions} onEnd={onEnd} />;
}

/**
 * Has the backend write the questions of a made-up job post and voice them, in a session that is
 * deleted at the end.
 *
 * @param props.onEnd - Called when the person ends the interview.
 * @param props.onNoYes - Called in place of starting a session when there is no yes to the microphone.
 */
function Real({ onEnd, onNoYes }: { onEnd: () => void; onNoYes: () => void }): ReactElement {
  const startSession = useAction(api.sessions.start);
  const writeQuestions = useAction(api.prepare.writeQuestions);
  const endSession = useMutation(api.retention.end);
  const [secret, setSecret] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const questions = useQuery(api.questions.list, secret === null ? 'skip' : { secret });

  const isWriting = isBusy || (secret !== null && questions === undefined);

  const leave = async (left: string | null): Promise<void> => {
    if (left !== null) {
      // A session that cannot be deleted now is swept when its two hours are up.
      await endSession({ secret: left }).catch(() => {});
    }
  };
  const begin = async (): Promise<void> => {
    const { microphone } = readConsent();
    if (!microphone) {
      onNoYes();
      return;
    }
    setIsBusy(true);
    setFailure(null);
    let made: string | null = null;
    try {
      made = await startSession({ microphone });
      const { company, notes } = post;
      await writeQuestions({ secret: made, company, round: 'manager', post: post.post, notes });
      setSecret(made);
    } catch (error) {
      const isSentence = error instanceof ConvexError && typeof error.data === 'string';
      setFailure(isSentence ? error.data : NOT_OURS);
      await leave(made);
    } finally {
      setIsBusy(false);
    }
  };

  if (questions && questions.length > 0) {
    return (
      <Trial
        questions={questions}
        onEnd={() => {
          void leave(secret);
          onEnd();
        }}
      />
    );
  }
  return (
    <main className="page">
      <h1>Voice</h1>
      <p className="lead" role="status">
        {isWriting ? 'Writing the questions.' : 'A made-up job post is ready.'}
      </p>
      <div className="actions">
        <button type="button" disabled={isWriting} onClick={begin}>
          Write and voice the questions
        </button>
        <button type="button" disabled={isWriting} onClick={onEnd}>
          Back
        </button>
      </div>
      {failure !== null && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
    </main>
  );
}

/**
 * Shows when each voice is there, and asks the questions one at a time.
 *
 * @param props.questions - The questions, as the backend lists them.
 * @param props.onEnd - Called when the person ends the interview.
 */
function Trial({
  questions,
  onEnd,
}: {
  questions: readonly Voiced[];
  onEnd: () => void;
}): ReactElement {
  const [asked, setAsked] = useState<number | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const question = questions.find(({ order }) => order === asked) ?? null;
  const voice = useQuestionVoice(question, isAsking);
  const seconds = useSeconds(questions);

  const ask = (order: number): void => {
    setAsked(order);
    setIsAsking(true);
  };

  return (
    <main className="page">
      <h1>Voice</h1>
      {question && <QuestionPlayer text={question.text} voice={voice} isAsking={isAsking} />}
      <p className="progress">{describeVoice(question, voice, isAsking)}</p>
      <div className="actions">
        <button type="button" disabled={!isAsking} onClick={() => setIsAsking(false)}>
          Start answering
        </button>
        <button type="button" onClick={onEnd}>
          End the interview
        </button>
      </div>
      <ol className="notice" style={{ listStyle: 'none', paddingLeft: 0 }}>
        {questions.map(({ order, voice: state }) => (
          <li
            key={order}
            style={{
              display: 'flex',
              gap: '1rem',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0.375rem 0',
            }}
          >
            <span>
              Question {order + 1}: {describeWait(state, seconds[order])}
            </span>
            <button type="button" style={{ flex: 'none' }} onClick={() => ask(order)}>
              Ask it
            </button>
          </li>
        ))}
      </ol>
    </main>
  );
}

/**
 * Notes how long after the questions were first listed the voice of each was made or given up.
 *
 * @param questions - The questions.
 * @returns Seconds by the place of the question, for those that have come to an end.
 */
function useSeconds(questions: readonly Voiced[]): Readonly<Record<number, number>> {
  const from = useRef<number | null>(null);
  const [seconds, setSeconds] = useState<Readonly<Record<number, number>>>({});

  useEffect(() => {
    const now = performance.now();
    from.current ??= now;
    const passed = (now - from.current) / 1000;
    setSeconds((known) => {
      const ended = questions.filter(
        ({ order, voice }) => (voice === 'ready' || voice === 'failed') && !(order in known),
      );
      return ended.length === 0
        ? known
        : { ...known, ...Object.fromEntries(ended.map(({ order }) => [order, passed])) };
    });
  }, [questions]);

  return seconds;
}

/**
 * Says how far the voice of a question has got.
 *
 * @param state - What the backend says.
 * @param seconds - How long it took, once it has come to an end.
 */
function describeWait(state: Voiced['voice'], seconds: number | undefined): string {
  if (state === 'waiting') {
    return 'no voice was asked for.';
  }
  if (state === 'making') {
    return 'the voice is being made.';
  }
  return `${state === 'ready' ? 'ready' : 'no voice'} after ${(seconds ?? 0).toFixed(1)} s.`;
}

/**
 * Says what is heard.
 *
 * @param question - The question on the screen, if any.
 * @param voice - Its voice.
 * @param isAsking - Whether it is being asked.
 */
function describeVoice(
  question: Voiced | null,
  { state }: QuestionVoice,
  isAsking: boolean,
): string {
  if (!question) {
    return 'Ask a question below.';
  }
  if (!isAsking) {
    return 'The person is answering. Nothing is heard.';
  }
  if (state.name === 'speaking') {
    return state.source === 'file' ? 'The file is heard.' : 'The browser is heard.';
  }
  return state.name === 'beginning' ? 'The voice is about to begin.' : 'Nothing is heard.';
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
          <VoiceBench problem={null} />
        </ConvexProvider>
      </StrictMode>,
    );
  } catch (error) {
    root.render(
      <StrictMode>
        <VoiceBench problem={error instanceof Error ? error.message : String(error)} />
      </StrictMode>,
    );
  }
}

const container = document.getElementById('root');
if (container) {
  drawBench(container, import.meta.env);
}
