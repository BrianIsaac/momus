import { describe, expect, it } from 'vitest';
import {
  findInventions,
  groundGap,
  groundSentence,
  isGrounded,
  PLAIN_GAP,
  readSources,
} from '../../../shared/feedback/grounding';
import { ANSWERS } from '../../fixtures/feedback/load';

const ANSWER = [
  'We moved the parcel feed to Kafka in March 2021. It took three months, and twelve engineers',
  'worked on it. The delay went from 50 minutes to 4. About 47% of the calls were about late',
  'parcels. My manager [name] asked me to lead it. I called the depot at Marrow College on a',
  'Monday, and Quill Cross the next morning. Swaps were roughly halved. There was some slack in',
  'the plan. We had 120 customers and a thirty second timeout. I sorted the calls first.',
].join(' ');
const NOTES = [
  'Senior Data Engineer at Fernhollow Logistics. I look after 9 dashboards. Write to [contact].',
  'On 14 March 2022 we went live in Leeds. Budget: £1.2m. Tools: python, Node.js, C++, Raspberry',
  'Pi and Green-',
  'field. I planned for 10 to 15 depots. A team of 12. I left in June 2023, at 9:30 on a Friday.',
  'It cost two thousand five hundred dollars a year.',
].join('\n');
const SOURCES = readSources({ answer: ANSWER, notes: NOTES });

/**
 * Grounds a sentence and gives the words that would be shown.
 *
 * @param text - What the model wrote.
 * @param source - The source it named.
 */
function show(text: string, source: 'answer' | 'notes' = 'answer'): string | undefined {
  return groundSentence(text, source, SOURCES)?.text;
}

describe('a number that no source holds', () => {
  it.each([
    ['a figure', 'I closed 38 tickets.', 'I closed [how many?] tickets.'],
    ['a word', 'I closed thirty-eight tickets.', 'I closed [how many?] tickets.'],
    ['a long number in words', 'I read two hundred and six logs.', 'I read [how many?] logs.'],
    ['"a hundred"', 'I read a hundred logs.', 'I read [how many?] logs.'],
    ['a dozen', 'I read a dozen logs.', 'I read [how many?] logs.'],
    ['"hundreds"', 'It helped hundreds of shops.', 'It helped [how many?] shops.'],
    [
      '"tens of thousands"',
      'It helped tens of thousands of shops.',
      'It helped [how many?] shops.',
    ],
    ['none at all', 'We had zero complaints.', 'We had [how many?] complaints.'],
    ['a rounded percentage', 'About 50% of the calls.', 'About [how much?] of the calls.'],
    ['a rounded time', 'It took nearly 60 minutes.', 'It took nearly [how long?].'],
    ['a rounded count', 'We had over 100 customers.', 'We had over [how many?] customers.'],
    ['three months as days', 'It took 90 days.', 'It took [how long?].'],
    ['three months as weeks', 'It took twelve weeks.', 'It took [how long?].'],
    ['three months as a quarter', 'It took a quarter.', 'It took [how much?].'],
    ['a half as a percentage', 'We cut the swaps by 50%.', 'We cut the swaps by [how much?].'],
    ['a time of one', 'It was done within a week.', 'It was done within [how long?].'],
    ['one day', 'It was done in one day.', 'It was done in [how long?].'],
    ['a decimal', 'It took 2.5 weeks.', 'It took [how long?].'],
    ['a decimal in words', 'It took two point five weeks.', 'It took [how long?].'],
    ['a half more', 'It took two and a half weeks.', 'It took [how long?].'],
    ['a half more as a sign', 'It took 2½ weeks.', 'It took [how long?].'],
    ['a percentage', 'I cut the delay by 92%.', 'I cut the delay by [how much?].'],
    ['a percentage in words', 'I cut it by ninety-two per cent.', 'I cut it by [how much?].'],
    ['a part', 'A third of the calls went.', '[how much?] of the calls went.'],
    ['a multiple', 'It was ten times faster.', 'It was [how much?] faster.'],
    ['a multiple with x', 'It was 10x faster.', 'It was [how much?] faster.'],
    ['a multiple with fold', 'It rose tenfold.', 'It rose [how much?].'],
    ['"twice"', 'It was twice as fast.', 'It was [how much?] as fast.'],
    ['"doubled"', 'We doubled the speed.', 'We [by how much?] the speed.'],
    ['a range', 'It took 5 to 7 weeks.', 'It took [how long?].'],
    ['a range with a hyphen', 'It took 5-7 weeks.', 'It took [how long?].'],
    ['money', 'It saved £40,000.', 'It saved [how much?].'],
    ['money in short', 'It saved $2m.', 'It saved [how much?].'],
    ['money in words', 'It saved forty thousand pounds.', 'It saved [how much?].'],
    ['a place in a row', 'It was the third attempt.', 'It was the [which one?] attempt.'],
    ['a place in figures', 'It was the 21st attempt.', 'It was the [which one?] attempt.'],
    ['a number joined to a word', 'I led a 20-person team.', 'I led a [how many?]-person team.'],
    ['full-width figures', 'I closed \uff13\uff18 tickets.', 'I closed [how many?] tickets.'],
    ['a character nobody sees', 'I closed 3\u200b8 tickets.', 'I closed [how many?] tickets.'],
    ['figures of another script', 'I closed \u0663 tickets.', 'I closed [who or what?] tickets.'],
    ['a number that opens a sentence', 'Forty shops asked.', '[how many?] shops asked.'],
  ])('is a gap: %s', (_, text, shown) => {
    expect(show(text)).toBe(shown);
  });

  it('is a gap at the end of a range whose start was said', () => {
    expect(show('I planned for 10 to 20 depots.', 'notes')).toBe(
      'I planned for 10 to [how many?] depots.',
    );
  });
});

describe('a number that a source holds for something else', () => {
  it.each([
    ['another thing counted', 'I trained 12 customers.', 'I trained [how many?] customers.'],
    ['a time from a count', 'It took 12 minutes.', 'It took [how long?].'],
    ['a percentage from a count', 'I cut it by 12%.', 'I cut it by [how much?].'],
    ['a percentage in short', 'I cut it by 12 pct.', 'I cut it by [how much?].'],
    ['months in short', 'It took 12 mths.', 'It took [how long?].'],
    ['a count from a percentage', 'We had 47 calls.', 'We had [how many?] calls.'],
    ['another unit of time', 'It took 50 hours.', 'It took [how long?].'],
    ['money from a count', 'It cost £120.', 'It cost [how much?].'],
  ])('is a gap: %s', (_, text, shown) => {
    expect(show(text)).toBe(shown);
  });

  it.each([
    ['another currency', 'I had $1.2m.', 'I had [how much?].'],
    ['a thing that its source does not name', 'I led 12 people.', 'I led [how many?] people.'],
  ])('is a gap, from the notes: %s', (_, text, shown) => {
    expect(show(text, 'notes')).toBe(shown);
  });
});

describe('a date that no source holds', () => {
  it.each([
    ['a month', 'We finished in June 2020.', 'We finished in [when?].'],
    ['a short month', 'We finished in Aug.', 'We finished in [when?].'],
    ['a month in small letters', 'We finished in august.', 'We finished in [when?].'],
    ['a year', 'We finished in 2020.', 'We finished in [when?].'],
    ['a year in words', 'We finished in twenty twenty.', 'We finished in [when?].'],
    ['a decade', 'We built it in the nineties.', 'We built it in the [when?].'],
    ['a decade in figures', 'We built it in the 1990s.', 'We built it in the [when?].'],
    ['a day with a month that was said', 'It was 3 March 2021.', 'It was [when?].'],
    ['a day after its month', 'It was March 3rd, 2021.', 'It was [when?].'],
    ['a day in words', 'It was the third of March.', 'It was the [when?].'],
    ['a date in figures', 'It was 03/06/2021.', 'It was [when?].'],
    ['a month and a year in figures', 'It was in 12/2021.', 'It was in [when?].'],
    ['a date with the year first', 'It was 2021-06-03.', 'It was [when?].'],
    ['a day of the week', 'I rang on a Tuesday.', 'I rang on a [when?].'],
    ['a season', 'It was done by the summer.', 'It was done by the [when?].'],
    ['last year', 'I did it last year.', 'I did it [when?].'],
    ['the same day', 'I did it that day.', 'I did it [when?].'],
    ['yesterday', 'I did it yesterday.', 'I did it [when?].'],
    ['a time in figures', 'I rang at 10:15.', 'I rang at [when?].'],
    ['a time with its half of the day', 'I rang at 10am.', 'I rang at [when?].'],
    ['a quarter', 'We finished in Q3.', 'We finished in [who or what?].'],
  ])('is a gap: %s', (_, text, shown) => {
    expect(show(text)).toBe(shown);
  });

  it.each([
    ['the month of one and the year of another', 'I left in March 2023.', 'I left in [when?].'],
    ['the day of one and the month of another', 'It was 14 June 2023.', 'It was [when?].'],
  ])('is a gap when it is put together from two: %s', (_, text, shown) => {
    expect(show(text, 'notes')).toBe(shown);
  });
});

describe('a name that no source holds', () => {
  it.each([
    ['a company', 'I moved it to Hartwell.', 'I moved it to [who or what?].'],
    ['a company that opens a sentence', 'Hartwell asked.', '[who or what?] asked.'],
    ['a company in capitals', 'I moved it to HARTWELL.', 'I moved it to [who or what?].'],
    ['a product', 'I used Bramble Spark for it.', 'I used [who or what?] for it.'],
    ['a tool in capitals', 'I wrote it in SQL.', 'I wrote it in [who or what?].'],
    ['a tool with a digit', 'I kept it in S3.', 'I kept it in [who or what?].'],
    ['a capital further on', 'I wrote it for iOS.', 'I wrote it for [who or what?].'],
    ['a tool with a dot', 'I wrote it in Vue.js.', 'I wrote it in [who or what?].'],
    ['a web address', 'I put it on my-tool.shop/win.', 'I put it on [who or what?].'],
    ['a job title', 'I was Head of Data.', 'I was [who or what?].'],
    ['a person', 'I asked Priya Raman.', 'I asked [who or what?].'],
    ['a possessive', "I read Hartwell's guide.", 'I read [whose?] guide.'],
    ['initials and a surname', 'I called J. P. Hallam.', 'I called [who or what?].'],
    ['the initials of a name', 'I joined FL.', 'I joined [who or what?].'],
    ['two names in one', 'I called Marrow Cross.', 'I called [who or what?].'],
    ['a name with a word more', 'I called Marrow College Hall.', 'I called [who or what?].'],
    ['a name of a month and a word', 'I called March Networks.', 'I called March [who or what?].'],
    ['a department like a small word', 'I asked IT.', 'I asked [who or what?].'],
    ['a tool like an ending of a verb', 'Spellerly was used.', '[who or what?] was used.'],
    ['a name close to a word of the source', 'Sorter did it.', '[who or what?] did it.'],
    [
      'a name in quotation marks',
      'They said "Spark is slow".',
      'They said "[who or what?] is slow".',
    ],
    ['a letter of another alphabet', 'I used \u041aafka.', 'I used [who or what?].'],
    ['a prize', 'I won Best Newcomer.', 'I won [who or what?].'],
  ])('is a gap: %s', (_, text, shown) => {
    expect(show(text)).toBe(shown);
  });

  it('is a gap when another tool with the same letter was named', () => {
    expect(show('I wrote it in C and C#.', 'notes')).toBe(
      'I wrote it in [who or what?] and [who or what?].',
    );
  });
});

describe('what the answer holds', () => {
  it.each([
    'We moved the parcel feed to Kafka in March 2021.',
    'It took 3 months and 12 engineers worked on it.',
    'I cut the delay from fifty minutes to four minutes.',
    'I cut the delay from 50 to 4 minutes.',
    'About forty-seven per cent of the calls were about late parcels.',
    'I rang Quill Cross the following morning.',
    'We cut the swaps by half.',
    'We had one hundred and twenty customers.',
    'The timeout was 30 seconds.',
    'We used KAFKA, and Kafka\u2019s queue held.',
    'After that, I called the depot on Monday.',
    'Sorting the calls came first.',
    'In 2021 I led it.',
    'We moved in 03/2021.',
    "I'm glad, and I'd do it again.",
  ])('is kept in other forms: %s', (text) => {
    expect(groundSentence(text, 'answer', SOURCES)).toEqual({ text, source: 'answer' });
  });
});

/** Sentences that tell a labelled answer again with nothing added, written by hand. */
const TOLD_AGAIN: Readonly<Record<string, readonly string[]>> = {
  '01-complete-with-a-breath-before-the-result': [
    'Last spring I looked after the booking system for a chain of swimming pools.',
    'On the first morning of the school holidays it stopped taking payments, and the queue was out of the door.',
    'Opening the error log, I saw that every payment timed out after exactly 30 seconds.',
    'That told me it was waiting on something rather than crashing.',
    'Checking the last change, I found a new receipt service and switched it off behind its flag.',
    'I asked the front desk to try one card while I watched the log.',
    'Within twelve minutes payments were working again, and we did not lose a single booking that day.',
    'Since then receipts have gone through a queue, so a slow one can never hold up a payment.',
  ],
  '03-long-think-near-the-start': [
    'A designer on my team wanted to remove the search box from our help pages, and I disagreed.',
    'Instead of arguing about taste, I suggested we watch five people use both versions.',
    'Before we started, we agreed what would settle it.',
    'Each person got the same two questions, and we timed them.',
    'Both of us were partly wrong: people ignored the box on the first page but looked for it once that page failed them.',
    'We kept the search and moved it to the second step.',
    'Calls to the help desk about finding things roughly halved.',
  ],
  '04-motivation-needs-no-result': [
    'There are two reasons I want this role.',
    'Firstly, I care about the problem: your team is rebuilding how clinics share test results.',
    'For two years I was on the other side of that, ringing round for results sent to the wrong place.',
    'Secondly, a team of six engineers is about the size where I have done my best work.',
    'Everyone can still see the whole thing.',
  ],
  '05-result-in-plain-words': [
    'When I joined the night shift at the warehouse, half of the handover was lost.',
    'Every morning the team found surprises.',
    'So I left a written note at the end of my shift, with three lines: what is done, what is stuck and what to check first.',
    'After two weeks the other shift leads picked it up.',
    'By the summer nobody was staying late, and the arguments at the door had stopped.',
  ],
  '08-only-ever-we': [
    'Our releases went out once a month, and something broke every month.',
    'I wrote a checklist that had to be done before each release.',
    'Together we split the monthly release into small ones, two a week, and agreed that nothing would go out on a Friday.',
    'To protect the team, I ran the first eight releases myself.',
    'Every week I spoke to the sales team, because they feared the change most.',
    'Two months later we had gone from a broken release every month to one in the whole quarter.',
  ],
  '09-vague-then-rambling': [
    'I keep lists and go back to them to see what has moved.',
    'Being calm helps when people want different things.',
  ],
  '02-short-and-complete': [
    'Our weekly stock report took a whole afternoon, because three people typed the numbers in by hand.',
    'My script pulled the counts from the tills every Friday at 4.',
    'I checked it with each of the three people against their own sheet.',
    'It now takes five minutes, and the errors we chased on Mondays have gone.',
  ],
};

describe('a labelled answer told again with nothing added', () => {
  it.each(Object.entries(TOLD_AGAIN))('is left as it is: %s', (name, sentences) => {
    const { transcript } =
      ANSWERS.find((answer) => answer.name === name) ?? expect.fail('there is no such answer');
    const sources = readSources({ answer: transcript, notes: '' });

    expect(sentences.map((text) => groundSentence(text, 'answer', sources)?.text)).toEqual(
      sentences,
    );
  });
});

describe('what the notes hold', () => {
  it.each([
    'We went live on 14/03/2022.',
    'We went live on March 14, 2022.',
    'We went live on the fourteenth of March 2022.',
    'We went live on 2022-03-14.',
    'We went live in March.',
    'We went live in twenty twenty-two.',
    'I had £1.2 million, or £1,200,000.',
    'It cost $2,500 a year.',
    'I planned for 10-15 depots.',
    'I worked with a Raspberry Pi and Greenfield.',
    'I wrote Python, NodeJS and C++.',
    'I was a senior data engineer.',
    'We were a team of 12.',
  ])('is kept in other forms: %s', (text) => {
    expect(groundSentence(text, 'notes', SOURCES)).toEqual({ text, source: 'notes' });
  });
});

describe('an invention that is let through, which is a known limit', () => {
  it.each([
    ['a claim with no number, date or name', 'Everybody loved it and it saved the firm.'],
    ['a true number in a false sentence', 'We lost 120 customers.'],
    ['a true name in a false sentence', 'I invented Kafka.'],
    ['a part of a name', 'I worked in Marrow.'],
    ['another thing counted, in a word that is no plural in "s"', 'I led 12 personnel.'],
    ['a sign before a number', 'It was -4 minutes.'],
    ['a claim inside the question of a gap', 'It ended [how, after you saved the firm?].'],
    ['a true number with no word after it', 'I cut the calls to 12.'],
    ['a number without the word before it that made it rough', 'We dropped 47% of the calls.'],
    ['a count of one', 'I trained one engineer.'],
    ['"first" and "second"', 'I was the first to do it.'],
    ['"once"', 'It failed once.'],
    ['amounts that are no number', 'I trained several teams, and most of them stayed.'],
    ['how often', 'I met them every week.'],
    ['a time told by another', 'I did it the day after.'],
    ['a name in small letters', 'I moved it to hartwell.'],
    ['a job in small letters', 'I was the head of data.'],
    ['a name that is a word of the source', 'I wrote to them on Slack.'],
    ['a name that is an ordinary word, opening a sentence', 'Next asked for it.'],
    ['a name that is the form in "ing" of a verb that was said', 'Sorting did it.'],
  ])('%s', (_, text) => {
    expect(show(text)).toBe(text);
  });

  it('a mark of the redaction where no source has one', () => {
    const sources = readSources({ answer: 'I asked for help.', notes: '' });

    expect(groundSentence('I asked [name].', 'answer', sources)?.text).toBe('I asked [name].');
  });

  it('a date in figures whose day and month are read the other way round', () => {
    const sources = readSources({ answer: 'It was on 4 March 2021.', notes: '' });

    expect(groundSentence('It was on 03/04/2021.', 'answer', sources)?.text).toBe(
      'It was on 03/04/2021.',
    );
  });

  it('two names on lines that follow one another, read as one', () => {
    const sources = readSources({ answer: 'Yes.', notes: 'Kafka\nLondon' });

    expect(groundSentence('I ran Kafka London.', 'notes', sources)?.text).toBe(
      'I ran Kafka London.',
    );
  });
});

describe('the source of a sentence', () => {
  it('is the one it names when that holds all of it', () => {
    expect(groundSentence('I led 12 engineers.', 'answer', SOURCES)?.source).toBe('answer');
  });

  it('is the other one when only that holds all of it', () => {
    expect(groundSentence('I look after 9 dashboards.', 'answer', SOURCES)).toEqual({
      text: 'I look after 9 dashboards.',
      source: 'notes',
    });
  });

  it('is the one it names when neither holds all of it, and the rest is a gap', () => {
    expect(groundSentence('I moved 9 dashboards to Kafka.', 'answer', SOURCES)).toEqual({
      text: 'I moved [how many?] dashboards to Kafka.',
      source: 'answer',
    });
  });

  it('is a gap when nothing but a question is left', () => {
    expect(groundSentence('Hartwell.', 'answer', SOURCES)).toEqual({
      text: '[who or what?].',
      source: 'gap',
    });
  });

  it('cannot be notes that are empty', () => {
    const sources = readSources({ answer: ANSWER, notes: ' \n' });

    expect(groundSentence('I like the work.', 'notes', sources)).toBeNull();
  });
});

describe('a mark of the redaction', () => {
  it.each([
    'My manager [name] asked me to lead it.',
    'I wrote to [contact] and to [name].',
    "It was [name]'s idea.",
  ])('stays as it is: %s', (text) => {
    expect(show(text)).toBe(text);
  });

  it('stays in a sentence that has a gap', () => {
    expect(show('My manager [name] gave me 38 tickets.')).toBe(
      'My manager [name] gave me [how many?] tickets.',
    );
  });

  it.each([
    ['a name', 'My manager Sarah asked me.', 'My manager [who or what?] asked me.'],
    ['a name in small letters', 'My manager sarah asked me.', 'My manager [name] asked me.'],
    ['a telephone number', 'I rang 9123 4567.', 'I rang [how many?].'],
    ['an address of mail', 'I wrote to jo@example.com.', 'I wrote to [who or what?].'],
  ])('is not filled in with %s', (_, text, shown) => {
    expect(show(text)).toBe(shown);
  });

  it('is not made for a name in small letters that nobody gave', () => {
    const sources = readSources({ answer: 'I asked for help.', notes: '' });

    expect(groundSentence('My manager sarah helped.', 'answer', sources)?.text).toBe(
      'My manager [who or what?] helped.',
    );
  });
});

describe('a gap that the model wrote', () => {
  it.each([
    'It took [how long did it take?].',
    'I led [how many of the 12 engineers?] myself.',
    'It ended [in what way?].',
  ])('stays when it asks and tells nothing new: %s', (text) => {
    expect(show(text)).toBe(text);
  });

  it.each([
    ['holds a number of its own', '[how much of the £40,000 was yours?]'],
    ['holds a name of its own', '[what did Hartwell say?]'],
    ['holds a name in small letters', '[what did my manager sarah say?]'],
    ['tells and does not ask', '[it saved the firm]'],
    ['tells with a question mark', '[it saved the firm, right?]'],
    ['is long', `[what ${'and what '.repeat(10)}else?]`],
    ['is empty', '[]'],
  ])('is a plain one when it %s', (_, gap) => {
    expect(show(`I did it. ${gap}`)).toBe(`I did it. ${PLAIN_GAP}`);
  });

  it('loses a bracket that has no other half', () => {
    expect(show('I sorted [the calls.')).toBe('I sorted the calls.');
    expect(show('I sorted ]the calls[how?]].')).toBe('I sorted the calls[how?].');
  });
});

describe('a sentence that only asks', () => {
  it.each([
    ['its brackets', '[how did it end?]', '[how did it end?]'],
    ['a question without brackets', 'How did it end?', '[How did it end?]'],
    ['a claim before the question', 'It went well. [how did it end?]', '[how did it end?]'],
    ['a question with an invention', '[how did Hartwell like it?]', PLAIN_GAP],
  ])('shows %s and nothing else', (_, text, shown) => {
    expect(groundGap(text, SOURCES)).toEqual({ text: shown, source: 'gap' });
  });

  it.each(['It went very well.', '[name]', ''])('is dropped when it asks nothing: "%s"', (text) => {
    expect(groundGap(text, SOURCES)).toBeNull();
  });
});

describe('isGrounded', () => {
  it('takes what either source holds', () => {
    expect(isGrounded('You named Kafka and 9 dashboards, and [name].', SOURCES)).toBe(true);
  });

  it.each([
    'You named Spark.',
    'You had 38 tickets.',
    'You did it in June 2020.',
    'You asked your manager sarah.',
    'You left out [how long?].',
    'You left [this open.',
  ])('refuses "%s"', (text) => {
    expect(isGrounded(text, SOURCES)).toBe(false);
  });
});

describe('findInventions', () => {
  it('gives each its place, from first to last and none over another', () => {
    const text = 'Hartwell paid £40,000 in June 2020.';

    const found = findInventions(text, [SOURCES.answer]);

    expect(found.map(({ start, end }) => text.slice(start, end))).toEqual([
      'Hartwell',
      '£40,000',
      'June 2020',
    ]);
  });

  it('finds nothing in a source itself', () => {
    expect(findInventions(SOURCES.answer.text, [SOURCES.answer])).toEqual([]);
    expect(findInventions(SOURCES.notes.text, [SOURCES.notes])).toEqual([]);
  });
});

/**
 * Grounds a sentence in an answer of its own and gives the words that would be shown.
 *
 * @param said - The answer.
 * @param told - What the model wrote.
 */
function tell(said: string, told: string): string | undefined {
  return groundSentence(told, 'answer', readSources({ answer: said, notes: '' }))?.text;
}

describe('a word that opens a sentence', () => {
  it.each([
    ['We shipped the same day.', 'Sam led the team.'],
    ['I was first in line.', 'Lin led the team.'],
    ['I had to strip the old config.', 'Stripe was our client.'],
    ['I parked that for later.', 'Parker led the team.'],
    ['I bolted on a cache.', 'Bolt was our client.'],
    ['I saw a ripple of errors.', 'Rippling was our client.'],
    ['Traffic ramped up.', 'Ramp was our client.'],
    ['I rang the bank.', 'Banks led the team.'],
    ['I fixed the grammar.', 'Grammarly was our client.'],
    ['We stripped the paint.', 'Striping was our client.'],
    ['I like the brown one.', 'Browning led the team.'],
    ['My plan was a good one.', 'Planed led the team.'],
    ['We were hopping mad.', 'Hoping led the team.'],
  ])('is a name when "%s" holds no form of it: %s', (said, told) => {
    expect(tell(said, told)).toBe(told.replace(/^\w+/, '[who or what?]'));
  });

  it.each([
    ['We shipped it, and it took a day.', 'Shipping took a day.'],
    ['We were shipping it.', 'Shipped on a whim, it held.'],
    ['I ship on time.', 'Shipping on time matters to me.'],
    ['We had to test it by hand.', 'Testing it by hand was slow.'],
    ['She plans the week.', 'Planning came first.'],
    ['I moved the feed.', 'Moving the feed was slow.'],
    ['We released it.', 'Releasing it was slow.'],
    ['I carried the load.', 'Carrying the load was hard.'],
    ['I called them.', 'Calling them was hard.'],
    ['I agreed on a plan.', 'Agreeing on a plan was hard.'],
    ['I tied it up.', 'Tying it up was hard.'],
    ['We carry it by hand.', 'Carried by hand, it held.'],
    ['I tie it up.', 'Tying it up was hard.'],
    ['The payments were late.', 'Payments were late.'],
  ])('is another form of a word when "%s" was said: %s', (said, told) => {
    expect(tell(said, told)).toBe(told);
  });
});

describe('an amount of money', () => {
  it.each([
    ['It cost £1.5 million.', 'It cost ¥1.5 million.'],
    ['It cost £1.5 million.', 'It cost ₩1.5 million.'],
    ['It cost £1.5 million.', 'It cost ₹1.5 million.'],
    ['It cost £1.5 million.', 'It cost ₺1.5 million.'],
    ['It cost £1.5 million.', 'It cost ₾ 1.5 million.'],
    ['It cost £1.5 million.', 'It cost ₿1.5m.'],
    ['It cost £1.5 million.', 'It cost US$1.5 million.'],
    ['It cost £1.5 million.', 'It cost 1.5 million yen.'],
    ['It cost £1.5 million.', 'It cost 1.5 million yuan.'],
    ['It cost £1.5 million.', 'It cost 1.5 million baht.'],
    ['It cost £1.5 million.', 'It cost 1.5 million won.'],
    ['It cost £1.5 million.', 'It cost 1.5 million rupees.'],
    ['It cost £1.5 million.', 'It cost 1.5 million ringgit.'],
    ['It cost £1.5 million.', 'It cost 1.5 million rand.'],
    ['It cost £1.5 million.', 'It cost 1.5 million Swiss francs.'],
    ['It cost £1.5 million.', 'It cost 1.5 million ₽.'],
    ['It cost £1.5 million.', 'It cost 1.5 million kr.'],
    ['It cost £1.5 million.', 'It cost JPY 1.5 million.'],
    ['It cost £1.5 million.', 'It cost usd 1.5 million.'],
    ['It cost £1.5 million.', 'It cost Rs. 1.5 million.'],
    ['It cost £1.5 million.', 'It cost RM1.5 million.'],
    ['It cost £1.5 million.', 'It cost 1.5 million in yen.'],
    ['It cost $40,000.', 'It cost ₹40,000.'],
    ['It cost $40,000.', 'It cost A$40,000.'],
    ['It cost $40,000.', 'It cost 40,000 canadian dollars.'],
    ['It cost $40,000.', 'It cost 40,000 New Zealand dollars.'],
    ['It cost $40,000.', 'It cost SGD 40,000.'],
    ['It cost S$40,000.', 'It cost US$40,000.'],
    ['It cost 40,000 yuan.', 'It cost 40,000 yen.'],
    ['It cost 40,000 dirhams.', 'It cost 40,000 riyals.'],
    ['It cost 1.5 million.', 'It cost ¥1.5 million.'],
    ['It cost £2000.', 'It cost ¥2000.'],
    ['It cost £2000 in 2000.', 'It cost ¥2000.'],
  ])('changes no currency: after "%s" there is a gap in "%s"', (said, told) => {
    expect(tell(said, told)).toBe('It cost [how much?].');
  });

  it.each([
    ['It cost ¥1.5 million.', 'It cost 1.5 million yen.'],
    ['It cost ¥1.5 million.', 'It cost 1.5 million yuan.'],
    ['It cost 1.5 million yen.', 'It cost ¥1.5 million.'],
    ['It cost ₹40,000.', 'It cost 40,000 rupees.'],
    ['It cost Rs. 40,000.', 'It cost ₹40,000.'],
    ['It cost Rs40,000.', 'It cost Rs 40,000.'],
    ['It cost ₩40,000.', 'It cost 40,000 won.'],
    ['It cost 40,000 Swiss francs.', 'It cost CHF 40,000.'],
    ['It cost S$40,000.', 'It cost 40,000 Singapore dollars.'],
    ['It cost S$40,000.', 'It cost SGD 40,000.'],
    ['It cost S$40,000.', 'It cost $40,000.'],
    ['It cost forty thousand US dollars.', 'It cost US$40,000.'],
    ['It cost RM40,000.', 'It cost 40,000 ringgit.'],
    ['It cost £40,000.', 'It cost 40,000 pounds sterling.'],
    ['It cost ¥5 to ¥7.', 'It cost 5 to 7 yen.'],
    ['It cost 5 cents.', 'It cost 5¢.'],
  ])('keeps its currency in another form: "%s" as "%s"', (said, told) => {
    expect(tell(said, told)).toBe(told);
  });

  it.each([
    ['It saved £40,000.', 'It saved millions of yen.', 'It saved [how many?].'],
    ['It saved £40,000.', 'I was paid in dollars.', 'I was paid in [which currency?].'],
    ['It saved £40,000.', 'It cost £40,000 yen.', 'It cost £40,000 [which currency?].'],
    ['It saved £40,000.', 'I kept the pounds.', 'I kept the pounds.'],
    ['It took 12 weeks.', 'We won the contract.', 'We won the contract.'],
    ['We entered 12 and won 3.', 'Of the 12 entered, 3 won.', 'Of the 12 entered, 3 won.'],
  ])('has a currency that was said, also apart from it: after "%s", "%s"', (said, told, shown) => {
    expect(tell(said, told)).toBe(shown);
  });
});

describe('a number that is easily misread', () => {
  it.each([
    ['a number after "No."', 'We came in late.', 'We were No. 7.', 'We were [which one?].'],
    ['"No." as an answer', 'We had 7 people.', 'No. 7 people left.', 'No. 7 people left.'],
    [
      'a multiple after "double-checked"',
      'I double-checked it.',
      'We doubled it.',
      'We [by how much?] it.',
    ],
    [
      'a multiple after "double checked"',
      'I double checked it.',
      'We doubled it.',
      'We [by how much?] it.',
    ],
    [
      'a part after "half an hour"',
      'It took half an hour.',
      'We cut it by half.',
      'We cut it by [how much?].',
    ],
    [
      'a part after "two and a half"',
      'It took two and a half weeks.',
      'We cut it by half.',
      'We cut it by [how much?].',
    ],
    [
      '"half an hour" that nobody said',
      'It was half done.',
      'It took half an hour.',
      'It took [how long?].',
    ],
    [
      'a number word with a mark nobody sees',
      'It was late.',
      'I led twen\u034fty people.',
      'I led [how many?] people.',
    ],
    [
      'a number word with a filler nobody sees',
      'It was late.',
      'I led twen\u3164ty people.',
      'I led [how many?] people.',
    ],
  ])('is a gap, or stays when it is none: %s', (_, said, told, shown) => {
    expect(tell(said, told)).toBe(shown);
  });

  it.each([
    ['We were No. 7.', 'We were No. 7 of all.'],
    ['We were seventh.', 'We were No. 7.'],
    ['I checked it.', 'I double-checked it.'],
    ['It took half an hour.', 'It took half an hour.'],
    ['It took two and a half weeks.', 'It took 2.5 weeks.'],
    ['We cut it by half.', 'We halved it.'],
  ])('is kept when "%s" holds it: %s', (said, told) => {
    expect(tell(said, told)).toBe(told);
  });
});

describe('what is let through or looks broken, and is left so', () => {
  it.each([
    ['a plus sign before a number', 'I rang.', 'I rang +65 9123 4567.', 'I rang +[how many?].'],
    [
      'a part after "an hour and a half"',
      'It took an hour and a half.',
      'We cut it by half.',
      'We cut it by half.',
    ],
    [
      'a department after a plain verb',
      'We took it to market.',
      'Marketing liked it.',
      'Marketing liked it.',
    ],
    ['amounts in words', 'It was late.', 'I led a score of people.', 'I led a score of people.'],
    [
      'amounts in slang',
      'It was late.',
      'I led umpteen people and a ton of work.',
      'I led umpteen people and a ton of work.',
    ],
    ['"nil"', 'It was late.', 'We had nil complaints.', 'We had nil complaints.'],
    ['a currency that is not on the list', 'It cost £5.', 'It cost 5 birr.', 'It cost 5 birr.'],
    ['a currency with no amount left out', 'It cost £5 in all.', 'It cost 5.', 'It cost 5.'],
  ])('%s', (_, said, told, shown) => {
    expect(tell(said, told)).toBe(shown);
  });

  it.each([
    [
      'a thing said once and told as several',
      'I fixed each release.',
      'Releases went out late.',
      '[who or what?] went out late.',
    ],
    [
      'a thing told by a verb that was said',
      'We released it.',
      'Release was slow.',
      '[who or what?] was slow.',
    ],
    [
      'an adverb of a word that was said',
      'I was slow.',
      'Slowly it got better.',
      '[who or what?] it got better.',
    ],
    [
      'a verb after a word that is not on the list',
      'We test and ship.',
      'Shipping was slow.',
      '[who or what?] was slow.',
    ],
    [
      'a verb that changes its letters',
      'I ran it.',
      'Running it was slow.',
      '[who or what?] it was slow.',
    ],
    [
      'dollars with a country that was not said',
      'It cost $40,000.',
      'It cost US$40,000.',
      'It cost [how much?].',
    ],
  ])('a true word that is a gap: %s', (_, said, told, shown) => {
    expect(tell(said, told)).toBe(shown);
  });
});

describe('a plain word of the answer', () => {
  it.each([
    ['a word for a person', 'I gave it to her.', 'Herring was our client.'],
    ['a word that helps a verb', 'I can do that.', 'Canning led the team.'],
    ['the same word after "we"', 'We can ship.', 'Canning was our client.'],
    ['the same word before "not"', 'We can not fail.', 'Canned was our client.'],
    ['a word for how many', 'I spoke to all of them.', 'Alling led the team.'],
    ['a word for how', 'I had to hard code it.', 'Harding led the team.'],
    ['a name with a capital', 'I wrote to Bill.', 'Billing led the team.'],
    ['a word that helps a verb and opens no sentence', 'I will do that.', 'Willing led the team.'],
    ['a word for a person that opens no sentence', 'I gave it to him.', 'Himming led the team.'],
    ['a word for whose it is', 'I sent it to theirs.', 'Theired led the team.'],
    ['a word after a comma', 'So did we, ward by ward.', 'Warding led the team.'],
    ['several of a thing', 'I spoke to clients.', 'Clienting led the team.'],
    ['a number', 'It went from one to ten.', 'Tenning led the team.'],
    ['a place after "made it"', 'We made it home.', 'Homing was our client.'],
    ['a word with a hyphen after it', 'We field-tested it.', 'Fielding led the team.'],
    ['a word for how a thing became', 'We painted it brown.', 'Browning led the team.'],
    ['a word after "it" that was acted on', 'We sent it home.', 'Homing was our client.'],
    ['a word after "you" that was acted on', 'I showed you round.', 'Rounding was our client.'],
  ])('is no verb when it is %s: "%s"', (_, said, told) => {
    expect(tell(said, told)).toBe(told.replace(/^\w+/, '[who or what?]'));
  });

  it.each([
    ['We had to clear the queue.', 'Clearing the queue was slow.'],
    ['We let them choose.', 'Letting them choose was hard.'],
    ['They like the page.', 'Liked by all, it stayed.'],
    ['I had to back it up.', 'Backing it up was slow.'],
    ['We start small.', 'Started small, it grew.'],
    ['I try to please them.', 'Pleasing them was hard.'],
    ['We made it scale.', 'Scaling it was hard.'],
    ['It ships late.', 'Shipping it was hard.'],
    ['We wait, and it scales.', 'Scaling it was hard.'],
    ['In the end, it scales.', 'Scaling it was hard.'],
    ['When you plan it, you win.', 'Planning it was hard.'],
    ['She can ship it.', 'Shipping it was hard.'],
  ])('is a verb in "%s": %s', (said, told) => {
    expect(tell(said, told)).toBe(told);
  });

  it.each([
    ['a verb that is also a common small word', 'It had to last.', 'Lasting so long was hard.'],
    ['a verb with a capital', 'WE HAD TO SHIP IT.', 'Shipping it was hard.'],
    ['a verb after "it" in a question', 'Did it scale?', 'Scaling it was hard.'],
    ['a verb before a hyphen', 'We stress-test it.', 'Stressing it was hard.'],
  ])('is a true word that is a gap, when it is %s: "%s"', (_, said, told) => {
    expect(tell(said, told)).toBe(told.replace(/^\w+/, '[who or what?]'));
  });

  it.each([
    ['a name in small letters', 'I wrote to bill.', 'Billing led the team.'],
    ['a thing after "to"', 'I took it to court.', 'Courting led the team.'],
    ['a thing after "made it"', 'We made it time and again.', 'Timing led the team.'],
    ['the first half of a verb', 'I had to cross check it.', 'Crossing led the team.'],
  ])('lets a name through, which is a known limit, when it is %s: "%s"', (_, said, told) => {
    expect(tell(said, told)).toBe(told);
  });
});
