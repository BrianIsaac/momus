import { useAction } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { redact } from '../../shared/redact/redact';
import { AnswerStream, type Phase, type StreamState, type Timing } from './assemblyai';
import { type Microphone, openMicrophone } from './microphone';
import { joinTexts } from './turns';

const NO_MICROPHONE =
  'momus could not open the microphone. Allow it in your browser, or type your answer.';
const MICROPHONE_LOST =
  'The microphone stopped. Your words so far are kept, and you can type the rest.';
const PAGE_LEFT =
  'momus stopped listening when you left the page. Your words so far are kept, and you can type the rest.';

const NO_TIMING: Timing = { now: 0, level: 0, lastVoiceAt: null, delayMs: null, unheardMs: 0 };

/** What is known about an answer, also before there is one. */
interface Heard extends Omit<StreamState, 'phase'> {
  /** `idle` before the first answer, `over` once an answer has ended. */
  readonly phase: 'idle' | Phase;
}

const NOTHING_HEARD: Heard = { phase: 'idle', words: [], problem: null };

/** The words of one answer, and what can be done with it. */
export interface Transcript extends Heard {
  /** What the person typed, because their voice could not be heard to the end. */
  readonly typed: string;
  /**
   * Opens the microphone and starts to listen, unless an answer is being heard already. It never
   * rejects: what goes wrong is in `problem`.
   *
   * @param secret - The secret of the session, whose question has to be at `answering`.
   */
  start(secret: string): Promise<void>;
  /** Ends the answer. Settled when the last words have come. Asking twice does nothing more. */
  finish(): Promise<void>;
  /**
   * Keeps what the person types.
   *
   * @param text - All of it. It stands after the words that were heard.
   */
  type(text: string): void;
  /** Reads how late the words are and how loud the voice is. Call it as often as needed. */
  readTiming(): Timing;
  /**
   * Reads the answer without names and contact details, where they can be found. It is the only form
   * in which an answer may leave the page. It takes some milliseconds, so do not call it for every
   * word that comes.
   *
   * @param ownName - The person's name, if they gave one.
   */
  readRedacted(ownName?: string): string;
}

/**
 * Hears answers, one after the other. Needs a Convex provider above it.
 *
 * The microphone and the socket are open while an answer is being heard and at no other time. Both are
 * let go when the answer ends, the screen goes or the page is left.
 */
export function useTranscript(): Transcript {
  const requestToken = useAction(api.transcription.token);
  const [heard, setHeard] = useState<Heard>(NOTHING_HEARD);
  const [typed, setTyped] = useState('');
  const stream = useRef<AnswerStream | null>(null);
  const typedNow = useRef('');
  const redacted = useRef({ text: '', ownName: undefined as string | undefined, result: '' });

  useEffect(() => {
    const leave = (): void => stream.current?.abandon(PAGE_LEFT);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      const left = stream.current;
      stream.current = null;
      left?.abandon();
    };
  }, []);

  const type = useCallback((text: string): void => {
    typedNow.current = text;
    setTyped(text);
  }, []);

  const start = useCallback(
    async (secret: string): Promise<void> => {
      if (stream.current && stream.current.state.phase !== 'over') {
        return;
      }
      let microphone: Microphone | null = null;
      const answer = new AnswerStream({
        requestToken: () => requestToken({ secret }),
        onChange: (state) => {
          if (state.phase === 'ending' || state.phase === 'over') {
            microphone?.stop();
          }
          if (stream.current === answer) {
            setHeard(state);
          }
        },
      });
      stream.current = answer;
      setHeard(answer.state);
      type('');
      try {
        microphone = await openMicrophone({
          onSound: (frame) => answer.hear(frame),
          onLost: () => void answer.finish(MICROPHONE_LOST),
        });
      } catch {
        answer.abandon(NO_MICROPHONE);
        return;
      }
      if (answer.state.phase === 'starting') {
        answer.connect();
      } else {
        microphone.stop();
      }
    },
    [requestToken, type],
  );

  const finish = useCallback(async (): Promise<void> => {
    await stream.current?.finish();
  }, []);

  const readTiming = useCallback((): Timing => stream.current?.readTiming() ?? NO_TIMING, []);

  const readRedacted = useCallback((ownName?: string): string => {
    const text = joinTexts([stream.current?.text ?? '', typedNow.current]);
    if (redacted.current.text !== text || redacted.current.ownName !== ownName) {
      const result = redact(text, ownName === undefined ? {} : { ownName });
      redacted.current = { text, ownName, result };
    }
    return redacted.current.result;
  }, []);

  return { ...heard, typed, start, finish, type, readTiming, readRedacted };
}
