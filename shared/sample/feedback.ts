import type { Feedback } from '../feedback/parse.ts';

/**
 * The review of the sample's answer. It was written by hand, and no model was asked. A test puts it
 * through the checks that the reply of a model goes through, and all of it comes out.
 */
export const SAMPLE_FEEDBACK: Feedback = {
  comments: [
    {
      about: 'worked',
      text: 'You said which part of the work was yours.',
      quote: 'I took that problem on myself.',
    },
    {
      about: 'worked',
      text: 'You gave the size of the problem in one figure that is easy to picture.',
      quote: 'it turned out four patterns covered nine records in ten.',
    },
    {
      about: 'missing',
      text: 'You did not say how many records there were. Your notes do.',
      quote: 'none of the old object records could be imported',
    },
    {
      about: 'missing',
      text: 'You did not say how long the corrections by hand took.',
      quote: 'I asked the two curators to correct the rest by hand',
    },
  ],
  betterAnswer: [
    {
      text: 'I worked on a new website for a museum that had to be live before a big exhibition opened.',
      source: 'answer',
    },
    { text: 'I was the only developer, and there were 14,000 object records.', source: 'notes' },
    {
      text: 'Three weeks out, none of the old records could be imported, because the dates were written in eleven different ways.',
      source: 'answer',
    },
    {
      text: 'I took that on myself and sorted the records by how the date was written.',
      source: 'answer',
    },
    {
      text: 'Four patterns covered nine records in ten, so I wrote rules for those four patterns.',
      source: 'answer',
    },
    {
      text: 'I asked the two curators to correct the rest by hand, in batches of fifty, with the oddest ones first.',
      source: 'answer',
    },
    { text: '[how long did that take?]', source: 'gap' },
    {
      text: 'I also moved the launch rehearsal forward by two days, to find any trouble while there was still time.',
      source: 'answer',
    },
    { text: 'The rehearsal found two broken pages.', source: 'notes' },
    {
      text: 'We opened on the morning of the exhibition with every record in place.',
      source: 'answer',
    },
    { text: 'The curators have kept using the batches for new objects.', source: 'answer' },
  ],
};

/** The first concrete thing the answer says, picked out by a person who read all of it. */
export const FIRST_POINT = {
  quote:
    'Three weeks out we found that none of the old object records could be imported, because the ' +
    'dates were written in eleven different ways.',
} as const;
