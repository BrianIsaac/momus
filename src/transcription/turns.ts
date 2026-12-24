import type { Word } from '../../shared/nudge/types';

/** One turn as one message gives it: a stretch of speech up to a pause. */
export interface Turn {
  /** Its place among the turns of its connection, counted from 0. */
  readonly order: number;
  /** How settled it is: 0 while it goes on, 1 once it is over, 2 once it is over and formatted. */
  readonly rank: 0 | 1 | 2;
  /** Its words so far. Their times count from the first sound sent on the connection. */
  readonly words: readonly Word[];
}

/** A message of the transcriber that the page acts on. */
export type ServerMessage =
  | { readonly kind: 'turn'; readonly turn: Turn }
  /** Everything has been sent, and the connection closes. */
  | { readonly kind: 'ended' }
  /** The transcriber gives up. The code is the one the connection is then closed with. */
  | { readonly kind: 'error'; readonly code: number | null };

/** A turn with its place in the answer. Its words are on the clock of the answer. */
interface Entry extends Turn {
  readonly connection: number;
}

/**
 * Reads a message of the transcriber.
 *
 * @param data - What arrived.
 * @returns The message, or null for one that changes nothing or cannot be read.
 */
export function readMessage(data: unknown): ServerMessage | null {
  const message = typeof data === 'string' ? parse(data) : null;
  switch (message?.type) {
    case 'Turn': {
      const { turn_order: order, words } = message;
      const heard = Array.isArray(words) ? words.map(readWord) : [null];
      if (typeof order !== 'number' || heard.includes(null)) {
        return null;
      }
      const rank = message.end_of_turn !== true ? 0 : message.turn_is_formatted === true ? 2 : 1;
      return { kind: 'turn', turn: { order, rank, words: heard.filter((word) => word !== null) } };
    }
    case 'Termination':
      return { kind: 'ended' };
    case 'Error':
      return {
        kind: 'error',
        code: typeof message.error_code === 'number' ? message.error_code : null,
      };
    default:
      return null;
  }
}

/** The words of one answer, over every connection it took. */
export class TurnLog {
  #entries: readonly Entry[] = [];

  /**
   * Takes a turn, which replaces what was known of it. A message from before the end of the turn does
   * not, when it comes late.
   *
   * @param connection - Which connection it came on, counted from 0.
   * @param startsAt - Where the sound of that connection starts on the clock of the answer.
   * @param turn - The turn.
   */
  take(connection: number, startsAt: number, turn: Turn): void {
    const isSame = (entry: Entry): boolean =>
      entry.connection === connection && entry.order === turn.order;
    if (this.#entries.some((entry) => isSame(entry) && entry.rank > turn.rank)) {
      return;
    }
    const words = turn.words.map(({ text, start, end }) => ({
      text,
      start: startsAt + start,
      end: startsAt + end,
    }));
    this.#entries = [
      ...this.#entries.filter((entry) => !isSame(entry)),
      { ...turn, words, connection },
    ].sort((one, other) => one.connection - other.connection || one.order - other.order);
  }

  /** Every word so far, in order, with its times on the clock of the answer. */
  get words(): readonly Word[] {
    return this.#entries.flatMap(({ words }) => words);
  }

  /** When the latest word ends, or 0 when there is none. */
  get endsAt(): number {
    return this.words.reduce((latest, { end }) => Math.max(latest, end), 0);
  }

  /** The words as one text, for redaction. See `joinTexts`. */
  get text(): string {
    return joinTexts(this.#entries.map(({ words }) => words.map(({ text }) => text).join(' ')));
  }
}

/**
 * Spaces, full stops, commas, semicolons, colons, question and exclamation marks, the single
 * character for dots and four kinds of quotation mark, after a figure at the end of a text.
 */
const MARKS_AFTER_FIGURE = /(?<=\d)[\s.,;:?!\u2026"'\u201d\u2019]+$/;

/**
 * Joins texts that follow each other into one, so that a name or a number over two of them is found
 * by redaction.
 *
 * The transcriber mostly ends a turn with a mark, whichever fits the sentence. When a text ends on
 * a figure and then those marks, and the next begins with a figure, the marks are left out: a
 * telephone number with a pause in it comes as "9123." or "9123?" and "4567", and is not found with
 * them. Other marks stay. Redaction reads over a single dash or a `)` straight after the figure, but
 * not over `--`, `-.`, `]` or `»`, and a number stays in two when the second text begins with dots or
 * a word.
 *
 * @param texts - The texts of the turns, and what was typed after them.
 */
export function joinTexts(texts: readonly string[]): string {
  return texts
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .reduce(
      (said, next) => `${/^\d/.test(next) ? said.replace(MARKS_AFTER_FIGURE, '') : said} ${next}`,
      '',
    )
    .trim();
}

/**
 * Reads a JSON object without throwing.
 *
 * @param text - What may be one.
 * @returns The object, or null.
 */
function parse(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? { ...value } : null;
  } catch {
    return null;
  }
}

/**
 * Reads a word of a turn.
 *
 * @param value - What stands in the list of words.
 * @returns The word, which never ends before it begins, or null when it cannot be read.
 */
function readWord(value: unknown): Word | null {
  const { text, start, end } = (value ?? {}) as Readonly<Record<string, unknown>>;
  if (typeof text !== 'string' || !isTime(start) || !isTime(end)) {
    return null;
  }
  return { text, start: Math.min(start, end), end: Math.max(start, end) };
}

/**
 * Tells whether a value can be a time.
 *
 * @param value - Anything.
 */
function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
