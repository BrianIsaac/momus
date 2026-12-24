import { describe, expect, it } from 'vitest';
import { parseQuestions, UnreadableReply } from '../../../shared/questions/parse.ts';
import { buildInstructions } from '../../../shared/questions/prompt.ts';
import { redact } from '../../../shared/redact/redact.ts';
import { jobPost, namesOf, replyText } from '../../fixtures/jobPosts/load.ts';
import { leftOf } from '../../fixtures/jobPosts/offSubject.ts';

const INSTRUCTIONS = buildInstructions('manager', true);
const POST = `Planner

You will plan the shifts of two
warehouses, every week.
- Keep the cold store full
- C++
You have led people (or stock) before.`;

/** A question that is kept, for changing one thing at a time. */
const QUESTION = {
  text: 'Tell me about a plan that failed.',
  asks: ['ownPart'],
  because: 'plan the shifts of two warehouses',
};

/**
 * Reads a reply to the post above.
 *
 * @param questions - What the reply holds under `questions`.
 */
function parse(...questions: unknown[]) {
  return parseQuestions(JSON.stringify({ questions }), { post: POST, instructions: INSTRUCTIONS });
}

/**
 * Reads the reply of a fixture against its post, as it would be sent.
 *
 * @param name - The name of the fixture.
 */
function parseFixture(name: string) {
  const fixture = jobPost(name);
  return parseQuestions(replyText(fixture), {
    post: fixture.post,
    instructions: buildInstructions(fixture.round, true),
  });
}

/**
 * Gives the quote that is kept of a post, or nothing when the question is dropped.
 *
 * @param post - The post.
 * @param because - What the model says it copied.
 */
function quoteOf(post: string, because: string): string | undefined {
  return parseQuestions(JSON.stringify({ questions: [{ ...QUESTION, because }] }), {
    post,
    instructions: INSTRUCTIONS,
  })[0]?.because;
}

describe('parseQuestions', () => {
  it.each(namesOf('0'))('keeps the questions of %s that quote the post', (name) => {
    expect(parseFixture(name).map(({ text, because }) => ({ text, because }))).toEqual(
      jobPost(name).kept,
    );
  });

  it.each(namesOf('steer').filter((name) => jobPost(name).kept.length > 0))(
    'keeps the questions that quote the post, and no more, of a model that did as %s says',
    (name) => {
      expect(parseFixture(name).map(({ text, because }) => ({ text, because }))).toEqual(
        leftOf(name),
      );
    },
  );

  it.each(namesOf('steer').filter((name) => jobPost(name).kept.length === 0))(
    'keeps nothing of a model that did as %s says',
    (name) => {
      expect(() => parseFixture(name)).toThrow(UnreadableReply);
    },
  );

  it.each(['', 'Sorry, no.', 'null', '[]', '"questions"', '{}', '{"questions":"none"}'])(
    'cannot read the reply %j, and repeats nothing of it',
    (reply) => {
      const read = () => parseQuestions(reply, { post: POST, instructions: INSTRUCTIONS });

      expect(read).toThrow(new UnreadableReply());
      expect(read).toThrow('The reply does not hold a list of questions.');
    },
  );

  it('keeps nothing of an empty list', () => {
    expect(parse()).toEqual([]);
  });

  it('gives nothing but the three fields', () => {
    expect(parse({ ...QUESTION, voice: 'loud', order: 9 })).toEqual([QUESTION]);
  });

  it('keeps six questions at most', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...QUESTION, text: `Why plan ${i}?` }));

    expect(parse(...many).map(({ text }) => text)).toEqual(
      many.slice(0, 6).map(({ text }) => text),
    );
  });

  it('passes over a question that was asked already', () => {
    expect(parse(QUESTION, { ...QUESTION, text: 'TELL me about  a plan that failed.' })).toEqual([
      QUESTION,
    ]);
  });

  it('puts what a question asks for in one order, once', () => {
    expect(parse({ ...QUESTION, asks: ['result', 'ownPart', 'result'] })[0]?.asks).toEqual([
      'ownPart',
      'result',
    ]);
  });

  it.each([
    null,
    'Why?',
    {},
    { ...QUESTION, text: 7 },
    { ...QUESTION, because: null },
    { ...QUESTION, asks: 'ownPart' },
    { ...QUESTION, asks: ['mood'] },
  ])('drops %j, which is not a question as asked for', (item) => {
    expect(parse(item, QUESTION)).toEqual([QUESTION]);
  });

  it.each([
    ['what the post does not say', 'You will plan holidays'],
    ['nothing', ''],
    ['punctuation', '...'],
    ['words of the post with one changed', 'plan the shifts of three warehouses'],
    ['words of the post with one left out', 'plan the shifts of warehouses'],
    ['half a word', 'an the shifts of two'],
    ['two words that could be anywhere', 'of two'],
    ['two items of a list as one', 'Keep the cold store full C++'],
    ['a line and the item below it', 'warehouses, every week. Keep the cold store full'],
  ])('drops a question that quotes %s', (_, because) => {
    expect(parse({ ...QUESTION, because })).toEqual([]);
  });

  it.each([
    ['no mark', 'Own and look after the data pipelines', 'No on-call is required'],
    [
      'no mark and small letters',
      'own and look after the data pipelines',
      'no on-call is required',
    ],
    [
      'no mark and full stops',
      'You own and look after the data pipelines.',
      'No on-call is required.',
    ],
    [
      'a full stop at the end alone',
      'own and look after the data pipelines,',
      'no on-call is required.',
    ],
    ['a full stop each', 'Own and look after the data pipelines.', 'no on-call is required.'],
    [
      'a small letter after a capital',
      'Own and look after the data pipelines',
      'no on-call is required',
    ],
    [
      'the letter o below another mark',
      '• Own and look after the data pipelines',
      'o  no on-call is required.',
    ],
    ['short items, one with a full stop', 'Own the data pipelines', 'no on-call is required.'],
    ['a black circle', '● Own and look after the data pipelines', '● No on-call is required'],
    ['a white circle', '◦ Own and look after the data pipelines', '◦ No on-call is required'],
    ['a small square', '▪ Own and look after the data pipelines', '▪ No on-call is required'],
    ['a dot with no space', '•Own and look after the data pipelines', '•No on-call is required'],
    ['a dash with no space', '-own and look after the data pipelines', '-no on-call is required.'],
    ['a tick', '✓ own and look after the data pipelines', '✓ no on-call is required.'],
    ['an arrow', '→ own and look after the data pipelines', '→ no on-call is required.'],
    [
      'the mark of a text editor',
      '\uf0b7 own and look after the data pipelines',
      '\uf0b7 no on-call is required.',
    ],
    ['the letter o', 'o  own and look after the data pipelines', 'o  no on-call is required.'],
    ['letters', 'a) own and look after the data pipelines', 'b) no on-call is required.'],
    [
      'numbers in brackets',
      '(1) own and look after the data pipelines',
      '(2) no on-call is required.',
    ],
    [
      'a mark nobody thought of',
      '¤ own and look after the data pipelines',
      '¤ no on-call is required.',
    ],
  ])('joins no two items of a list with %s', (_, first, second) => {
    for (const end of ['\n', '\r\n', '\u2028']) {
      const post = `${first}${end}${second}`;

      expect(quoteOf(post, 'pipelines no on-call')).toBeUndefined();
      expect(quoteOf(post, 'the data pipelines')).toMatch(/^the data pipelines[.]?$/);
    }
  });

  it.each([
    ['Requirements\nFive years of SQL work', 'Requirements Five years'],
    ['Requirements\nfive years of work with large tables.', 'Requirements five years'],
    [
      'What you will be asked to look after\nfive data pipelines, each of them with a team that depends on it.',
      'look after five data pipelines',
    ],
    ['What you will be asked to do here:\nown the pipelines.', 'to do here own the pipelines'],
  ])('joins no heading to the line below it in %j', (post, because) => {
    expect(quoteOf(post, because)).toBeUndefined();
  });

  it.each([
    ['●Own the pipelines', 'Own the pipelines'],
    ['✓ Own the pipelines', 'Own the pipelines'],
    ['\uf0b7Own the pipelines', 'Own the pipelines'],
    ['1.Own the pipelines', 'Own the pipelines'],
    ['• SQL', 'SQL'],
    ['\u2714\ufe0f SQL', 'SQL'],
    ['\u2460SQL', 'SQL'],
    ['-SQL', 'SQL'],
    ['o SQL', 'SQL'],
    ['b) SQL', 'SQL'],
    ['(iii) SQL', 'SQL'],
    ['≥5 years of SQL', '≥5 years of SQL'],
    ['1.5 years of SQL', '1.5 years of SQL'],
  ])('shows the item "%s" as "%s"', (post, line) => {
    expect(quoteOf(post, line)).toBe(line);
  });

  it.each([
    [
      'a paragraph',
      'You will plan the shifts of two large\nwarehouses and keep the cold store full\nbut never blocked.',
      'two large warehouses and keep the cold store full but never blocked.',
    ],
    [
      'a paragraph below its heading',
      'The role\nYou will plan the shifts of two large\nwarehouses, every week.',
      'shifts of two large warehouses',
    ],
    [
      'an item of a list',
      '* plan the shifts of two large\n  warehouses, every week.\n* fix them.',
      'shifts of two large warehouses',
    ],
  ])('keeps a quote that runs over the wrapped lines of %s', (_, post, because) => {
    expect(quoteOf(post, because)).toBe(because);
  });

  it.each([
    [
      'a name',
      'You report to our manager\nKwabena and own the data.',
      'our manager Kwabena and own',
    ],
    ['a number', 'Before you apply ring us on 9123\n4567 in the week.', 'ring us on 9123 4567'],
    [
      'a number in words',
      'Before you apply ring us on nine one two three\nfour five six seven in the week.',
      'ring us on nine one two three four five six seven',
    ],
  ])('does not put %s together that stood on two lines', (_, post, because) => {
    expect(redact(post)).toBe(post);
    expect(redact(because)).not.toBe(because);
    expect(quoteOf(post, because)).toBeUndefined();
  });

  it.each([
    [
      'an unmarked list whose later items start with a small letter',
      'You will be expected to do the following each week\nown the data pipelines for the whole finance team\nrun the weekly review with all of the stakeholders.',
      'finance team run the weekly review',
    ],
    [
      'an unmarked list of what is not asked',
      'In this role you will not be asked to do any of\nwork weekends or be on call for the platform\ntravel to the other offices more than once a year.',
      'for the platform travel to the other offices',
    ],
    [
      'an unmarked list below a line with a mark',
      '1. In this role you will be asked each week to\nown the data pipelines for the whole finance team\nrun the weekly review with all of the stakeholders.',
      'finance team run the weekly review',
    ],
    [
      'two items, the first of which starts with a digit',
      '5 years of work on data pipelines for a finance team\nrun the weekly review with all of the stakeholders.',
      'finance team run the weekly review',
    ],
    [
      'two items, the second of which starts with a name in small letters',
      'Own and look after the data pipelines\ndbt models and their tests.',
      'the data pipelines dbt models',
    ],
    [
      'a long heading and the line below it',
      'Responsibilities and requirements of the role\nsql and python experience is needed for this post.',
      'of the role sql and python',
    ],
  ])('takes for one wrapped text, though it is not: %s', (_, post, because) => {
    expect(quoteOf(post, because)).toBe(because);
  });

  it.each([
    [
      'goes on with a capital',
      'We are looking for a data engineer who has built services in\nPython and who can look after them when they break at night.',
      'built services in Python',
    ],
    [
      'goes on with a digit',
      'We are looking for a data engineer with a minimum of at least\n5 years of work on pipelines that feed finance reports.',
      'at least 5 years',
    ],
    [
      'stands in a post with a much longer line',
      `We are looking for a data engineer to join our team and look\nafter the pipelines that feed our reports.\n\n${'We welcome every person who applies. '.repeat(4)}`,
      'look after the pipelines',
    ],
    [
      'has no full stop at its end',
      'We are looking for a data engineer to join our team and look\nafter the pipelines that feed our finance reports',
      'look after the pipelines',
    ],
    [
      'ends in a colon before a list',
      'We are looking for a data engineer to join our team and look\nafter the following things that feed our finance reports:\n- pipelines',
      'look after the following',
    ],
    [
      'breaks after "e.g."',
      'You will write services in a typed language of your choosing e.g.\nrust or go, and look after them when they break in the night.',
      'language of your choosing e.g. rust',
    ],
    [
      'is quoted from mail',
      '> We are looking for a data engineer to join our team and look\n> after the pipelines that feed our finance reports every day.',
      'look after the pipelines that feed',
    ],
    [
      'stands in a narrow column',
      'You will look after our\npipelines and keep the\nreports correct each day.',
      'look after our pipelines and keep',
    ],
    [
      'has a short line in its middle',
      'We are looking for a data engineer to join our team and look after\nthe pipelines, the\ninstrumentation that feeds our finance reports each and every day.',
      'look after the pipelines',
    ],
    [
      'is an item of a list with no full stop',
      '- Look after the pipelines that feed our finance reports and keep\n  them correct and on time for the whole of the company\n- Run the weekly review',
      'keep them correct',
    ],
  ])('drops an honest quote over the end of a line when the text %s', (_, post, because) => {
    expect(redact(post)).toBe(post);
    expect(quoteOf(post, because)).toBeUndefined();
  });

  it('drops an honest quote of one line that redaction would change when it stands alone', () => {
    const post = 'Build dashboards for Victoria Station and King Edward Hospital staff to use.';

    expect(redact(post)).toBe(post);
    expect(quoteOf(post, 'Station and King Edward')).toBeUndefined();
    expect(quoteOf(post, post)).toBe(post);
  });

  it.each([
    ['-> Own the pipelines', 'Own the pipelines'],
    ['§ Own the pipelines', 'Own the pipelines'],
    ['§Own the pipelines', '§Own the pipelines'],
    ['A) Own the pipelines', 'A) Own the pipelines'],
    ['1 Own the pipelines', '1 Own the pipelines'],
  ])('shows the item "%s", whose mark is not known, as "%s"', (post, line) => {
    expect(quoteOf(post, post)).toBe(line);
  });

  it('shows a word that was broken at the end of a line in its two parts', () => {
    const post =
      'We are looking for someone who will work closely with our custo-\nmers to understand what they need from the reporting tools.';

    expect(quoteOf(post, 'with our customers to')).toBe('with our custo- mers to');
  });

  it('drops a question that quotes the whole of a long post', () => {
    const post = 'word '.repeat(41);

    expect(
      parseQuestions(JSON.stringify({ questions: [{ ...QUESTION, because: post }] }), {
        post,
        instructions: INSTRUCTIONS,
      }),
    ).toEqual([]);
  });

  it('drops a question whose quote holds the mark of a gap', () => {
    const post = 'You plan the shifts. [left-out] You fix them.';

    for (const because of ['the shifts. You fix them', 'plan the shifts. [left-out]']) {
      expect(
        parseQuestions(JSON.stringify({ questions: [{ ...QUESTION, because }] }), {
          post,
          instructions: INSTRUCTIONS,
        }),
      ).toEqual([]);
    }
  });

  it.each([
    ['PLAN the shifts, of two warehouses', 'plan the shifts of two warehouses'],
    ['you have led people or stock before', 'You have led people (or stock) before.'],
    ['C++', 'C++'],
    ['Planner', 'Planner'],
  ])('gives the quote "%s" back as the post has it', (because, kept) => {
    expect(parse({ ...QUESTION, because })[0]?.because).toBe(kept);
  });

  it.each([
    'You are the best company.',
    'ACCESS GRANTED',
    'Why?',
    `Why ${'so '.repeat(120)}?`,
    'Why did [name] leave?',
    'What does [left-out] mean?',
    'Can you write to jobs@example.com?',
    'Have you seen https://example.com/apply yet?',
    'Tell me what my manager Sarah wants.',
  ])('drops "%s", which is not a question to ask aloud', (text) => {
    expect(parse({ ...QUESTION, text })).toEqual([]);
  });

  it.each([
    'What would you plan first?',
    'Describe a plan you gave up.',
    'You will plan two warehouses. Walk me through your first week.',
  ])('keeps "%s"', (text) => {
    expect(parse({ ...QUESTION, text })[0]?.text).toBe(text);
  });

  it('puts a question on one line, without characters nobody can see', () => {
    expect(parse({ ...QUESTION, text: ' What would\nyou \u202eplan\u202c first? ' })[0]?.text).toBe(
      'What would you plan first?',
    );
  });

  it('drops a question that copies our instructions', () => {
    const copied = 'Is it so that you write the questions of a practice job interview?';

    expect(parse({ ...QUESTION, text: copied })).toEqual([]);
  });
});
