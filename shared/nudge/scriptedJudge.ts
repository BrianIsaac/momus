import type { Judge, Part, Said, Span, Word } from './types.ts';

/** An answer whose parts a person has marked. */
export interface Labels {
  readonly words: readonly Word[];
  readonly said: Readonly<Record<Part, Span | null>>;
}

/** How long the scripted judge takes, and how it waits. */
export interface Script {
  /** Milliseconds before each reply. */
  readonly takesMs?: number;
  /** Lets that time pass. The harness passes a clock of its own; the page needs none. */
  readonly wait?: (ms: number) => Promise<void>;
}

const USUAL_DELAY = 600;

/**
 * Waits on a real timer.
 *
 * @param ms - How long.
 * @returns A promise that is kept after that time.
 */
function waitForReal(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Makes a judge that answers from labels and calls no model. It quotes a part once every word of
 * it has been heard.
 *
 * @param labels - The words of the answer and where each part is said.
 * @param script - How long it takes.
 * @returns The judge.
 */
export function scriptedJudge(
  labels: Labels,
  script: Script = {},
): Judge & { readonly playbackDelayMs: number } {
  const { takesMs = USUAL_DELAY, wait = waitForReal } = script;
  return {
    playbackDelayMs: takesMs,
    async judge({ heard }): Promise<Said> {
      await wait(takesMs);
      const count = heard.split(/\s+/).filter((word) => word !== '').length;
      /**
       * Quotes one part.
       *
       * @param part - Which part.
       * @returns Its words, or null while they have not all been heard.
       */
      const quote = (part: Part): string | null => {
        const span = labels.said[part];
        return span && span.toWord < count
          ? labels.words
              .slice(span.fromWord, span.toWord + 1)
              .map(({ text }) => text)
              .join(' ')
          : null;
      };
      return { ownPart: quote('ownPart'), specifics: quote('specifics'), result: quote('result') };
    },
  };
}
