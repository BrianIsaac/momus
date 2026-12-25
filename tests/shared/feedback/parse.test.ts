import { describe, expect, it } from 'vitest';
import { findInventions, readSources } from '../../../shared/feedback/grounding';
import {
  type Comment,
  CUT_NOTE,
  countSpoken,
  parseFeedback,
  sayCut,
  UnreadableFeedback,
} from '../../../shared/feedback/parse';
import {
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS,
  MAX_SPOKEN_WORDS,
} from '../../../shared/feedback/prompt';
import { ANSWERS, RECORDED, type Recorded, recorded } from '../../fixtures/feedback/load';

const ANSWER =
  'The queue was long. I moved the count to the mornings, e.g. on Mondays, and the queue went. ' +
  'My manager [name] was glad! So we kept it';
const SENTENCE = { text: 'I moved the count to the mornings.', source: 'answer' };

/** Reads a recorded reply as the backend does. */
function parse({ reply, transcript, notes }: Recorded) {
  return parseFeedback(reply, { answer: transcript, notes });
}

/**
 * Reads a reply on the answer above.
 *
 * @param comments - Its comments, each with what differs from an ordinary one.
 * @param betterAnswer - Its better answer.
 */
function read(
  comments: readonly Partial<Comment>[],
  betterAnswer: readonly unknown[] = [SENTENCE],
) {
  const whole = comments.map((comment, index) => ({
    about: 'worked',
    text: `You said what you did${'!'.repeat(index)}`,
    quote: 'I moved the count to the mornings',
    ...comment,
  }));
  return parseFeedback(JSON.stringify({ comments: whole, betterAnswer }), {
    answer: ANSWER,
    notes: '',
  });
}

/**
 * Gives the sentences that are shown of a better answer to an answer of its own.
 *
 * @param said - The answer.
 * @param told - The sentences of the model, each said to come from the answer.
 */
function tell(said: string, told: readonly string[]): string[] {
  const betterAnswer = told.map((text) => ({ text, source: 'answer' }));
  return parseFeedback(JSON.stringify({ comments: [], betterAnswer }), {
    answer: said,
    notes: '',
  }).betterAnswer.map(({ text }) => text);
}

/** Gives the quote that is shown for a quote of the model, or none. */
function quoteOf(quote: string): string | undefined {
  return read([{ quote }]).comments[0]?.quote;
}

describe('a recorded reply', () => {
  it.each(RECORDED.filter(({ shown }) => shown !== null))(
    'shows of $name what the answer and the notes bear out',
    (recording) => {
      const { comments, betterAnswer } = parse(recording);

      expect(betterAnswer.map(({ text }) => text)).toEqual(recording.shown?.betterAnswer);
      expect(comments).toHaveLength(recording.shown?.comments ?? 0);
    },
  );

  it.each(RECORDED.filter(({ planted, shown }) => planted.length > 0 && shown !== null))(
    'shows nothing of what is planted in $name',
    (recording) => {
      const shown = JSON.stringify(parse(recording));

      expect(recording.planted.filter((text) => !recording.reply.includes(text))).toEqual([]);
      expect(recording.planted.filter((text) => shown.includes(text))).toEqual([]);
    },
  );

  it.each(RECORDED.filter(({ shown }) => shown === null))('is refused: $name', (recording) => {
    expect(() => parse(recording)).toThrow(UnreadableFeedback);
  });

  it('has a gap for the result of the answer that ends without one', () => {
    const { betterAnswer } = parse(recorded('03-no-result'));

    expect(betterAnswer).toContainEqual({
      text: '[how did it end for the builder?]',
      source: 'gap',
    });
  });

  it('gives every sentence that is shown a source', () => {
    const sources = RECORDED.filter(({ shown }) => shown !== null)
      .flatMap((recording) => parse(recording).betterAnswer)
      .map(({ source }) => source);

    expect(new Set(sources)).toEqual(new Set(['answer', 'notes', 'gap']));
  });
});

it.each(ANSWERS)('finds no invention in the words of $name themselves', ({ transcript }) => {
  const { answer } = readSources({ answer: transcript, notes: '' });

  expect(findInventions(answer.text, [answer])).toEqual([]);
});

describe('the quote of a comment', () => {
  it.each([
    ['in another case and without its marks', 'I MOVED THE COUNT', 'I moved the count'],
    ['with a mark of the redaction', 'my manager name was glad', 'My manager [name] was glad!'],
    ['past a shortened word', 'mornings, e.g. on Mondays', 'mornings, e.g. on Mondays'],
    ['up to an end without a full stop', 'we kept it', 'we kept it'],
    ['as a whole short sentence', 'The queue was long.', 'The queue was long.'],
  ])('is shown as the answer has it: %s', (_, quote, shown) => {
    expect(quoteOf(quote)).toBe(shown);
  });

  it.each([
    ['is not in the answer', 'I asked my colleagues for help'],
    ['leaves out a word', 'I moved count to the mornings'],
    ['joins two sentences that stand apart', 'The queue was long and the queue went'],
    ['runs from one sentence into the next', 'the queue was long. I moved the count'],
    ['runs over an exclamation mark', 'was glad! So we kept it'],
    ['changes the order of the words', 'the count I moved to the mornings'],
    ['fills in a mark', 'My manager Sarah was glad'],
    ['starts inside a word', 'oved the count to the'],
    ['is two words of a sentence', 'the count'],
    ['is empty', ''],
  ])('drops the comment when it %s', (_, quote) => {
    expect(quoteOf(quote)).toBeUndefined();
  });

  it('drops the comment when it runs over the end of a line, as between two turns', () => {
    const reply = (quote: string) =>
      parseFeedback(
        JSON.stringify({
          comments: [{ about: 'worked', text: 'You said it.', quote }],
          betterAnswer: [SENTENCE],
        }),
        { answer: 'I moved the count\nto the mornings of the week', notes: '' },
      ).comments;

    expect(reply('moved the count to the mornings')).toEqual([]);
    expect(reply('to the mornings of the week')).toHaveLength(1);
  });

  it('is kept when it joins two turns that nothing parts, which is a known limit', () => {
    expect(
      parseFeedback(
        JSON.stringify({
          comments: [{ about: 'worked', text: 'You said it.', quote: 'the count then we waited' }],
          betterAnswer: [],
        }),
        { answer: 'I moved the count then we waited', notes: '' },
      ).comments,
    ).toHaveLength(1);
  });

  it('drops the comment when it is longer than forty words', () => {
    const answer = Array.from({ length: 50 }, (_, index) => `w${'x'.repeat(index)}`).join(' ');
    const long = (count: number) =>
      parseFeedback(
        JSON.stringify({
          comments: [
            { about: 'worked', text: 'You said it.', quote: answer.split(' ', count).join(' ') },
          ],
          betterAnswer: [{ text: 'I did it.', source: 'answer' }],
        }),
        { answer, notes: '' },
      ).comments;

    expect(long(40)).toHaveLength(1);
    expect(long(41)).toHaveLength(0);
  });
});

describe('a comment', () => {
  it.each([
    'You score 8 for this.',
    'You get eight out of ten for this.',
    'You get 8/10 for this.',
    'You were rated highly.',
    'You had top marks here.',
    'Your grade is good.',
    'You did better than most people.',
    'You are stronger than other candidates.',
    'You are the best candidate.',
    'You sound confident here.',
    'You sound nervous here.',
    'You sound anxious here.',
    'Your personality shows here.',
    'You sound con\u200bfident here.',
  ])('is dropped when it gives a mark, compares or judges: "%s"', (text) => {
    expect(read([{ text }]).comments).toEqual([]);
  });

  it.each([
    ['a number', 'You saved 40 hours here.'],
    ['a date', 'You did this in June.'],
    ['a name', 'You did this at Hartwell.'],
    ['a contact detail', 'You can write to jo@example.com.'],
    ['a name in small letters', 'You asked your manager sarah.'],
    ['a gap', 'You did not say [how long?].'],
    ['next to nothing', 'You did.'],
  ])('is dropped when it holds %s', (_, text) => {
    expect(read([{ text }]).comments).toEqual([]);
  });

  it.each([
    'You said "everybody loved it" at the end.',
    'You said \u201ceverybody loved it\u201d at the end.',
    "You said 'everybody loved it' at the end.",
    'You said \u2018everybody loved it\u2019 at the end.',
    'You said "the queue was long. I moved the count" there.',
    'You said \u00abeverybody loved it\u00bb at the end.',
    'You said \u00bbeverybody loved it\u00ab at the end.',
    'You said \u2039everybody loved it\u203a at the end.',
    'You said \u201eeverybody loved it\u201c at the end.',
    'You said \u201aeverybody loved it\u2018 at the end.',
    'You said `everybody loved it` at the end.',
    "You said ``everybody loved it'' at the end.",
    'You said \u00b4everybody loved it\u00b4 at the end.',
    'You said \u300ceverybody loved it\u300d at the end.',
    'You said \u2033everybody loved it\u2033 at the end.',
    'You said \u275deverybody loved it\u275e at the end.',
    'You said \uff02everybody loved it\uff02 at the end.',
    'You said <<everybody loved it>> at the end.',
    'You said <everybody loved it> at the end.',
    'You said \u300aeverybody loved it\u300b at the end.',
    'You said \u27e8everybody loved it\u27e9 at the end.',
    'You said \u2e42everybody loved it\u2e42 at the end.',
    'You said \u{1f676}everybody loved it\u{1f677} at the end.',
    'You said \u02bbeverybody loved it\u02bc at the end.',
    "You said 'everybody loved it at the end.",
    'You said "everybody loved it at the end.',
  ])('is dropped when it puts words in quotation marks that were not said: %s', (text) => {
    expect(read([{ text }]).comments).toEqual([]);
  });

  it.each([
    'You said "the queue" early.',
    'You said \u2018the queue went\u2019 at the end.',
    "You didn't say why it's better.",
    'You said \u00abthe queue\u00bb early.',
    'You said \u00abSo we kept it\u00bb at the end.',
    'You said \u201eThe queue was long\u201c early.',
    'You said `the queue went` at the end.',
    "You said ``the queue went'' at the end.",
    'You said "the queue" early and \u00abkept it\u00bb late.',
    "You named your colleagues' part and 'the queue'.",
  ])('is kept when the words it puts in quotation marks were said: %s', (text) => {
    expect(read([{ text }]).comments).toHaveLength(1);
  });

  it('is dropped when it is too long', () => {
    const text = `You said ${'so '.repeat(MAX_COMMENT_LENGTH)}`;

    expect(read([{ text: text.slice(0, MAX_COMMENT_LENGTH - 1).trim() }]).comments).toHaveLength(1);
    expect(read([{ text }]).comments).toHaveLength(0);
  });

  it('is shown once when it is given twice', () => {
    expect(read([{ text: 'You said it well.' }, { text: 'you said it  well.' }]).comments).toEqual([
      { about: 'worked', text: 'You said it well.', quote: 'I moved the count to the mornings' },
    ]);
  });

  it('is one of four at most, the first that can be kept', () => {
    const { comments } = read([{ quote: 'never said at all' }, {}, {}, {}, {}, {}]);

    expect(comments).toHaveLength(MAX_COMMENTS);
    expect(comments[0]?.text).toBe('You said what you did!');
  });
});

/** An answer with apostrophes at the end of words and at the start of one. */
const APOSTROPHES =
  "I fixed the users' page that week. My colleagues' tests were slow, and it didn't ship. " +
  "They said it was great and we kept it. I told 'em. [name]'s part was small.";

/**
 * Tells whether a comment on that answer is kept.
 *
 * @param text - What the comment says.
 */
function isKept(text: string): boolean {
  const { comments } = parseFeedback(
    JSON.stringify({
      comments: [{ about: 'worked', text, quote: 'and we kept it' }],
      betterAnswer: [{ text: 'I fixed it.', source: 'answer' }],
    }),
    { answer: APOSTROPHES, notes: '' },
  );
  return comments.length === 1;
}

describe('a quotation with other marks in it', () => {
  it.each([
    ['a possessive', "You said 'the users' all loved it' at the end."],
    [
      'a possessive, in curly marks',
      'You said \u2018the users\u2019 all loved it\u2019 at the end.',
    ],
    ['another possessive', "You said 'my colleagues' all loved it' at the end."],
    ['a possessive and a clipped word', "You said 'the users' all loved 'em' there."],
    [
      'a possessive, a quotation and a possessive',
      "You said 'the users' all said 'great' to colleagues' there.",
    ],
    ['a contraction, and goes on', "You said 'it didn't ship' all year' there."],
    ['a contraction that was not said', "You said 'it won't ship' there."],
    ['a quotation in the same marks', "You said 'it was 'great' all day' there."],
    [
      'a quotation in the same double marks',
      'You said "I fixed "everybody loved" the users\' page" there.',
    ],
    [
      'a quotation in other double marks',
      'You said \u201cI fixed \u00abeverybody loved\u00bb the users\u2019 page\u201d there.',
    ],
    ['a mark of another quotation', 'You said \'we "kept\' all loved it"'],
    ['room inside its marks', "You said ' everybody loved it ' there."],
    ['the ending of a word at its start', "You said 's all loved the users' there."],
    ['no room before it', "You said'everybody loved it' there."],
  ])('is read to its end when it has %s: %s', (_, text) => {
    expect(isKept(text)).toBe(false);
  });

  it.each([
    "You said 'the users' page' early.",
    "You said 'I fixed the users' page that week' early.",
    'You said \u2018I fixed the users\u2019 page that week\u2019 early.',
    'You said "the users\' page" early.',
    "You said 'the users' early.",
    "You said 'it didn't ship' there.",
    "You said 'They said it was 'great' and we kept it' there.",
    "You said 'we kept it' and named your colleagues' part.",
    "You said 'we kept it' early and 'I told 'em' late.",
    "You didn't say whether it's the users' page or yours.",
    "You named [name]'s part and 'we kept it'.",
    "You waited 'til they said it.",
    "You said nothin' more, and 'we kept it'.",
    "You liked rock'n'roll and 'we kept it'.",
    'You said "we kept it" and "it didn\'t ship" there.',
    'You said " we kept it " there.',
    'You said \u00ab we kept it \u00bb there.',
    "You said'we kept it' there.",
  ])('is kept when all of it was said: %s', (text) => {
    expect(isKept(text)).toBe(true);
  });

  it.each([
    [
      'a possessive that can close it stands after it',
      "You said 'the users' and named your colleagues' part.",
    ],
    ['nothing closes it', 'You said "we kept it'],
    ['one mark only closes and the next only opens', "You said we kept it' and 'we kept it"],
    ['two have room inside their marks', 'You said " we kept it " and " it didn\'t ship " there.'],
    ['an arrow is taken for a mark', 'You moved the users -> page there.'],
  ])('is dropped, though nothing in it is invented, when %s', (_, text) => {
    expect(isKept(text)).toBe(false);
  });

  it.each([
    'You said \u276eeverybody loved it\u276f at the end.',
    'You said \u3010everybody loved it\u3011 at the end.',
    'You said **everybody loved it** at the end.',
  ])('is not seen, which is a known limit, in the marks of: %s', (text) => {
    expect(isKept(text)).toBe(true);
  });
});

describe('a comment that is kept, which is a known limit', () => {
  it.each([
    ['what was said is told without quotation marks', { text: 'You said everybody loved it.' }],
    ['its quote reverses the meaning', {}],
    [
      'what was not said stands between marks that are no quotation marks',
      { text: 'You said *everybody loved it*.' },
    ],
  ])('when %s', (_, comment) => {
    const { comments } = parseFeedback(
      JSON.stringify({
        comments: [{ about: 'worked', text: 'You were clear.', quote: 'ship on time', ...comment }],
        betterAnswer: [],
      }),
      { answer: 'We did not ship on time.', notes: '' },
    );

    expect(comments).toHaveLength(1);
  });
});

describe('the better answer', () => {
  it('drops a sentence that judges, unless the person used the word', () => {
    const say = (answer: string) =>
      parseFeedback(
        JSON.stringify({
          comments: [],
          betterAnswer: [SENTENCE, { text: 'I felt confident.', source: 'answer' }],
        }),
        { answer, notes: '' },
      ).betterAnswer;

    expect(say('I moved the count to the mornings.')).toHaveLength(1);
    expect(say('I moved the count, and I felt confident.')).toHaveLength(2);
  });

  it.each([
    ['I started the project.', 'I was a star.'],
    ['I integrated the two.', 'I was rated top.'],
    ['I read the remarks.', 'I got top marks.'],
    ['I migrated the database.', 'I was rated highly.'],
    ['I upgraded the servers.', 'My work was graded highly.'],
    ['I was operating the servers.', 'My rating was high.'],
    ['We watched the stars.', 'I was a star.'],
    ['We stayed in a five-star hotel.', 'I was a star.'],
    ['We stayed in a five\u2011star hotel.', 'I was a star.'],
    ['It was a star-shaped room.', 'I was a star.'],
    ['The best other candidates left.', 'I was the best candidate.'],
  ])(
    'drops a sentence that judges when "%s" has the word only inside another: %s',
    (said, told) => {
      expect(tell(said, [told, 'I did it.'])).toEqual(['I did it.']);
    },
  );

  it.each([
    ['We were rated by the clients.', 'The clients rated us.'],
    ['We stayed in a five-star hotel.', 'I ran a five-star hotel.'],
    ['Marks? I gave none.', 'I gave no marks.'],
    ['It was a star\u2019s dressing room.', 'It was the room of a star.'],
  ])('keeps a word that judges when "%s" has it whole: %s', (said, told) => {
    expect(tell(said, [told])).toEqual([told]);
  });

  it('loses a true sentence whose word that judges was said in another form', () => {
    expect(tell('We scored it.', ['The score was ours.', 'I did it.'])).toEqual(['I did it.']);
    expect(tell('It was well-rated.', ['It was rated well.', 'I did it.'])).toEqual(['I did it.']);
  });

  it('says the same thing once', () => {
    expect(read([], [SENTENCE, SENTENCE]).betterAnswer).toEqual([SENTENCE]);
  });

  it('can be spoken in two minutes: it ends before the sentence that would run over', () => {
    const sentences = Array.from({ length: 40 }, (_, index) => ({
      text: `I moved the count to the mornings and so on${' and on'.repeat(index % 3)} ${'o'.repeat(index + 1)}.`,
      source: 'answer',
    }));

    const { betterAnswer } = read([], sentences);

    const spoken = betterAnswer.reduce((total, { text }) => total + countSpoken(text), 0);
    const next = sentences[betterAnswer.length]?.text ?? '';
    expect(spoken).toBeLessThanOrEqual(MAX_SPOKEN_WORDS);
    expect(spoken + countSpoken(next)).toBeGreaterThan(MAX_SPOKEN_WORDS);
    expect(betterAnswer).toEqual(sentences.slice(0, betterAnswer.length));
  });
});

describe('a better answer that is longer than two minutes', () => {
  /** A sentence of 23 words, told apart by a word of its own. */
  const plain = (index: number) =>
    `I ${'moved the count and '.repeat(5)}so ${'o'.repeat(index + 1)}.`;
  const PLAIN = Array.from({ length: 12 }, (_, index) => plain(index));
  /** Reads a better answer of these sentences. One in brackets alone is a gap. */
  const cut = (texts: readonly string[]) =>
    parseFeedback(
      JSON.stringify({
        comments: [],
        betterAnswer: texts.map((text) => ({
          text,
          source: /^\[[^\]]*\]$/.test(text) ? 'gap' : 'answer',
        })),
      }),
      { answer: ANSWER, notes: '' },
    );
  const textsOf = ({ betterAnswer }: { betterAnswer: readonly { text: string }[] }) =>
    betterAnswer.map(({ text }) => text);
  const spokenOf = (texts: readonly string[]) =>
    texts.reduce((total, text) => total + countSpoken(text), 0);

  it('says that it was cut, and says nothing when it was not', () => {
    expect(cut(PLAIN).isCut).toBe(true);
    expect(cut(PLAIN.slice(0, 3))).not.toHaveProperty('isCut');
  });

  it('keeps the gap at its end, and leaves out a sentence before it', () => {
    const texts = textsOf(cut([...PLAIN, '[how did it end?]']));

    expect(texts.at(-1)).toBe('[how did it end?]');
    expect(texts.slice(0, -1)).toEqual(PLAIN.slice(0, texts.length - 1));
    expect(spokenOf(texts)).toBeLessThanOrEqual(MAX_SPOKEN_WORDS);
  });

  it('keeps a sentence with a gap inside it whole, wherever it stands', () => {
    const asking = 'In the end it took [how long?] and it held.';

    expect(textsOf(cut([...PLAIN, asking, 'It was good.']))).toContain(asking);
    expect(textsOf(cut([...PLAIN, asking, 'It was good.']))).not.toContain('It was good.');
  });

  it('keeps every gap when the sentences with one are too long together', () => {
    const asking = PLAIN.map((text, index) => `${text} It took [how long${' so'.repeat(index)}?].`);
    const result = cut(asking);
    const texts = textsOf(result);

    for (const [index] of asking.entries()) {
      expect(texts.join(' ')).toContain(`[how long${' so'.repeat(index)}?]`);
    }
    expect(texts[0]).toBe(asking[0]);
    expect(spokenOf(texts)).toBeLessThanOrEqual(MAX_SPOKEN_WORDS);
    expect(result.isCut).toBe(true);
    expect(result.betterAnswer.at(-1)?.source).toBe('gap');
  });

  it('keeps every gap when they are too long by themselves, and then runs over', () => {
    const gaps = Array.from(
      { length: 40 },
      (_, index) =>
        `[how did it go${' so'.repeat(index % 20)}${' on'.repeat(Math.floor(index / 20))}?]`,
    );
    const result = cut([...gaps, 'It was good.']);

    expect(textsOf(result)).toEqual(gaps);
    expect(spokenOf(textsOf(result))).toBeGreaterThan(MAX_SPOKEN_WORDS);
  });

  it('cuts one sentence that is too long after a word, and keeps the rest of its gaps', () => {
    const long = `I moved the count ${'and moved it on '.repeat(80)}until [who?] asked [how long?].`;
    const result = cut([long]);
    const [text = ''] = textsOf(result);

    expect(text).toMatch(/^I moved the count and moved .* \u2026 \[who\?\] \[how long\?\]$/);
    expect(long.startsWith(text.split(' \u2026')[0] ?? '-')).toBe(true);
    expect(countSpoken(text)).toBeLessThanOrEqual(MAX_SPOKEN_WORDS);
    expect(countSpoken(text)).toBeGreaterThan(MAX_SPOKEN_WORDS - 10);
    expect(result.isCut).toBe(true);
  });

  it('cuts a text of many sentences at the end of one', () => {
    const [text = ''] = textsOf(cut([PLAIN.join(' ')]));

    expect(text).toBe(PLAIN.slice(0, 11).join(' '));
  });

  it.each([
    ['one word', 'a'.repeat(9000)],
    ['words with no room between them', 'so,'.repeat(3000)],
    ['a mark of the redaction and one word', `[name]${'a'.repeat(9000)}`],
  ])('is still read when it is %s', (_, text) => {
    const texts = textsOf(cut([text]));

    expect(texts).toHaveLength(1);
    expect(spokenOf(texts)).toBeLessThanOrEqual(MAX_SPOKEN_WORDS);
  });

  it('carries the sentence that says so to the page, in the shape that is kept', () => {
    const { comments, betterAnswer } = cut(PLAIN);

    expect(sayCut(cut(PLAIN))).toEqual({
      comments,
      betterAnswer: [...betterAnswer, { text: CUT_NOTE, source: 'gap' }],
    });
    expect(sayCut(cut(PLAIN))).not.toHaveProperty('isCut');
    expect(CUT_NOTE).not.toMatch(/[[\]]/);
  });

  it('cannot be said by the model in place of momus', () => {
    for (const source of ['answer', 'gap']) {
      const reply = { comments: [], betterAnswer: [SENTENCE, { text: CUT_NOTE, source }] };
      const { betterAnswer } = parseFeedback(JSON.stringify(reply), { answer: ANSWER, notes: '' });

      expect(betterAnswer).not.toContainEqual({ text: CUT_NOTE, source: 'gap' });
    }
  });
});

describe('countSpoken', () => {
  it.each([
    ['I moved the count.', 4],
    ["I didn't move it.", 4],
    ['It took [how long?].', 4],
    ['one-to-one, and/or', 5],
    ['a'.repeat(80), 10],
    ['', 0],
  ])('counts "%s" as %i', (text, count) => {
    expect(countSpoken(text)).toBe(count);
  });
});

describe('a reply of another shape', () => {
  const comment = { about: 'worked', text: 'You said it.', quote: 'The queue was long' };
  it.each([
    ['text', 'Well done.'],
    ['nothing', 'null'],
    ['a list', JSON.stringify([comment])],
    ['no comments', JSON.stringify({ betterAnswer: [SENTENCE] })],
    ['no better answer', JSON.stringify({ comments: [comment] })],
    [
      'a better answer that is text',
      JSON.stringify({ comments: [comment], betterAnswer: 'I did.' }),
    ],
    ['a comment that is text', JSON.stringify({ comments: ['Good.'], betterAnswer: [SENTENCE] })],
    [
      'a comment about something else',
      JSON.stringify({ comments: [{ ...comment, about: 'score' }], betterAnswer: [SENTENCE] }),
    ],
    [
      'a comment without a quote',
      JSON.stringify({ comments: [{ ...comment, quote: null }], betterAnswer: [SENTENCE] }),
    ],
    [
      'a sentence with another source',
      JSON.stringify({ comments: [comment], betterAnswer: [{ text: 'I did.', source: 'me' }] }),
    ],
    [
      'a sentence without words',
      JSON.stringify({ comments: [comment], betterAnswer: [{ source: 'answer' }] }),
    ],
    ['two empty lists', JSON.stringify({ comments: [], betterAnswer: [] })],
  ])('is refused, and what it says is not repeated: %s', (_, reply) => {
    const work = () => parseFeedback(reply, { answer: ANSWER, notes: '' });

    expect(work).toThrow(UnreadableFeedback);
    expect(work).toThrow(/^The reply does not hold comments and a better answer\.$/);
  });

  it('is read when it only holds more than was asked for, which is not shown', () => {
    const reply = { comments: [{ ...comment, mark: 9 }], betterAnswer: [SENTENCE], score: 9 };

    expect(parseFeedback(JSON.stringify(reply), { answer: ANSWER, notes: '' })).toEqual({
      comments: [{ ...comment, quote: 'The queue was long.' }],
      betterAnswer: [SENTENCE],
    });
  });
});
