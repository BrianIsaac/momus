import { ConvexProvider, ConvexReactClient, useAction, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactElement, StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../convex/_generated/api';
import type { Word } from '../../shared/nudge/types';
import { type PageEnv, readConvexUrl } from '../config';
import { Consent } from '../screens/Consent';
import { readConsent } from '../session/consent';
import { type Transcript, useTranscript } from '../transcription/useTranscript';
import '../styles.css';

/** A word has to be on the screen this soon after it was said. */
const SOON_MS = 700;
/** The loudest that the meter shows. Speech close to a microphone is about as loud. */
const LOUD = 0.3;
const METER_MS = 100;

const PHASES: Readonly<Record<Transcript['phase'], string>> = {
  idle: 'Press "Start" and speak.',
  starting: 'Connecting. You can speak already.',
  listening: 'Listening.',
  reconnecting: 'The connection dropped. Connecting again; you can go on.',
  ending: 'Waiting for the last words.',
  over: 'The answer is over.',
};

/** The bench page: the consent screen first, and then live transcription on its own. */
export function TranscriptionBench(): ReactElement {
  const [agreed, setAgreed] = useState<boolean | null>(null);

  if (agreed === null) {
    return (
      <Consent busy={false} onAgree={() => setAgreed(true)} onRefuse={() => setAgreed(false)} />
    );
  }
  if (!agreed) {
    return (
      <main className="page">
        <h1>Transcription</h1>
        <p className="lead">Nothing is opened without a yes.</p>
        <div className="actions">
          <button type="button" onClick={() => setAgreed(null)}>
            Ask me again
          </button>
        </div>
      </main>
    );
  }
  return <Listener onNoYes={() => setAgreed(null)} />;
}

/**
 * Hears one answer after the other, each in a session of its own that is deleted afterwards.
 *
 * @param props.onNoYes - Told in place of starting a session when there is no yes to the microphone.
 */
function Listener({ onNoYes }: { onNoYes: () => void }): ReactElement {
  const startSession = useAction(api.sessions.start);
  const writeQuestions = useMutation(api.questions.writePlaceholders);
  const move = useMutation(api.sessions.move);
  const endSession = useMutation(api.retention.end);
  const transcript = useTranscript();
  const { phase, words, problem } = transcript;
  const [preparing, setPreparing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const secret = useRef<string | null>(null);
  const delays = useDelays(transcript);
  const isIdle = phase === 'idle' || phase === 'over';

  const leaveSession = async (): Promise<void> => {
    const left = secret.current;
    secret.current = null;
    if (left !== null) {
      // A session that cannot be deleted now is swept when its two hours are up.
      await endSession({ secret: left }).catch(() => {});
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of an answer matters.
  useEffect(() => {
    if (phase === 'over') {
      void leaveSession();
    }
  }, [phase]);

  const begin = async (): Promise<void> => {
    const { microphone } = readConsent();
    if (!microphone) {
      onNoYes();
      return;
    }
    setPreparing(true);
    setFailure(null);
    try {
      const made = await startSession({ microphone });
      secret.current = made;
      await writeQuestions({ secret: made });
      for (const step of ['asking', 'answering'] as const) {
        await move({ secret: made, to: { stage: 'live', question: 0, step } });
      }
      await transcript.start(made);
    } catch (error) {
      setFailure(
        error instanceof ConvexError && typeof error.data === 'string'
          ? error.data
          : 'The backend did not reply as it should.',
      );
      await leaveSession();
    } finally {
      setPreparing(false);
    }
  };

  return (
    <main className="page">
      <h1>Transcription</h1>
      <p className="lead" role="status">
        {PHASES[phase]}
      </p>
      <div className="actions">
        {isIdle ? (
          <button type="button" disabled={preparing} onClick={begin}>
            Start
          </button>
        ) : (
          <button type="button" disabled={phase === 'ending'} onClick={transcript.finish}>
            Done
          </button>
        )}
        {phase === 'over' && words.length > 0 && (
          <button type="button" onClick={() => saveAnswer(transcript)}>
            Save words and timings
          </button>
        )}
      </div>
      <Level transcript={transcript} />
      {(failure ?? problem) !== null && (
        <p className="notice" role="alert">
          {failure ?? problem}
        </p>
      )}
      {words.length > 0 && (
        <section aria-label="Words">
          <p className="notice">{describeWords(words, delays)}</p>
          <ol style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', padding: 0 }}>
            {words.map(({ text }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a word is known by its place alone.
              <li key={index} style={{ listStyle: 'none' }}>
                {text}{' '}
                <small style={{ display: 'block', color: 'var(--muted)' }}>
                  {Math.round(delays[index] ?? 0)} ms
                </small>
              </li>
            ))}
          </ol>
        </section>
      )}
      {phase === 'over' && <Ending transcript={transcript} />}
    </main>
  );
}

/**
 * What is left to do with an answer that is over: type what is missing, and see what may leave the
 * page.
 *
 * @param props.transcript - The answer.
 */
function Ending({ transcript }: { transcript: Transcript }): ReactElement {
  const { problem, typed, type } = transcript;
  return (
    <section aria-label="Afterwards">
      {problem !== null && (
        <label style={{ display: 'block' }}>
          Type your answer
          <textarea
            rows={4}
            value={typed}
            onChange={(event) => type(event.target.value)}
            style={{ boxSizing: 'border-box', display: 'block', width: '100%', font: 'inherit' }}
          />
        </label>
      )}
      <p className="notice">With names and contact details taken out where they were found:</p>
      <p>{transcript.readRedacted()}</p>
      <p className="notice">
        The file you save is not like that. It holds every word as it was heard, names included, so
        read it before you give it to anybody.
      </p>
    </section>
  );
}

/**
 * Shows how loud the voice is and how late the words are.
 *
 * @param props.transcript - The answer that is being heard.
 */
function Level({ transcript: { phase, readTiming } }: { transcript: Transcript }): ReactElement {
  const [timing, setTiming] = useState(readTiming);
  const isHeard = phase !== 'idle' && phase !== 'over';

  useEffect(() => {
    if (isHeard) {
      const timer = setInterval(() => setTiming(readTiming()), METER_MS);
      return () => clearInterval(timer);
    }
  }, [isHeard, readTiming]);

  return (
    <p className="progress">
      <label>
        Sound level <meter max={LOUD} value={isHeard ? timing.level : 0} />
      </label>{' '}
      {isHeard &&
        `${timing.level.toFixed(3)}, voice without words ${Math.round(timing.unheardMs)} ms`}
    </p>
  );
}

/**
 * Notes how long after it was said each word came on the screen.
 *
 * @param transcript - The answer that is being heard.
 * @returns Milliseconds, one for each word.
 */
function useDelays({ words, readTiming }: Transcript): readonly number[] {
  const [delays, setDelays] = useState<readonly number[]>([]);

  useEffect(() => {
    const { now } = readTiming();
    setDelays((known) => words.map(({ end }, index) => known[index] ?? Math.max(0, now - end)));
  }, [words, readTiming]);

  return delays;
}

/**
 * Says what the first proof with a key has to find out.
 *
 * @param words - The words.
 * @param delays - The delay of each.
 */
function describeWords(words: readonly Word[], delays: readonly number[]): string {
  const soon = delays.filter((delay) => delay <= SOON_MS).length;
  const slowest = Math.round(Math.max(0, ...delays));
  const fillers = words.filter(({ text }) => /^\W*(?:u+m+|u+h+)\W*$/i.test(text)).length;
  return (
    `${words.length} ${words.length === 1 ? 'word' : 'words'}. ` +
    `${soon} of them were shown within ${SOON_MS} ms, and the slowest took ${slowest} ms. ` +
    `"Um" or "uh" was heard ${fillers} ${fillers === 1 ? 'time' : 'times'}.`
  );
}

/**
 * Saves the words and timings of an answer on this device, in the shape of the labelled answers. The
 * question and the labels are left for a person to fill in.
 *
 * @param transcript - The answer.
 */
function saveAnswer({ words, readTiming }: Transcript): void {
  const answer = {
    id: 'recorded-answer',
    question: '',
    asks: [],
    about: '',
    origin: 'recorded',
    answerEndsAt: Math.round(Math.max(readTiming().now, ...words.map(({ end }) => end))),
    said: { ownPart: null, specifics: null, result: null },
    expected: [],
    words,
  };
  const file = new Blob([`${JSON.stringify(answer, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${answer.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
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
          <TranscriptionBench />
        </ConvexProvider>
      </StrictMode>,
    );
  } catch (error) {
    root.render(
      <main className="page">
        <h1>Transcription</h1>
        <p className="lead">{error instanceof Error ? error.message : String(error)}</p>
      </main>,
    );
  }
}

const container = document.getElementById('root');
if (container) {
  drawBench(container, import.meta.env);
}
