import { findQuote } from '../nudge/quotes.ts';
import type { Word } from '../nudge/types.ts';
import {
  type GroundedSentence,
  groundGap,
  groundSentence,
  isGrounded,
  readSources,
  type SourceName,
  type Sources,
  tidy,
} from './grounding.ts';
import { MAX_COMMENT_LENGTH, MAX_COMMENTS, MAX_QUOTE_WORDS, MAX_SPOKEN_WORDS } from './prompt.ts';

/** The fewest words of a comment, and of a quote that is not a whole sentence. */
const FEWEST_WORDS = 3;
/** So many letters and digits count as a spoken word, however they are written. */
const LETTERS_PER_WORD = 8;
/** Where a sentence of the answer ends. A line end always does. */
const SENTENCE_END = /[.!?\u2026]["'\u201d\u2019)]*$/;
/** A full stop after these ends no sentence. */
const SHORTENED = /^\W*(?:e\.g|i\.e|vs|approx|mr|mrs|ms|dr|prof)\.$/i;
/**
 * Words of a mark, of a comparison with other people, and of how somebody feels or comes across. A
 * comment with one of them is dropped, whatever it means by it. A sentence of the better answer is
 * dropped unless the person used the whole word. A word that is joined to others by a hyphen is read
 * with them, so that "five-star" is not "star".
 */
const JUDGES = new RegExp(
  `(?<![\\p{L}\\p{N}/])(?:[\\p{L}\\p{N}]+[-\u2010]){0,3}(?:${[
    'scor(?:e[sd]?|ing)',
    'rat(?:ed|ings?)',
    'grad(?:e[sd]?|ing)',
    'marks',
    'out of (?:five|ten|a hundred|\\d+)',
    '\\d+ ?/ ?(?:5|10|100)(?!/)',
    'stars?',
    'percentiles?',
    '(?:best|better|ideal|perfect|other|most|average|typical|stronger|weaker) (?:candidates?|applicants?|interviewees?)',
    '(?:than|like|unlike) (?:others|(?:other|most) people)',
    'confiden\\p{L}*',
    'nerv(?:es|ous\\p{L}*)',
    'anxi\\p{L}*',
    'stress(?:ed)?',
    'shy(?:ness)?',
    'timid\\p{L}*',
    'personalit\\p{L}*',
    'charism\\p{L}*',
    'emotion\\p{L}*',
    'mood',
    'attitude',
  ].join('|')})(?:[-\u2010][\\p{L}\\p{N}]+){0,3}(?![\\p{L}\\p{N}])`,
  'giu',
);

/** Marks that open or close a quotation, in the form that `tidy` leaves them in. */
const DOUBLE_MARKS =
  /(?:["\u201c-\u201f\u00ab\u00bb\u2039\u203a\u300c-\u300f\u301d-\u301f\u275d\u275e\u2033\u2036`]|''|\u2018\u2018|\u2019\u2019|<<|>>)+/g;
const SINGLE_MARKS = /[\u2018-\u201b\u275b\u275c\u2032\u2035]/g;
/**
 * Words between quotation marks, all of one form, or from a mark that nothing closes to the end. An
 * apostrophe inside a word opens and closes none.
 */
const QUOTED = /"([^"]+)(?:"|$)|(?<![\p{L}\p{N}])'(?=\S)(.+?)(?:'(?![\p{L}\p{N}])|$)/gu;

/** One comment on an answer, with the words it is about. */
export interface Comment {
  readonly about: 'worked' | 'missing';
  readonly text: string;
  /** The words as the answer has them. */
  readonly quote: string;
}

/** What is said about one answer. */
export interface Feedback {
  readonly comments: Comment[];
  readonly betterAnswer: GroundedSentence[];
}

/** A reply that holds nothing to show. Its message holds nothing of the reply. */
export class UnreadableFeedback extends Error {
  /** Says so in a fixed sentence. */
  constructor() {
    super('The reply does not hold comments and a better answer.');
    this.name = 'UnreadableFeedback';
  }
}

/**
 * Reads the reply of the model and keeps what the answer and the notes bear out.
 *
 * A comment is dropped when its quote is not in one sentence of the answer, when it holds a number, a
 * date, a name or a contact detail of its own, or when it judges the person. In the better answer
 * such a detail becomes a gap instead.
 *
 * @param reply - What the model wrote.
 * @param given - The answer and the notes, as they were sent.
 * @throws {UnreadableFeedback} When the reply has another shape, or nothing of it can be shown.
 */
export function parseFeedback(
  reply: string,
  given: { readonly answer: string; readonly notes: string },
): Feedback {
  const { comments, betterAnswer } = readReply(reply);
  const sources = readSources(given);
  const sentences = readSentences(given.answer);
  const kept = new Map<string, Comment>();
  for (const { about, text, quote } of comments) {
    const comment = tidy(text.replace(/\s+/g, ' '));
    const found = findWords(sentences, quote);
    const key = comment.toLowerCase();
    if (found !== null && isComment(comment, sources, sentences) && !kept.has(key)) {
      kept.set(key, { about, text: comment, quote: found });
    }
  }
  const feedback = {
    comments: [...kept.values()].slice(0, MAX_COMMENTS),
    betterAnswer: fitTime(readAnswer(betterAnswer, sources)),
  };
  if (feedback.comments.length === 0 && feedback.betterAnswer.length === 0) {
    throw new UnreadableFeedback();
  }
  return feedback;
}

/**
 * Counts the words of a text as they are spoken: every run of letters and digits is one, and so are
 * every eight letters and digits, if that comes to more. A gap counts with the words of its question.
 *
 * @param text - Any text.
 */
export function countSpoken(text: string): number {
  const runs = text.match(/[\p{L}\p{M}\p{N}'\u2019]+/gu) ?? [];
  return Math.max(runs.length, Math.ceil(runs.join('').length / LETTERS_PER_WORD));
}

/** What the reply holds, before anything of it is checked against the answer. */
interface Reply {
  readonly comments: readonly Comment[];
  readonly betterAnswer: readonly {
    readonly text: string;
    readonly source: SourceName | 'gap';
  }[];
}

/**
 * Reads a reply that has the shape that was asked for. Anything beside that shape is passed over.
 *
 * @param reply - What the model wrote.
 * @throws {UnreadableFeedback} When it has another shape.
 */
function readReply(reply: string): Reply {
  let value: unknown;
  try {
    value = JSON.parse(reply);
  } catch {
    // What JSON.parse says repeats a part of the reply, so it is not passed on.
    throw new UnreadableFeedback();
  }
  return {
    comments: readList(value, 'comments', (item) => {
      const [about, text, quote] = ['about', 'text', 'quote'].map((key) => read(item, key));
      const isKnown = about === 'worked' || about === 'missing';
      return isKnown && typeof text === 'string' && typeof quote === 'string'
        ? { about, text, quote }
        : null;
    }),
    betterAnswer: readList(value, 'betterAnswer', (item) => {
      const [text, source] = ['text', 'source'].map((key) => read(item, key));
      const isKnown = source === 'answer' || source === 'notes' || source === 'gap';
      return isKnown && typeof text === 'string' ? { text, source } : null;
    }),
  };
}

/**
 * Reads one list of the reply.
 *
 * @param value - The reply.
 * @param key - The name of the list.
 * @param readItem - Reads one item, or gives null when it has another shape.
 * @throws {UnreadableFeedback} When there is no such list, or an item has another shape.
 */
function readList<T>(value: unknown, key: string, readItem: (item: unknown) => T | null): T[] {
  const items = read(value, key);
  if (!Array.isArray(items)) {
    throw new UnreadableFeedback();
  }
  return items.map((item: unknown) => {
    const found = readItem(item);
    if (found === null) {
      throw new UnreadableFeedback();
    }
    return found;
  });
}

/**
 * Tells whether a comment can be shown.
 *
 * @param text - What the model wrote.
 * @param sources - The answer and the notes.
 * @param sentences - The answer in sentences. What the comment puts in quotation marks has to be in one.
 */
function isComment(text: string, sources: Sources, sentences: readonly Word[][]): boolean {
  return (
    text.length <= MAX_COMMENT_LENGTH &&
    text.split(' ').length >= FEWEST_WORDS &&
    findJudgements(text).length === 0 &&
    isGrounded(text, sources) &&
    readQuotations(text).every((quoted) =>
      sentences.some((words) => findQuote(words, quoted) !== null),
    )
  );
}

/**
 * Lists what a text puts in quotation marks, whichever marks they are.
 *
 * @param text - The text.
 */
function readQuotations(text: string): string[] {
  const plain = text.replace(DOUBLE_MARKS, '"').replace(SINGLE_MARKS, "'");
  return Array.from(plain.matchAll(QUOTED), ([, double, single]) => double ?? single ?? '');
}

/**
 * Finds the words of a text that judge a person, in small letters.
 *
 * @param text - The text.
 */
function findJudgements(text: string): string[] {
  return (text.match(JUDGES) ?? []).map((word) => word.toLowerCase());
}

/**
 * Grounds the better answer, sentence by sentence. The same sentence is kept once.
 *
 * @param items - What the model wrote.
 * @param sources - The answer and the notes.
 */
function readAnswer(items: Reply['betterAnswer'], sources: Sources): GroundedSentence[] {
  const kept = new Map<string, GroundedSentence>();
  const said = new Set([sources.answer, sources.notes].flatMap(({ text }) => findJudgements(text)));
  for (const { text, source } of items) {
    const line = text.replace(/\s+/g, ' ');
    const sentence =
      source === 'gap' ? groundGap(line, sources) : groundSentence(line, source, sources);
    const isTheirs = findJudgements(sentence?.text ?? '').every((word) => said.has(word));
    if (sentence && isTheirs) {
      kept.set(sentence.text, sentence);
    }
  }
  return [...kept.values()];
}

/**
 * Leaves the sentences that can be spoken in two minutes, from the first one on.
 *
 * @param sentences - The better answer.
 */
function fitTime(sentences: readonly GroundedSentence[]): GroundedSentence[] {
  let spoken = 0;
  const end = sentences.findIndex(({ text }) => {
    spoken += countSpoken(text);
    return spoken > MAX_SPOKEN_WORDS;
  });
  return sentences.slice(0, end === -1 ? undefined : end);
}

/**
 * Finds the words of the answer that a comment quotes: one unbroken run of words within one sentence,
 * ignoring case, punctuation and spacing.
 *
 * @param sentences - The answer.
 * @param quote - What the model says it copied.
 * @returns The words as the answer has them, without a comma at their end, or null when they are not there, are too many, or are
 *   too few and not the whole of a sentence.
 */
function findWords(sentences: readonly Word[][], quote: string): string | null {
  for (const words of sentences) {
    const span = findQuote(words, quote);
    if (span) {
      const found = words.slice(span.fromWord, span.toWord + 1);
      const isLong = found.length >= FEWEST_WORDS || found.length === words.length;
      if (isLong && found.length <= MAX_QUOTE_WORDS) {
        return found
          .map(({ text }) => text)
          .join(' ')
          .replace(/[,;:]+$/, '');
      }
    }
  }
  return null;
}

/**
 * Cuts the answer into sentences, and each into words in the form `findQuote` takes.
 *
 * @param answer - The answer.
 */
function readSentences(answer: string): Word[][] {
  const sentences: Word[][] = [];
  for (const line of answer.split(/[\r\n\v\f\u0085\u2028\u2029]+/)) {
    let sentence: Word[] = [];
    for (const text of line.split(/\s+/).filter((word) => word !== '')) {
      sentence.push({ text, start: 0, end: 0 });
      if (SENTENCE_END.test(text) && !SHORTENED.test(text)) {
        sentences.push(sentence);
        sentence = [];
      }
    }
    sentences.push(sentence);
  }
  return sentences.filter((sentence) => sentence.length > 0);
}

/**
 * Reads a property of something that may not be an object.
 *
 * @param value - Anything.
 * @param key - The property.
 */
function read(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
