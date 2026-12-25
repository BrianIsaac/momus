import type { AskedPart } from '../interview/types.ts';
import { MAX_QUESTIONS } from '../interview/types.ts';
import { findQuote } from '../nudge/quotes.ts';
import type { Word } from '../nudge/types.ts';
import { redact } from '../redact/redact.ts';
import { ASKED_PARTS, LEFT_OUT, MAX_QUESTION_LENGTH, MAX_QUOTE_WORDS } from './prompt.ts';

/** The fewest words of a question, and of a quote that is not the whole of a line. */
const FEWEST_WORDS = 3;
/** So many words in a row out of our instructions are a copy of them and no question. */
const COPIED_WORDS = 6;
/** How an interviewer starts when they ask without a question mark. */
const OPENING =
  /(?:^|[.!:,] )(?:tell me|describe|walk me|talk me|take me|give me|explain|share|think of|imagine|suppose)\b/i;
/**
 * The mark at the start of an item of a list, or of a heading. A symbol needs no space after it, nor
 * does a dash or a number before a letter. A sign that is not known here is shown with the item, and
 * still parts it from the line above.
 */
const MARK = new RegExp(
  `^\\s*(?:${[
    '[-*+#\\u2013\\u2014]+(?=\\s|$)',
    '[-\\u2013\\u2014](?=\\p{L})',
    '(?:[\\p{So}\\p{Co}\\u00b7\\u00bb\\u203a\\u2022\\u2023\\u2043\\u2192\\u21d2\\u2219\\u22c5\\u25b7\\u2460-\\u249b\\u2776-\\u2793]\\ufe0f?)+',
    '\\(?(?:\\d{1,2}|[a-z]|[ivx]{1,4})[.)](?=\\s|$)',
    '\\d{1,2}[.)](?=\\p{L})',
    'o(?=\\s)',
  ].join('|')})\\s*`,
  'u',
);
/** Where a line ends, in text from any program. */
const LINE_END = /\r\n?|[\n\v\f\u0085\u2028\u2029]/;
/** How the rest of a wrapped sentence starts: with a small letter, in a bracket or in quotes at most. */
const GOES_ON = /^\s*[("'\u201c\u2018]?\p{Ll}/u;
/** The end of a sentence, and any end after which nothing is wrapped. */
const SENTENCE_END = /[.!?\u2026]["'\u201d\u2019)]*\s*$/;
const STOP = /[.!?\u2026:;]["'\u201d\u2019)]*\s*$/;
/**
 * How long a wrapped line is at least, as a share of the longest line of the post. Letters differ in
 * width and names have been taken out, so wrapped lines are not all of one length.
 */
const FULL_LINE = 0.75;
/** No line shorter than this is wrapped, in characters. Items of a list often are shorter. */
const SHORTEST_WRAPPED = 30;

/** One question of an interview, as it is kept. */
export interface NewQuestion {
  readonly text: string;
  readonly asks: AskedPart[];
  /** The words of the post that prompted it, as the post has them. */
  readonly because: string;
}

/** A reply that is not the JSON that was asked for. Its message holds nothing of the reply. */
export class UnreadableReply extends Error {
  /** Says so in a fixed sentence. */
  constructor() {
    super('The reply does not hold a list of questions.');
    this.name = 'UnreadableReply';
  }
}

/** The text of a post, cut into words. */
interface Post {
  readonly words: readonly Word[];
  /** For each word, the line it stands in, and the run of wrapped lines that line belongs to. */
  readonly places: readonly { readonly line: number; readonly block: number }[];
}

/**
 * Reads the reply of the model and keeps the questions that can be stood behind.
 *
 * A question is dropped when its quote is not in the post, when it does not read as a question, when
 * it holds a way to reach somebody or a copy of our instructions, or when it was asked already. All
 * else in the reply is passed over.
 *
 * @param reply - What the model wrote.
 * @param sent - The text of the post and the instructions, as they were sent.
 * @returns Up to six questions, or none.
 * @throws {UnreadableReply} When the reply holds no list of questions.
 */
export function parseQuestions(
  reply: string,
  sent: { readonly post: string; readonly instructions: string },
): NewQuestion[] {
  const post = readPost(sent.post);
  const instructions = toWords(sent.instructions);
  const kept = new Map<string, NewQuestion>();
  for (const item of readItems(reply)) {
    const question = readQuestion(item, post);
    const key = question?.text.toLowerCase() ?? '';
    if (question && !kept.has(key) && !isCopied(question.text, instructions)) {
      kept.set(key, question);
    }
  }
  return [...kept.values()].slice(0, MAX_QUESTIONS);
}

/**
 * Finds the list of questions in a reply.
 *
 * @param reply - What the model wrote.
 * @throws {UnreadableReply} When there is none.
 */
function readItems(reply: string): unknown[] {
  let value: unknown;
  try {
    value = JSON.parse(reply);
  } catch {
    // What JSON.parse says repeats a part of the reply, so it is not passed on.
    throw new UnreadableReply();
  }
  const items = read(value, 'questions');
  if (!Array.isArray(items)) {
    throw new UnreadableReply();
  }
  return items;
}

/**
 * Reads one question of the reply.
 *
 * @param item - One item of the list, which can be anything.
 * @param post - The post its quote has to be in.
 * @returns The question, or null when it is not one to keep.
 */
function readQuestion(item: unknown, post: Post): NewQuestion | null {
  const [text, asks, because] = ['text', 'asks', 'because'].map((key) => read(item, key));
  if (typeof text !== 'string' || typeof because !== 'string' || !Array.isArray(asks)) {
    return null;
  }
  const asked = text
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const quote = findLine(post, because);
  if (!isQuestion(asked) || quote === null || asks.some((part) => !ASKED_PARTS.includes(part))) {
    return null;
  }
  return { text: asked, asks: ASKED_PARTS.filter((part) => asks.includes(part)), because: quote };
}

/**
 * Tells whether a text reads as one question and holds no name, no address and no mark of ours.
 *
 * @param text - What the model calls a question.
 */
function isQuestion(text: string): boolean {
  return (
    text.length <= MAX_QUESTION_LENGTH &&
    toWords(text).length >= FEWEST_WORDS &&
    (/[?？]$/.test(text) || OPENING.test(text)) &&
    !/\[(?:name|contact|left-out)\]/i.test(text) &&
    redact(text) === text
  );
}

/**
 * Finds the words of the post that a question quotes. They stand in one line, or in lines that
 * `numberBlocks` takes for one wrapped sentence or more. A name or a number that was split over two
 * lines was not seen when the post was redacted, so a quote that puts one together is refused.
 *
 * @param post - The post.
 * @param quote - What the model says it copied. Case, punctuation and spacing may differ.
 * @returns The words as the post has them, or null when they are not there, are too many, or are too
 *   few to say what prompted the question.
 */
function findLine({ words, places }: Post, quote: string): string | null {
  const span = findQuote(words, quote);
  if (!span || places[span.fromWord]?.block !== places[span.toWord]?.block) {
    return null;
  }
  const found = words.slice(span.fromWord, span.toWord + 1).map(({ text }) => text);
  const isWholeLine =
    places[span.fromWord - 1]?.line !== places[span.fromWord]?.line &&
    places[span.toWord + 1]?.line !== places[span.toWord]?.line;
  const isLong = found.length >= FEWEST_WORDS || isWholeLine;
  const line = found.join(' ').replace(/[,;:]+$/, '');
  return isLong &&
    found.length <= MAX_QUOTE_WORDS &&
    !line.includes(LEFT_OUT) &&
    redact(line) === line
    ? line
    : null;
}

/**
 * Tells whether a text repeats a long run of our instructions.
 *
 * @param text - The question.
 * @param instructions - The words of the instructions.
 */
function isCopied(text: string, instructions: readonly Word[]): boolean {
  const words = toWords(text);
  return words.some((_, start) => {
    const run = words.slice(start, start + COPIED_WORDS);
    return (
      run.length === COPIED_WORDS &&
      findQuote(instructions, run.map((word) => word.text).join(' ')) !== null
    );
  });
}

/**
 * Cuts a post into words, and notes where each of them stands.
 *
 * @param text - The post.
 */
function readPost(text: string): Post {
  const lines = text.split(LINE_END);
  const blocks = numberBlocks(lines);
  const words: Word[] = [];
  const places: { line: number; block: number }[] = [];
  for (const [line, written] of lines.entries()) {
    for (const word of toWords(written.replace(MARK, ''))) {
      words.push(word);
      places.push({ line, block: blocks[line] ?? line });
    }
  }
  return { words, places };
}

/**
 * Finds the lines that are one wrapped text. Every other line stands alone, because a list can lose
 * its marks on copying and then looks like any other lines.
 *
 * Lines are taken for wrapped when all of this holds: the first has a mark or does not start with a
 * small letter; each of the others starts with a small letter and has no mark; each but the last is
 * nearly as long as the longest line of the post, is not short, and does not end a sentence or in a
 * colon; and the last ends a sentence.
 *
 * @param lines - The lines of the post.
 * @returns For each line, the number of the first line of its run.
 */
function numberBlocks(lines: readonly string[]): number[] {
  const longest = lines.reduce((most, line) => Math.max(most, line.trim().length), 0);
  const goesOn = (line: string): boolean => GOES_ON.test(line) && !MARK.test(line);
  const shortest = Math.max(longest * FULL_LINE, SHORTEST_WRAPPED);
  const isWrapped = (line: string): boolean => line.trim().length >= shortest && !STOP.test(line);
  const blocks = lines.map((_, index) => index);
  let start = 0;
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1];
    if (next !== undefined && isWrapped(line) && goesOn(next)) {
      continue;
    }
    if (SENTENCE_END.test(line) && !goesOn(lines[start] ?? '')) {
      blocks.fill(start, start, index + 1);
    }
    start = index + 1;
  }
  return blocks;
}

/**
 * Cuts a text into words, in the form `findQuote` takes. A written word has no time.
 *
 * @param text - Any text.
 */
function toWords(text: string): Word[] {
  return text
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => ({ text: word, start: 0, end: 0 }));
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
