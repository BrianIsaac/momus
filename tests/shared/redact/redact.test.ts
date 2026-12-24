import { describe, expect, it } from 'vitest';
import { MAX_PASSES, redact, settle } from '../../../shared/redact/redact.ts';

/** Sentences with names or contacts in them, and what must be left. Every person is made up. */
const CAUGHT: readonly (readonly [given: string, left: string])[] = [
  // Names that follow words which announce one.
  ['My manager Sarah asked me to lead it.', 'My manager [name] asked me to lead it.'],
  ['My manager, Xiulan, disagreed.', 'My manager, [name], disagreed.'],
  ['my manager sarah said no', 'my manager [name] said no'],
  ['Our old tech lead Okonkwo left in May.', 'Our old tech lead [name] left in May.'],
  ['My manager at Stripe was Tomasz.', 'My manager at Stripe was [name].'],
  ["Hi, I'm Oluwaseun and I build pipelines.", "Hi, I'm [name] and I build pipelines."],
  ['I am Ngozi Adeyemi, a nurse.', 'I am [name], a nurse.'],
  ['My name is Xiulan Zhao.', 'My name is [name].'],
  ['my name is xiulan zhao and i am a nurse', 'my name is [name] and i am a nurse'],
  ['My manager at Deutsche Bank was Tomasz.', 'My manager at Deutsche Bank was [name].'],
  ['my manager kwabena said no', 'my manager [name] said no'],
  ['I had a friend whose name was Wren.', 'I had a friend whose name was [name].'],
  ["My sister's name is Yui.", "My sister's name is [name]."],
  ['I reported to Kwabena.', 'I reported to [name].'],
  ['A designer called Bronagh drew it.', 'A designer called [name] drew it.'],
  ['I reported to Dr Venkataraman.', 'I reported to Dr [name].'],
  ['Mrs. Osei-Bonsu signed it off.', 'Mrs. [name] signed it off.'],
  [
    'My colleagues Bronagh, Kwabena and Yui helped.',
    'My colleagues [name], [name] and [name] helped.',
  ],
  // Names on their own: at the start, in the middle, two at once, with a surname, owning something.
  ['Priya and I rebuilt the importer.', '[name] and I rebuilt the importer.'],
  ['Bronagh and I rebuilt the importer.', '[name] and I rebuilt the importer.'],
  [
    'We were a week late, so I asked Daniel Whitcombe for two more people and moved the date.',
    'We were a week late, so I asked [name] for two more people and moved the date.',
  ],
  [
    'Tom and Aisha tested it while I wrote the fix.',
    '[name] and [name] tested it while I wrote the fix.',
  ],
  ["I took over Rachel's accounts.", "I took over [name]'s accounts."],
  ['I worked closely with Mark on the rota.', 'I worked closely with [name] on the rota.'],
  ['Grace and I split the work.', '[name] and I split the work.'],
  ["I'm Bronagh, by the way.", "I'm [name], by the way."],
  ['Me and Kwabena wrote it.', 'Me and [name] wrote it.'],
  ['Will told me it was late.', '[name] told me it was late.'],
  ['Me and Mark and Will and Grace shipped it.', 'Me and [name] and [name] and [name] shipped it.'],
  ['I told Sarah, Mark, May and Will.', 'I told [name], [name], [name] and [name].'],
  // Email addresses, written and spoken.
  ['Write to jo.bloggs+work@mail.example.com.', 'Write to [contact].'],
  ['My email is jane at example dot com.', 'My email is [contact].'],
  ['my email is k o f i at example dot co dot uk', 'my email is [contact]'],
  ['It is jane dot smith at example dot com, thanks.', 'It is [contact], thanks.'],
  // Phone numbers.
  ['Call me on 07700 900 123 after six.', 'Call me on [contact] after six.'],
  ['My number is +44 20 7946 0958.', 'My number is [contact].'],
  ['It was (555) 010-0199.', 'It was [contact].'],
  ['My mobile is 9123 4567.', 'My mobile is [contact].'],
  ['my number is oh double seven double oh nine hundred one two three', 'my number is [contact]'],
  ['ring oh seven seven double oh nine oh oh one two three', 'ring [contact]'],
  ['The desk is on 9123 4567.', 'The desk is on [contact].'],
  ['Call me on 91234567.', 'Call me on [contact].'],
  // Web addresses.
  ['See www.example.museum today.', 'See [contact] today.'],
  ['I am on about.me/jane.', 'I am on [contact].'],
  ['See https://example.com/jane?tab=1.', 'See [contact].'],
  ['It is on janesmith.dev, with the code.', 'It is on [contact], with the code.'],
  ['My page is linkedin.com/in/jane-smith.', 'My page is [contact].'],
  ['Have a look at jane smith dot com', 'Have a look at [name] [contact]'],
  // Postal addresses.
  ['I live at 14 Acacia Avenue, Leeds LS1 4AB.', 'I live at [contact].'],
  ['i live at 14 acacia avenue with my sister', 'i live at [contact] with my sister'],
  ['Post it to Flat 3, 22 Old Mill Road.', 'Post it to [contact].'],
  [
    'I live at number 14, and the street is Acacia Avenue.',
    'I live at [contact], and the street is [contact].',
  ],
  [
    'It is 14 Acacia Avenue, which is in Leeds, LS1 4AB.',
    'It is [contact], which is in Leeds, [contact].',
  ],
  ['Block 123 Ang Mo Kio Avenue 6, Singapore 560123', '[contact]'],
  ['Our office was at PO Box 118.', 'Our office was at [contact].'],
];

/** Sentences with nothing to hide, many of which look as though they had. */
const UNTOUCHED: readonly string[] = [
  'I cut the nightly run from 3 hours to 40 minutes.',
  'I will mark the ticket as done, and I may grant access later.',
  'I worked at Oscar for two years.',
  'I joined Dave as its tenth engineer.',
  'We sold it to Albert Health.',
  'We worked with Oscar Health.',
  'The shop was on Baker Street for years.',
  "I'm QA on that team.",
  'Our client Barclays wanted it by Friday.',
  "I'm British and I'm fluent in French.",
  "I'm AWS certified, and I'm Senior Engineer on paper.",
  'My manager approved it on Monday.',
  'My manager also said that it reported to Finance.',
  "I'm Google certified and I'm Kubernetes certified.",
  "I taught at St Mary's School.",
  'My manager Monday morning was not amused.',
  'We served 10 000 000 requests between 2019 and 2023.',
  'From 2019 - 2023 I led the team, on version 10.15.7.',
  'Revenue went from 1,200,000 to 3,450,000 dollars.',
  'We moved from ASP.NET to Node.js and socket.io.',
  'It ran on an M1 8GB laptop and copied files to S3.',
  'We shipped in May, then again in June and August.',
  'I looked at the logs, and at 9 I called the vendor.',
  'I was 10 minutes down the road when it failed.',
  'In 2021 Google Drive went down for us.',
  'I left Google and I joined a hospital.',
  'We started before the dot com bubble.',
  'One, two, three: that was the whole release.',
  'The MR was open for 200 ms, and nobody saw it.',
  'My role as an engineer, in Python, was to test.',
  'The order number is 2023-10-14.',
];

/** What redaction is known to miss. The consent screen says that not every name is caught. */
const MISSED: readonly string[] = [
  'Then Bronagh fixed the build.',
  'i worked with grace on the rota',
  'I worked with Kwabena and Yui.',
  'Kwabena told me it was late.',
  'Find me as @jane_smith.',
];

describe('redact', () => {
  it.each(CAUGHT)('turns "%s" into "%s"', (given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each(UNTOUCHED)('leaves "%s" alone', (sentence) => {
    expect(redact(sentence)).toBe(sentence);
  });

  it.each(MISSED)('does not catch the name or handle in "%s"', (sentence) => {
    expect(redact(sentence)).toBe(sentence);
  });

  it('changes nothing the second time, because the backend redacts again', () => {
    for (const given of [...CAUGHT.map(([sentence]) => sentence), ...UNTOUCHED, ...MISSED]) {
      const once = redact(given);
      expect(redact(once)).toBe(once);
    }
  });

  it('settles well before the bound, on every sentence here and on a long list of names', () => {
    const list = `I told Sarah, ${'Mark, May, Will and Grace and '.repeat(50)}Hope.`;
    for (const given of [...CAUGHT.map(([sentence]) => sentence), ...UNTOUCHED, ...MISSED, list]) {
      expect(settle(given).passes, given).toBeLessThan(MAX_PASSES - 5);
    }
    expect(redact(list)).not.toMatch(/Mark|May|Will|Grace|Hope/);
  });

  it('handles several kinds in one text, line by line', () => {
    expect(redact('Priya Nair\npriya@example.com\n07700 900123\nSkills: SQL, Excel')).toBe(
      '[name]\n[contact]\n[contact]\nSkills: SQL, Excel',
    );
  });

  it('takes a long text without slowing down', () => {
    const texts = [
      'a.'.repeat(30_000),
      '1 '.repeat(30_000),
      'Aa '.repeat(20_000),
      'my '.repeat(20_000),
    ];
    const start = performance.now();
    texts.forEach((text) => {
      redact(text, { ownName: 'Bronagh Quill' });
    });
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('redact, given the name of the person', () => {
  it.each([
    ['Bronagh Quill', 'Then Bronagh fixed it.', 'Then [name] fixed it.'],
    ['Bronagh Quill', 'then bronagh quill fixed it', 'then [name] fixed it'],
    ['Bronagh Quill', "It was Quill's idea.", "It was [name]'s idea."],
    ['José Núñez', 'They asked Nunez and Núñez.', 'They asked [name] and [name].'],
    ['李伟', 'They call me 李伟.', 'They call me [name].'],
    [
      'Will Young',
      'I will hire young people, said Will.',
      'I will hire young people, said [name].',
    ],
    ['An So', 'So I sent an email to An So.', 'So I sent an email to [name].'],
    ['  ', 'Nothing changes here.', 'Nothing changes here.'],
    ['J. (Jo) Smith*', 'Then Smith and Jo left.', 'Then [name] and [name] left.'],
  ])('removes %s from "%s"', (ownName, given, left) => {
    expect(redact(given, { ownName })).toBe(left);
  });

  it('does not find the name inside another word', () => {
    expect(redact('Marketing and remarks', { ownName: 'Mark' })).toBe('Marketing and remarks');
  });
});
