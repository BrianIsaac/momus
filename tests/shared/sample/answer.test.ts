import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../../harness/fixtures.ts';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer.ts';

const fixture = loadAnswers().written.find(({ id }) => id === '06-stalls-before-the-result');

describe('the answer of the sample', () => {
  it('is fixture 06 word for word, with its times and what a person marked in it', () => {
    const { question, asks, words, said, answerEndsAt } = fixture ?? expect.fail('no fixture 06');

    expect(SAMPLE_ANSWER).toEqual({ question, asks, words, said, answerEndsAt });
  });
});
