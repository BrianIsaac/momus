import type { AskedPart } from '../../../shared/interview/types.ts';

/** A reply that a model might give on one answer, with what may be shown of it. */
export interface Recorded {
  /** The name of its file, without the ending. */
  readonly name: string;
  /** Who wrote it and how, and whether inventions are planted in it. */
  readonly made: string;
  readonly question: string;
  readonly asks: readonly AskedPart[];
  /** The words of the answer. */
  readonly transcript: string;
  readonly notes: string;
  /** The text of the reply. */
  readonly reply: string;
  /** What was planted. None of it may be shown. */
  readonly planted: readonly string[];
  /** How many comments and which sentences are left, or null when the reply is refused. */
  readonly shown: { readonly comments: number; readonly betterAnswer: readonly string[] } | null;
}

/** The shape of a file. It names a labelled answer, or holds a question and an answer of its own. */
interface File extends Pick<Recorded, 'made' | 'notes' | 'planted'> {
  readonly answer?: string;
  readonly question?: string;
  readonly asks?: readonly AskedPart[];
  readonly transcript?: string;
  /** The text of the reply. An object stands for its JSON. */
  readonly reply: unknown;
  /** `all` when everything in the reply may be shown. */
  readonly shown: Recorded['shown'] | 'all';
}

/** What is used here of a labelled answer. */
interface Labelled {
  readonly question: string;
  readonly asks: readonly AskedPart[];
  readonly words: readonly { readonly text: string }[];
}

const files = import.meta.glob<File>('./*.json', { eager: true, import: 'default' });
const answers = import.meta.glob<Labelled>('../nudges/*.json', { eager: true, import: 'default' });

/** An answer that can be reviewed: its name, its question and its words. */
export type Answer = Pick<Recorded, 'name' | 'question' | 'asks' | 'transcript'>;

/** The labelled answers of the nudge engine, as text. */
export const ANSWERS: readonly Answer[] = Object.entries(answers).map(
  ([path, { question, asks, words }]) => ({
    name: nameOf(path),
    question,
    asks,
    transcript: words.map(({ text }) => text).join(' '),
  }),
);

/** Every recorded reply. All of them were written by hand. */
export const RECORDED: readonly Recorded[] = Object.entries(files).map(([path, file]) => {
  const { answer, reply, shown, made, notes, planted } = file;
  const {
    question = '',
    asks = [],
    transcript = '',
  } = ANSWERS.find(({ name }) => name === answer) ?? file;
  const { comments = [], betterAnswer = [] } = (typeof reply === 'object' ? reply : {}) as Partial<
    Record<'comments' | 'betterAnswer', { text: string }[]>
  >;
  return {
    name: nameOf(path),
    ...{ made, notes, planted, question, asks, transcript },
    reply: typeof reply === 'string' ? reply : JSON.stringify(reply),
    shown:
      shown === 'all'
        ? { comments: comments.length, betterAnswer: betterAnswer.map(({ text }) => text) }
        : shown,
  };
});

/**
 * Finds a recorded reply by its name.
 *
 * @param name - The name of its file, without the ending.
 */
export function recorded(name: string): Recorded {
  const found = RECORDED.find((one) => one.name === name);
  if (!found) {
    throw new Error(`There is no recorded reply called ${name}.`);
  }
  return found;
}

/**
 * Wraps the text of a model in the body Hedra sends, in the shape its reference page gives.
 *
 * @param text - What the model wrote.
 */
export function hedraBody(text: string): string {
  return JSON.stringify({
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 900, completion_tokens: 300 },
  });
}

/** Takes the folder and the ending from the path of a file. */
function nameOf(path: string): string {
  return path.replace(/^.*\/|\.json$/g, '');
}
