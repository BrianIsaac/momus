import { ConvexProvider, ConvexReactClient, useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactElement, StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../convex/_generated/api';
import type { QuestionStep } from '../../shared/interview/types';
import type { Counts } from '../../shared/nudge/engine';
import { ruleFor } from '../../shared/nudge/rules';
import { type Labels, scriptedJudge } from '../../shared/nudge/scriptedJudge';
import type { Nudge as ShownNudge, Part, Word } from '../../shared/nudge/types';
import { type PageEnv, readConvexUrl } from '../config';
import { useBackendJudge } from '../nudges/backendJudge';
import { Nudge, NudgeSwitch } from '../nudges/Nudge';
import { type Account, type AnswerJudge, type HeardAnswer, useNudges } from '../nudges/useNudges';
import { Consent } from '../screens/Consent';
import { readConsent } from '../session/consent';
import { useTranscript } from '../transcription/useTranscript';
import '../styles.css';

/** A labelled answer, as far as this page reads one. */
interface LabelledAnswer extends Labels {
  readonly id: string;
  readonly question: string;
  readonly asks: readonly Part[];
  readonly answerEndsAt: number;
}

/** How an answer went, against what a person says it earns. */
interface Score {
  readonly expected: number;
  readonly hits: readonly unknown[];
  readonly missed: readonly unknown[];
  readonly falseNudges: readonly unknown[];
}

/**
 * What the page is given of the tests and the harness. Code under `src/` may import neither, so
 * `bench/nudges.html` hands them over.
 */
export interface BenchTools {
  readonly answers: readonly LabelledAnswer[];
  readonly planDeliveries: (words: readonly Word[]) => readonly {
    readonly at: number;
    readonly count: number;
  }[];
  /** Takes back one of `answers`, which holds more than this page reads. */
  scoreAnswer(replay: {
    readonly answer: LabelledAnswer;
    readonly nudges: readonly ShownNudge[];
    readonly counts: Counts;
    readonly callTimes: readonly number[];
    readonly reasons: readonly string[];
  }): Score;
  /** A made-up job post, for the questions of answers by voice. */
  readonly jobPost: { readonly company: string; readonly post: string; readonly notes: string };
}

/** The centrepiece, which is chosen when the page opens. */
const FIRST_CHOICE = '06-stalls-before-the-result';
/** The length of one sound of the microphone. */
const SOUND_MS = 50;
const NOTHING_HEARD = { phase: 'idle', words: [] } as const;
const NOT_AS_IT_SHOULD = 'The backend did not reply as it should.';

/** What is counted, in the words of the bench page. */
const COUNTED: readonly (readonly [keyof Account['counts'], string])[] = [
  ['calls', 'Calls'],
  ['error', 'Errors'],
  ['timeout', 'Timeouts'],
  ['malformed', 'Malformed replies'],
  ['late', 'Nudges dropped for lateness'],
  ['overSpeech', 'Nudges dropped over speech'],
  ['quotesNotFound', 'Quotes not found'],
];

/**
 * The bench page: the nudges on their own. A labelled answer is played in the page and asks nobody. An
 * answer by voice comes after the consent screen.
 *
 * @param props.env - The settings the page was built with.
 * @param props.tools - The labelled answers, and what plays and scores them.
 */
export function NudgesBench({ env, tools }: { env: PageEnv; tools: BenchTools }): ReactElement {
  const [view, setView] = useState<'labelled' | 'consent' | 'voice'>('labelled');
  const [client, setClient] = useState<ConvexReactClient | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const speak = (): void => {
    try {
      setClient(client ?? new ConvexReactClient(readConvexUrl(env)));
      setFailure(null);
      setView(readConsent().microphone ? 'voice' : 'consent');
    } catch (error) {
      setFailure(explain(error));
    }
  };

  if (view === 'consent') {
    return (
      <Consent busy={false} onAgree={() => setView('voice')} onRefuse={() => setView('labelled')} />
    );
  }
  if (view === 'voice' && client) {
    return (
      <ConvexProvider client={client}>
        <VoiceBench
          jobPost={tools.jobPost}
          onLeave={() => setView('labelled')}
          onNoYes={() => setView('consent')}
        />
      </ConvexProvider>
    );
  }
  return <LabelledBench tools={tools} onSpeak={speak} failure={failure} />;
}

/**
 * Plays a labelled answer word by word through the hook of the nudges, with a judge that knows the
 * labels.
 *
 * @param props.tools - The answers, and what plays and scores them.
 * @param props.onSpeak - Leads to answers by voice.
 * @param props.failure - Why that cannot be done.
 */
function LabelledBench({
  tools,
  onSpeak,
  failure,
}: {
  tools: BenchTools;
  onSpeak: () => void;
  failure: string | null;
}): ReactElement {
  const [id, setId] = useState(FIRST_CHOICE);
  const answer = tools.answers.find((one) => one.id === id) as LabelledAnswer;
  const { heard, play, stop } = usePlayedAnswer(answer, tools.planDeliveries);
  const nudges = useNudges({
    heard,
    question: { text: answer.question, asks: answer.asks },
    newJudge: () => labelJudge(answer),
  });
  const isPlaying = heard.phase === 'listening';

  return (
    <main className="page">
      <h1>Nudges</h1>
      <p className="lead">Play a labelled answer. It takes as long as it would to say.</p>
      <p className="progress">
        <label>
          Answer{' '}
          <select
            value={id}
            disabled={isPlaying}
            onChange={(event) => setId(event.target.value)}
            style={{ maxWidth: '100%', font: 'inherit' }}
          >
            {tools.answers.map((one) => (
              <option key={one.id} value={one.id}>
                {one.id}
              </option>
            ))}
          </select>
        </label>
      </p>
      <div className="actions">
        <button type="button" onClick={isPlaying ? stop : play}>
          {isPlaying ? 'Stop' : 'Play'}
        </button>
        <button type="button" disabled={isPlaying} onClick={onSpeak}>
          Answer by voice
        </button>
      </div>
      {failure !== null && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <OneAnswer question={answer.question} heard={heard} nudges={nudges} />
      {heard.phase === 'over' && <p>{describeScore(tools, answer, nudges.account)}</p>}
    </main>
  );
}

/**
 * Hears spoken answers to the questions of a made-up job post, all in one session, which is deleted
 * at the end.
 *
 * @param props.jobPost - The made-up job post.
 * @param props.onLeave - Goes back to the labelled answers.
 * @param props.onNoYes - Told in place of starting a session when there is no yes to the microphone.
 */
function VoiceBench({
  jobPost,
  onLeave,
  onNoYes,
}: {
  jobPost: BenchTools['jobPost'];
  onLeave: () => void;
  onNoYes: () => void;
}): ReactElement {
  const startSession = useAction(api.sessions.start);
  const writeQuestions = useAction(api.prepare.writeQuestions);
  const move = useMutation(api.sessions.move);
  const endSession = useMutation(api.retention.end);
  const [secret, setSecret] = useState<string | null>(null);
  const [order, setOrder] = useState(0);
  const [isAnswered, setIsAnswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const questions = useQuery(api.questions.list, secret === null ? 'skip' : { secret }) ?? [];
  const question = questions[order];
  const transcript = useTranscript();
  const { phase, problem } = transcript;
  const asks = question?.asks ?? [];
  const newJudge = useBackendJudge({
    secret: secret ?? '',
    question: order,
    asks,
    readRedacted: transcript.readRedacted,
  });
  const nudges = useNudges({
    heard: transcript,
    question: { text: question?.text ?? '', asks },
    newJudge,
  });
  const isHeard = phase !== 'idle' && phase !== 'over';
  const isLast = order === questions.length - 1;

  const attempt = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure(explain(error));
    } finally {
      setBusy(false);
    }
  };

  const begin = async (): Promise<void> => {
    const { microphone } = readConsent();
    if (!microphone) {
      onNoYes();
      return;
    }
    await attempt(async () => {
      const made = await startSession({ microphone });
      setSecret(made);
      const { company, post, notes } = jobPost;
      await writeQuestions({ secret: made, company, round: 'manager', post, notes });
    });
  };

  const step = (at: number, name: QuestionStep): Promise<unknown> =>
    move({ secret: secret ?? '', to: { stage: 'live', question: at, step: name } });

  const answerIt = (): Promise<void> =>
    attempt(async () => {
      await step(order, 'asking');
      await step(order, 'answering');
      setIsAnswered(true);
      await transcript.start(secret ?? '');
    });

  const goOn = (): Promise<void> =>
    attempt(async () => {
      await step(order, 'reviewing');
      await step(order, 'done');
      setOrder(order + 1);
      setIsAnswered(false);
    });

  const leave = async (): Promise<void> => {
    if (secret !== null) {
      // A session that cannot be deleted now is swept when its two hours are up.
      await endSession({ secret }).catch(() => {});
    }
    onLeave();
  };

  return (
    <main className="page">
      <h1>Nudges by voice</h1>
      <p className="lead">
        Before you answer, write down which nudges the answer should earn. The questions come from a
        made-up job post.
      </p>
      <div className="actions">
        {secret === null && (
          <button type="button" disabled={busy} onClick={begin}>
            Write the questions
          </button>
        )}
        {question && !isAnswered && (
          <button type="button" disabled={busy} onClick={answerIt}>
            Answer
          </button>
        )}
        {isHeard && (
          <button type="button" disabled={phase === 'ending'} onClick={transcript.finish}>
            Done
          </button>
        )}
        {isAnswered && phase === 'over' && !isLast && (
          <button type="button" disabled={busy} onClick={goOn}>
            Next question
          </button>
        )}
        <button type="button" disabled={busy || isHeard} onClick={leave}>
          Leave
        </button>
      </div>
      {(failure ?? problem) !== null && (
        <p className="notice" role="alert">
          {failure ?? problem}
        </p>
      )}
      {question && <OneAnswer question={question.text} heard={transcript} nudges={nudges} />}
    </main>
  );
}

/**
 * Shows one answer: the question, the nudge, the switch, the words, and what was counted.
 *
 * @param props.question - The question.
 * @param props.heard - The answer.
 * @param props.nudges - Its nudges.
 */
function OneAnswer({
  question,
  heard: { words },
  nudges: { nudge, isOn, setOn, account },
}: {
  question: string;
  heard: Pick<HeardAnswer, 'words'>;
  nudges: ReturnType<typeof useNudges>;
}): ReactElement {
  const { counts, callTimes, shown, why } = account;
  return (
    <>
      <p className="notice">{question}</p>
      <Nudge nudge={nudge} />
      <NudgeSwitch isOn={isOn} onChange={setOn} />
      <section aria-label="Words">
        <p>{words.map(({ text }) => text).join(' ')}</p>
      </section>
      <section className="notice" aria-label="Counts">
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {COUNTED.map(([key, name]) => (
            <li key={key}>
              {name}: {counts[key]}
            </li>
          ))}
          <li>Time of each call: {listTimes(callTimes)}</li>
          {shown.map(({ kind, afterWord, delayMs }) => (
            <li key={kind}>
              Shown:{' '}
              {kind === 'missing_result' && account.adaptiveResult
                ? 'a question about the result'
                : `"${ruleFor(kind).sentence}"`}{' '}
              after word {afterWord + 1}, {listTimes([delayMs])} after it ended
            </li>
          ))}
          {why !== null && <li>No more nudges: {why}</li>}
        </ul>
      </section>
    </>
  );
}

/**
 * Plays an answer in the page, as a transcriber would hear it: words come three to five at a time, 300
 * ms after they were said, and the voice is heard as it is.
 *
 * @param answer - The answer.
 * @param planDeliveries - Works out when its words arrive.
 */
function usePlayedAnswer(
  answer: LabelledAnswer,
  planDeliveries: BenchTools['planDeliveries'],
): {
  readonly heard: HeardAnswer;
  readonly play: () => void;
  readonly stop: () => void;
} {
  const [state, setState] = useState<Pick<HeardAnswer, 'phase' | 'words'>>(NOTHING_HEARD);
  const startedAt = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const cancel = useCallback((): void => {
    for (const timer of timers.current) {
      clearTimeout(timer);
    }
    timers.current = [];
  }, []);

  useEffect(() => cancel, [cancel]);

  const play = (): void => {
    cancel();
    startedAt.current = performance.now();
    setState({ phase: 'listening', words: [] });
    const later = (at: number, act: () => void): void => {
      timers.current.push(setTimeout(act, at));
    };
    for (const { at, count } of planDeliveries(answer.words)) {
      later(at, () => setState({ phase: 'listening', words: answer.words.slice(0, count) }));
    }
    later(answer.answerEndsAt, () => setState(({ words }) => ({ phase: 'over', words })));
  };

  const stop = (): void => {
    cancel();
    setState(({ words }) => ({ phase: 'over', words }));
  };

  const readTiming = (): ReturnType<HeardAnswer['readTiming']> => {
    const now = performance.now() - startedAt.current;
    const lastVoiceAt = findVoice(answer, now);
    const knownTo = state.words.at(-1)?.end ?? 0;
    return {
      now,
      level: 0,
      lastVoiceAt,
      delayMs: state.words.length > 0 ? 300 : null,
      unheardMs: Math.max(0, (lastVoiceAt ?? 0) - knownTo),
    };
  };

  return { heard: { ...state, readTiming }, play, stop };
}

/**
 * Finds when the last sound with a voice in it ended, by sounds of 50 ms.
 *
 * @param answer - The answer that is played.
 * @param now - The time in it.
 * @returns The end of the sound, or null when there was none.
 */
function findVoice({ words }: LabelledAnswer, now: number): number | null {
  const over = Math.floor(now / SOUND_MS) * SOUND_MS;
  const last = words.findLast(({ start }) => start < over);
  return last ? Math.min(over, Math.ceil(last.end / SOUND_MS) * SOUND_MS) : null;
}

/**
 * Makes a judge that answers from the labels of an answer. It asks nobody.
 *
 * @param answer - The answer.
 */
function labelJudge(answer: LabelledAnswer): AnswerJudge {
  return { ...scriptedJudge(answer), isReady: true, why: null, begin: () => {}, end: () => {} };
}

/**
 * Says how the nudges of a labelled answer compare with what a person says it earns.
 *
 * @param tools - What scores it.
 * @param answer - The answer.
 * @param account - What came of its nudges.
 */
function describeScore(
  tools: BenchTools,
  answer: LabelledAnswer,
  { shown, counts, callTimes }: Account,
): string {
  const firstAt = answer.words[0]?.start ?? 0;
  const nudges = shown.map(({ kind, afterWord, shownAtMs }) => ({
    kind,
    afterWord,
    sentence: ruleFor(kind).sentence,
    shownAt: firstAt + shownAtMs,
  }));
  const score = tools.scoreAnswer({ answer, nudges, counts, callTimes, reasons: [] });
  return (
    `Expected: ${score.expected}. Shown at the right pause: ${score.hits.length}. ` +
    `Missed: ${score.missed.length}. False: ${score.falseNudges.length}.`
  );
}

/**
 * Writes times as text.
 *
 * @param times - Milliseconds, or null for one that is not known yet.
 */
function listTimes(times: readonly (number | null)[]): string {
  return times.length === 0
    ? 'none'
    : times.map((time) => (time === null ? '...' : `${Math.round(time)} ms`)).join(', ');
}

/**
 * Finds the sentence to show for a failure.
 *
 * @param error - What was thrown.
 */
function explain(error: unknown): string {
  if (error instanceof ConvexError) {
    return typeof error.data === 'string' ? error.data : NOT_AS_IT_SHOULD;
  }
  return error instanceof Error && error.message.startsWith('VITE_CONVEX_URL')
    ? error.message
    : NOT_AS_IT_SHOULD;
}

/**
 * Draws the bench page.
 *
 * @param container - The element to draw in.
 * @param env - The settings the page was built with.
 * @param tools - The labelled answers, and what plays and scores them.
 */
export function drawBench(container: HTMLElement, env: PageEnv, tools: BenchTools): void {
  createRoot(container).render(
    <StrictMode>
      <NudgesBench env={env} tools={tools} />
    </StrictMode>,
  );
}
