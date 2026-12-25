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

const BRACKETS = /\[[^[\]]*\]/g;
/** What a person has to fill in. A mark of the redaction is none. */
const GAPS = /\[(?!(?:name|contact)\])[^[\]]*\]/g;
/** Marks that open or close a quotation, in the form that `tidy` leaves them in. */
const DOUBLE_MARKS =
  /(?:["\u201c-\u201f\u00ab\u00bb\u2039\u203a\u3008-\u300f\u301d-\u301f\u27e8-\u27eb\u275d\u275e\u2e42\u2033\u2036\u{1f676}-\u{1f678}`<>]|''|\u2018\u2018|\u2019\u2019)+/gu;
const SINGLE_MARKS = /[\u2018-\u201b\u02bb-\u02bd\u02c8\u275b\u275c\u2032\u2035]/g;
/** What can stand right before a mark that opens a quotation, besides nothing. */
const ROOM = /[\s([{\u2010-\u2015-]/;
const IN_WORD = /[\p{L}\p{M}\p{N}]/u;
/** What follows an apostrophe inside a word, as in "didn't", "[name]'s" and "rock'n'roll". */
const ENDINGS = /^(?:s|t|d|m|ll|re|ve|n)(?![\p{L}\p{M}\p{N}])/iu;
/** Words that can start with an apostrophe, and words that can end with one: "users'" and "doin'". */
const CLIPPED = /^(?:em|til|cause|tis|twas|round|bout|\d0s)(?![\p{L}\p{M}\p{N}])/iu;
const HELD_OPEN = /(?:s|in)$/i;

/** What a mark does to the number of open quotations. An apostrophe does nothing to it. */
type Step = 1 | -1 | 0;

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

/** What is said about one answer, as it is read from a reply. */
export interface Reading extends Feedback {
  /** Whether the better answer was longer than two minutes and lost a part. */
  readonly isCut?: true;
}

/** What the page says of a better answer that lost a part. */
export const CUT_NOTE = 'This was longer than two minutes, so momus left out part of it.';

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
): Reading {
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
    ...fitTime(readAnswer(betterAnswer, sources)),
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
    areSaid(readQuotations(text), sentences)
  );
}

/**
 * Tells whether each of some quotations is in one sentence of the answer.
 *
 * @param quotations - The quotations, or null when they could not be read, which gives no.
 * @param sentences - The answer.
 */
function areSaid(quotations: readonly string[] | null, sentences: readonly Word[][]): boolean {
  return (
    quotations?.every((quoted) => sentences.some((words) => findQuote(words, quoted) !== null)) ??
    false
  );
}

/**
 * Lists what a text puts in quotation marks, whichever marks they are.
 *
 * @param text - The text.
 * @returns Everything that can be a quotation, or null when the marks cannot be paired.
 */
function readQuotations(text: string): string[] | null {
  const plain = text.replace(DOUBLE_MARKS, '"').replace(SINGLE_MARKS, "'");
  const double = pairMarks(plain, '"');
  const single = pairMarks(plain, "'");
  return double && single && [...double, ...single];
}

/**
 * Pairs the marks of one form in every way that closes each quotation it opens. An apostrophe at the
 * end of a word can close one or not, so "'the users' all loved it'" is read to its last mark, and a
 * text that can be read in two ways gives the quotations of both.
 *
 * @param text - The text, with its marks in two forms.
 * @param mark - The form to pair.
 * @returns The outermost quotations of all those ways, or null when there is no such way.
 */
function pairMarks(text: string, mark: '"' | "'"): string[] | null {
  const marks = listMarks(text, mark);
  // How many quotations can be open after each mark, if all of them are closed in the end.
  const open = [new Set([0])];
  for (const { steps } of marks.toReversed()) {
    const after = [...(open[0] ?? [])];
    open.unshift(
      new Set(
        steps.flatMap((step) => after.map((depth) => depth - step)).filter((depth) => depth >= 0),
      ),
    );
  }
  if (!open[0]?.has(0)) {
    return null;
  }
  const found = new Set<string>();
  let ways = new Map([['', { depth: 0, from: 0 }]]);
  for (const [index, { at, steps }] of marks.entries()) {
    const next: typeof ways = new Map();
    for (const { depth, from } of ways.values()) {
      for (const step of steps) {
        const now = { depth: depth + step, from: depth === 0 ? at + 1 : from };
        if (open[index + 1]?.has(now.depth)) {
          next.set(now.depth === 0 ? '' : `${now.depth} ${now.from}`, now);
          if (step === -1 && now.depth === 0) {
            found.add(text.slice(from, at));
          }
        }
      }
    }
    ways = next;
  }
  return [...found];
}

/**
 * Finds the marks of one form in a text, each with all that it can do.
 *
 * @param text - The text, with its marks in two forms.
 * @param mark - The form to look for.
 */
function listMarks(text: string, mark: '"' | "'"): { at: number; steps: readonly Step[] }[] {
  return Array.from(text.matchAll(new RegExp(mark, 'g')), ({ index: at }) => {
    const steps = stepsAt(text, at);
    return { at, steps: mark === '"' ? steps : withApostrophe(text, at, steps) };
  });
}

/**
 * Tells what a quotation mark can do by what stands beside it. Between two letters, or with room on
 * both sides, it can open a quotation or close one.
 *
 * @param text - The text.
 * @param at - The place of the mark.
 */
function stepsAt(text: string, at: number): readonly Step[] {
  const before = text[at - 1] ?? ' ';
  const after = text[at + 1] ?? ' ';
  if (IN_WORD.test(after)) {
    return IN_WORD.test(before) ? [1, -1] : [1];
  }
  if (!ROOM.test(before)) {
    return [-1];
  }
  return /\s/.test(after) ? [1, -1] : [1];
}

/**
 * Adds to what a single mark can do that it can be an apostrophe, or leaves only that.
 *
 * @param text - The text.
 * @param at - The place of the mark.
 * @param steps - What it can do as a quotation mark.
 */
function withApostrophe(text: string, at: number, steps: readonly Step[]): readonly Step[] {
  const before = text.slice(0, at);
  const after = text.slice(at + 1);
  const isIn = IN_WORD.test(after.slice(0, 1));
  if (isIn && !ROOM.test(before.slice(-1) || ' ') && ENDINGS.test(after)) {
    return [0];
  }
  const canBe = isIn
    ? IN_WORD.test(before.slice(-1)) || CLIPPED.test(after)
    : HELD_OPEN.test(before);
  return canBe ? [...steps, 0] : steps;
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
 * Makes a better answer fit two minutes. No gap is taken out: the room for the sentences that have
 * one is set aside first, and the others are kept from the first one on. When the sentences with a
 * gap are too long by themselves, the later ones are shortened, down to their gaps. The answer runs
 * over only when the gaps alone do.
 *
 * @param sentences - The better answer.
 */
function fitTime(sentences: readonly GroundedSentence[]): Pick<Reading, 'betterAnswer' | 'isCut'> {
  const add = (total: number, text: string): number => total + countSpoken(text);
  const texts = sentences.map(({ text }) => text);
  if (texts.reduce(add, 0) <= MAX_SPOKEN_WORDS) {
    return { betterAnswer: [...sentences] };
  }
  const hasRoom = texts.filter(hasGap).reduce(add, 0) <= MAX_SPOKEN_WORDS;
  /** What is set aside for a sentence. */
  const least = (text: string): number =>
    !hasGap(text) ? 0 : countSpoken(hasRoom ? text : (text.match(GAPS) ?? []).join(' '));
  let left = MAX_SPOKEN_WORDS - texts.reduce((total, text) => total + least(text), 0);
  let isCut = false as boolean;
  const betterAnswer = sentences.flatMap((sentence): GroundedSentence[] => {
    const { text } = sentence;
    const spoken = countSpoken(text);
    const room = left + least(text);
    if (spoken <= Math.max(room, least(text)) && (hasGap(text) || !isCut)) {
      left = room - spoken;
      return [sentence];
    }
    const isTooLong = spoken > MAX_SPOKEN_WORDS && !isCut;
    isCut = true;
    const short = hasGap(text) || isTooLong ? shorten(text, room) : '';
    left = room - countSpoken(short);
    const isGap = !/[\p{L}\p{N}]/u.test(short.replace(GAPS, ''));
    return short === '' ? [] : [{ text: short, source: isGap ? 'gap' : sentence.source }];
  });
  return { betterAnswer, ...(isCut && { isCut: true as const }) };
}

/** Tells whether a text has a gap to fill. */
function hasGap(text: string): boolean {
  return text.search(GAPS) !== -1;
}

/**
 * Shortens a text to its beginning and every gap of the rest. It ends with a sentence where one ends
 * in the second half of what fits, and otherwise after a word, or inside one of more than 40 characters,
 * with an ellipsis.
 *
 * @param text - The text.
 * @param room - How many words of it can be spoken, with its gaps.
 */
function shorten(text: string, room: number): string {
  const pieces = text.match(/\[[^[\]]*\]|\s+|[^\s[\]]{1,40}/g) ?? [];
  let left = room - countSpoken((text.match(GAPS) ?? []).join(' '));
  let end = 0;
  for (const piece of pieces) {
    left -= hasGap(piece) ? 0 : countSpoken(piece);
    if (left < 0) {
      break;
    }
    end += 1;
  }
  const fits = pieces.slice(0, end).join('');
  const plain = fits.replace(BRACKETS, (found) => 'x'.repeat(found.length));
  const ends = Array.from(plain.matchAll(/\S+/g))
    .filter(([found]) => isSentenceEnd(found))
    .map(({ 0: found, index }) => index + found.length);
  const last = ends.at(-1) ?? 0;
  const start = last * 2 >= fits.length ? fits.slice(0, last) : fits;
  const rest = text.slice(start.length).match(GAPS) ?? [];
  const isOpen = /[\p{L}\p{N}]/u.test(start) && start.length > last;
  return [start.trim(), ...(isOpen ? ['\u2026'] : []), ...rest].filter(Boolean).join(' ');
}

/**
 * Puts the sentence that says that a better answer was cut at the end of it, which is the shape that
 * is kept and drawn. It is the only sentence with the source `gap` that has no brackets.
 *
 * @param reading - What `parseFeedback` gives.
 */
export function sayCut({ comments, betterAnswer, isCut }: Reading): Feedback {
  return {
    comments,
    betterAnswer: isCut ? [...betterAnswer, { text: CUT_NOTE, source: 'gap' }] : betterAnswer,
  };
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
      if (isSentenceEnd(text)) {
        sentences.push(sentence);
        sentence = [];
      }
    }
    sentences.push(sentence);
  }
  return sentences.filter((sentence) => sentence.length > 0);
}

/** Tells whether a sentence ends with a word. */
function isSentenceEnd(word: string): boolean {
  return SENTENCE_END.test(word) && !SHORTENED.test(word);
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
