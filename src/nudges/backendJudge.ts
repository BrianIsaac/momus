import { useAction, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { api } from '../../convex/_generated/api';
import type { CallFailure } from '../../convex/nudges';
import { checkedLine } from '../../shared/nudge/line';
import {
  type JudgeReply,
  type FailureKind,
  JudgeFailure,
  type Part,
  type Said,
} from '../../shared/nudge/types';
import { readConsent } from '../session/consent';
import type { AnswerJudge } from './useNudges';

const NOTHING_SAID: Said = { ownPart: null, specifics: null, result: null };
const KINDS: readonly FailureKind[] = ['error', 'timeout', 'malformed'];
const NO_YES = 'The microphone is not agreed to.';
const NO_REASON = 'The backend did not reply as it should.';

/** What redaction leaves in place of what it took, with what is written against it: "[name]'s". */
const MARK = /\S*\[(?:name|contact)\]\S*/;
/** The most words that one mark is taken to stand for. A telephone number in words is about ten. */
const MOST_HIDDEN = 20;

/** What the judge of one answer needs. */
export interface BackendJudgeOptions {
  readonly asks: readonly Part[];
  /** Reads the answer so far without names and contact details. Nothing else is sent. */
  readonly readRedacted: () => string;
  /** Holds room for the calls of the answer. */
  readonly open: () => Promise<unknown>;
  /** Asks the backend about words that have been redacted. */
  readonly ask: (heard: string, parts: readonly Part[], earlyStop?: true) => Promise<JudgeReply>;
  /** Gives back what was not used. */
  readonly close: () => Promise<unknown>;
}

/**
 * Makes the judge of an answer that asks the backend. Needs a Convex provider above it.
 *
 * @param options.secret - The secret of the session.
 * @param options.question - The place of the question in the interview, counted from 0.
 * @param options.asks - The parts it asks for.
 * @param options.readRedacted - From `useTranscript`.
 * @param options.ownName - The person's name, if they gave one. It is not sent.
 * @returns What `useNudges` takes as `newJudge`. It is the same function from one drawing to the next.
 */
export function useBackendJudge(options: {
  readonly secret: string;
  readonly question: number;
  readonly asks: readonly Part[];
  readonly readRedacted: (ownName?: string) => string;
  readonly ownName?: string | undefined;
}): () => AnswerJudge {
  const open = useMutation(api.nudges.open);
  const ask = useAction(api.nudges.judge);
  const close = useMutation(api.nudges.close);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  return useCallback(() => {
    const { secret, question, asks, readRedacted, ownName } = latest.current;
    const about = { secret, question };
    return backendJudge({
      asks,
      readRedacted: () => readRedacted(ownName),
      open: () => open(about),
      ask: (heard, parts, earlyStop) =>
        ask({
          ...about,
          heard,
          ...(parts.length === asks.length ? {} : { parts: [...parts] }),
          ...(earlyStop ? { earlyStop } : {}),
        }),
      close: () => close(about),
    });
  }, [open, ask, close]);
}

/**
 * Makes a judge that asks the backend about one answer.
 *
 * A question that asks for no part has nothing to be asked about, so for one it calls nobody.
 *
 * @param options - How to reach the backend, and what may be sent.
 */
export function backendJudge(options: BackendJudgeOptions): AnswerJudge {
  const { asks, readRedacted, open, ask, close } = options;
  let offered = false;
  let isReady = false;
  let isOver = false;
  let why: string | null = null;
  let opened: Promise<void> | null = null;

  const refuse = (reason: string): void => {
    isReady = false;
    isOver = true;
    why = reason;
  };

  return {
    get stopLines() {
      return offered && isReady && readConsent().microphone
        ? { readRedacted, checkedLine }
        : undefined;
    },
    get isReady() {
      return isReady;
    },
    get why() {
      return why;
    },
    begin() {
      if (asks.length === 0) {
        isReady = true;
      } else if (!readConsent().microphone) {
        refuse(NO_YES);
      } else {
        opened = open().then(
          (offer) => {
            offered = offer === 'stop';
            isReady = !isOver;
          },
          (error: unknown) => refuse(readFailure(error).why),
        );
      }
    },
    async judge({ heard, asks: parts, earlyStop }) {
      if (asks.length === 0) {
        return NOTHING_SAID;
      }
      if (!readConsent().microphone) {
        refuse(NO_YES);
        throw new JudgeFailure('error', NO_YES);
      }
      try {
        const redacted = readRedacted();
        const reply =
          offered && earlyStop ? await ask(redacted, parts, true) : await ask(redacted, parts);
        return restoreQuotes(reply, heard);
      } catch (error) {
        const failure = readFailure(error);
        if (failure.isFinal) {
          refuse(failure.why);
        }
        throw new JudgeFailure(failure.kind, failure.why);
      }
    },
    end() {
      isReady = false;
      isOver = true;
      // Whatever is not given back now goes with the session.
      void opened?.then(close).catch(() => {});
    },
  };
}

/**
 * Puts back into every quote of a reply the words that redaction hid. See `restoreQuote`.
 *
 * @param said - The reply. It has crossed a network: one of another shape is left as it is, and
 *   `askJudge` then counts it as malformed.
 * @param heard - The words as they were heard.
 */
function restoreQuotes(said: JudgeReply, heard: string): JudgeReply {
  const quotes = Object.entries((said as Said | null) ?? {}).map(([part, quote]) => [
    part,
    (part === 'ownPart' || part === 'specifics' || part === 'result') && typeof quote === 'string'
      ? restoreQuote(quote, heard)
      : quote,
  ]);
  return said && Object.fromEntries(quotes);
}

/**
 * Puts back into a quote the words that redaction hid from the model, so that it can be looked up in
 * what was heard. They were never sent, and the quote stays in the page.
 *
 * @param quote - A quote from the redacted words.
 * @param heard - The words as they were heard.
 * @returns The same stretch as it was heard. A quote that has no mark, or is not found, is left as it
 *   is, and the engine then finds out whether it was said.
 */
export function restoreQuote(quote: string, heard: string): string {
  if (!MARK.test(quote)) {
    return quote;
  }
  const pieces = quote
    .split(MARK)
    .map(listWords)
    .filter((words) => words.length > 0);
  if (pieces.length === 0) {
    return quote;
  }
  const stretch = pieces.map((words) => words.join(' ')).join(` (?:\\S+ ){1,${MOST_HIDDEN}}?`);
  const found = [
    ...` ${listWords(heard).join(' ')} `.matchAll(new RegExp(` (${stretch})(?= )`, 'g')),
  ];
  return found.at(-1)?.[1] ?? quote;
}

/**
 * Lists the words of a text by their letters and digits alone, in small letters.
 *
 * @param text - Any text.
 */
function listWords(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word !== '');
}

/**
 * Reads why the backend gave no quotes.
 *
 * @param error - What was thrown.
 * @returns The failure as the backend named it. Anything else that was thrown is an error.
 */
function readFailure(error: unknown): CallFailure {
  const data: unknown = error instanceof ConvexError ? error.data : null;
  if (typeof data === 'string') {
    return { kind: 'error', isFinal: true, why: data };
  }
  const { kind, isFinal, why } = (data ?? {}) as Partial<Record<keyof CallFailure, unknown>>;
  return {
    kind: KINDS.find((known) => known === kind) ?? 'error',
    isFinal: isFinal === true,
    why: typeof why === 'string' ? why : NO_REASON,
  };
}
