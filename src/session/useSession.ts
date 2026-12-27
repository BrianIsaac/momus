import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import type { LiveState, SessionStage, SessionView } from '../../shared/interview/types';
import { readConsent } from './consent';
import { sayPlainly, wasCutOff } from './failures';

const SECRET_KEY = 'momus.secret';
const FINISHED_KEY = 'momus.finished';
const SECRET_BYTES = 32;
const NO_SERVICE = 'momus cannot use one of its services at the moment. Try again later.';

/** What the page knows about the session of this tab. */
export type SessionStatus =
  /** No session has been started. */
  | { readonly name: 'none' }
  /** There is a secret, and the backend has not replied yet. */
  | { readonly name: 'connecting' }
  | { readonly name: 'open'; readonly secret: string; readonly view: SessionView }
  /** The interview is over. Its rows may have been deleted. */
  | { readonly name: 'finished'; readonly secret: string }
  /** The secret opens nothing any more, and the interview was not finished. */
  | { readonly name: 'gone' };

/** The session of this tab, and what can be done with it. */
export interface SessionHandle {
  readonly status: SessionStatus;
  /** True while the backend is being asked for something. */
  readonly busy: boolean;
  /**
   * Why the last attempt failed, in a sentence for the person. An attempt that lost its connection can
   * have succeeded all the same, so nothing is said once the interview is past the stage it was made in.
   */
  readonly failure: string | null;
  /**
   * Starts a session and keeps its secret in this tab, unless the person has left meanwhile. It
   * fails, and asks the backend for nothing, without a yes to the microphone at that moment.
   *
   * A request whose connection went is made again once there is one, unless the person has left. It
   * may have arrived, so it carries the same secret, by which the backend knows it.
   */
  start(): Promise<void>;
  /** Asks the backend to take the interview to another state. */
  move(to: LiveState | { readonly stage: 'finished' }): Promise<void>;
  /** Runs any other request, keeping `busy` and `failure` up to date. It never rejects. */
  attempt(work: () => Promise<unknown>): Promise<void>;
  /** Drops the secret, so that this tab has no session. The backend is not told. */
  forget(): void;
}

/** Says whether this tab already holds a session, so that a reload can go back to it. */
export function hasStoredSession(): boolean {
  return readStored(SECRET_KEY) !== null;
}

/**
 * Follows the session of this tab. Needs a Convex provider above it.
 *
 * The secret is kept in `sessionStorage`: it survives a reload and goes with the tab.
 */
export function useSession(): SessionHandle {
  const [secret, setSecret] = useState(() => readStored(SECRET_KEY));
  const [wasFinished, setWasFinished] = useState(() => readStored(FINISHED_KEY) !== null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ why: string; stage: SessionStage | undefined } | null>(
    null,
  );
  const view = useQuery(api.sessions.get, secret === null ? 'skip' : { secret });
  const startSession = useAction(api.sessions.start);
  const moveSession = useMutation(api.sessions.move);
  const stage = view?.state.stage;
  const isFinished = stage === 'finished';
  const isHere = useRef(true);

  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  // The rows are deleted soon after the interview ends, and the page must not take that for a loss.
  useEffect(() => {
    if (isFinished) {
      writeStored(FINISHED_KEY, 'yes');
      setWasFinished(true);
    }
  }, [isFinished]);

  const attempt = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setFailed(null);
    try {
      await work();
    } catch (error) {
      setFailed({ why: explain(error), stage });
    } finally {
      setBusy(false);
    }
  };

  const askForSession = async (newSecret: string): Promise<string> => {
    const { microphone } = readConsent();
    if (!microphone) {
      throw new Error('A session needs a yes to the microphone.');
    }
    try {
      return await startSession({ microphone, secret: newSecret });
    } catch (error) {
      if (wasCutOff(error) && isHere.current) {
        return await askForSession(newSecret);
      }
      throw error;
    }
  };

  return {
    status: readStatus(secret, view, wasFinished || isFinished),
    busy,
    failure: failed !== null && failed.stage === stage ? failed.why : null,
    attempt,
    start: () =>
      attempt(async () => {
        const made = await askForSession(makeSecret());
        if (isHere.current) {
          writeStored(SECRET_KEY, made);
          setSecret(made);
        }
      }),
    move: (to) =>
      attempt(async () => {
        if (secret !== null) {
          await moveSession({ secret, to });
        }
      }),
    forget: () => {
      removeStored(SECRET_KEY);
      removeStored(FINISHED_KEY);
      setSecret(null);
      setWasFinished(false);
      setFailed(null);
    },
  };
}

/**
 * Makes the secret of a new session.
 *
 * @returns 256 random bits, written as 64 hexadecimal digits, which is the form the backend takes.
 */
function makeSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Works out what the page knows about its session.
 *
 * @param secret - The secret this tab holds, if any.
 * @param view - What the backend replied: `undefined` for nothing yet, `null` for no such session.
 * @param isFinished - Whether the interview has been seen to finish.
 */
function readStatus(
  secret: string | null,
  view: SessionView | null | undefined,
  isFinished: boolean,
): SessionStatus {
  if (secret === null) {
    return { name: 'none' };
  }
  if (isFinished) {
    return { name: 'finished', secret };
  }
  if (view === undefined) {
    return { name: 'connecting' };
  }
  return view === null ? { name: 'gone' } : { name: 'open', secret, view };
}

/**
 * Turns a failure into a sentence for the person.
 *
 * @param error - What was thrown. Only a `ConvexError` carries a sentence written for people.
 */
function explain(error: unknown): string {
  return error instanceof ConvexError && typeof error.data === 'string'
    ? sayPlainly(error.data, NO_SERVICE)
    : 'Something went wrong. Try again.';
}

/**
 * Reads a value from the storage of the tab.
 *
 * @param key - The name it was kept under.
 * @returns The value, or null when there is none or the browser refuses to say.
 */
function readStored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Keeps a value in the storage of the tab. Without storage, the session lasts until a reload.
 *
 * @param key - The name to keep it under.
 * @param value - The value to keep.
 */
function writeStored(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // The value is also held in the state of the page.
  }
}

/**
 * Removes a value from the storage of the tab.
 *
 * @param key - The name it was kept under.
 */
function removeStored(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing could be kept, so there is nothing to remove.
  }
}
