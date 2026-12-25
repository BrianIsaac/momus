import { describe, expect, it } from 'vitest';
import { measureDelivery } from '../../../shared/delivery/measure';
import { buildReport, writeAnswer } from '../../../src/report/buildReport';

const WORDS = 'I led it and maybe it helped.'
  .split(' ')
  .map((text, index) => ({ text, start: index * 400, end: index * 400 + 300 }));

const ANSWER = {
  question: 1,
  text: 'What have you built?',
  transcript: 'I led it and maybe it helped.',
  delivery: measureDelivery({ words: WORDS, specifics: 'notChecked', countFillers: false }),
  feedback: {
    comments: [
      { about: 'worked' as const, text: 'You said who led it.', quote: 'I led it' },
      { about: 'missing' as const, text: 'There is no result.', quote: 'maybe it helped' },
    ],
    betterAnswer: [
      { text: 'I led it.', source: 'answer' as const },
      { text: 'It ran in two towns.', source: 'notes' as const },
      { text: 'It ended with [what was the result?].', source: 'gap' as const },
      { text: 'momus left out part of it.', source: 'gap' as const },
    ],
  },
};

describe('writeAnswer', () => {
  it('writes the question, the words, the review and what could be heard', () => {
    expect(writeAnswer(ANSWER)).toBe(`Question 2: What have you built?

Your answer
I led it and maybe it helped.

What worked and what was missing
- This worked: You said who led it.
  You said: “I led it”
- This was missing: There is no result.
  You said: “maybe it helped”

A better answer
- I led it. (from your answer)
- It ran in two towns. (from your notes)
- It ended with [what was the result?]. (missing, for you to add)
- momus left out part of it.
momus can miss things that are not true, so read this and change them.

Delivery
- Pace: 7 words in 2.7 seconds of speaking, which is 156 words a minute.
- Pauses: No pause of 2 seconds or longer between words.
- Words such as “maybe”: Heard: “maybe” once.
- First concrete point: This answer was not checked for a concrete point, so there is no time to give.`);
  });

  it('says so when there are no words, no review and nothing heard', () => {
    expect(
      writeAnswer({ ...ANSWER, transcript: '', delivery: null, feedback: null }),
    ).toBe(`Question 2: What have you built?

Your answer
There are no words of this answer.

Review
There is no review of this answer.

Delivery
The timings of this answer were lost when the page was loaded again.`);
  });

  it('says so when the review holds no comment and no better answer', () => {
    const text = writeAnswer({ ...ANSWER, feedback: { comments: [], betterAnswer: [] } });

    expect(text).toContain('What worked and what was missing\nThere is no comment on this answer.');
    expect(text).toContain('A better answer\nmomus could not build one from what you said.');
  });
});

describe('buildReport', () => {
  it('puts what the camera counted under its answer, and says nothing where it counted nothing', () => {
    const report = buildReport('A title', [
      { text: 'Question 1: One?', observed: ['Faced the camera for 60% of this answer'] },
      { text: 'Question 2: Two?', observed: [] },
    ]);

    expect(report).toBe(`A title

[name] and [contact] stand where a private detail was taken out.

----------------------------------------

Question 1: One?

Body language
- Faced the camera for 60% of this answer

----------------------------------------

Question 2: Two?
`);
  });
});
