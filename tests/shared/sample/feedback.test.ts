import { describe, expect, it } from 'vitest';
import { measureDelivery } from '../../../shared/delivery/measure.ts';
import { parseFeedback, sayCut } from '../../../shared/feedback/parse.ts';
import { redact } from '../../../shared/redact/redact.ts';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer.ts';
import { SAMPLE_CANDIDATE } from '../../../shared/sample/candidate.ts';
import { FIRST_POINT, SAMPLE_FEEDBACK } from '../../../shared/sample/feedback.ts';

const answer = SAMPLE_ANSWER.words.map(({ text }) => text).join(' ');

describe('the prepared review of the sample', () => {
  it('comes whole through the checks that the reply of a model goes through', () => {
    const reading = parseFeedback(JSON.stringify(SAMPLE_FEEDBACK), {
      answer: redact(answer),
      notes: redact(SAMPLE_CANDIDATE.notes),
    });

    expect(sayCut(reading)).toEqual(SAMPLE_FEEDBACK);
  });

  it('shows what worked, what was missing, both sources and a gap', () => {
    const { comments, betterAnswer } = SAMPLE_FEEDBACK;

    expect(new Set(comments.map(({ about }) => about))).toEqual(new Set(['worked', 'missing']));
    expect(new Set(betterAnswer.map(({ source }) => source))).toEqual(
      new Set(['answer', 'notes', 'gap']),
    );
  });

  it('holds nothing that redaction would take', () => {
    const texts = [...SAMPLE_FEEDBACK.comments, ...SAMPLE_FEEDBACK.betterAnswer];

    for (const { text } of texts) {
      expect(redact(text)).toBe(text);
    }
  });

  it('has a first concrete point that is heard in the answer', () => {
    const { firstPoint } = measureDelivery({
      words: SAMPLE_ANSWER.words,
      specifics: FIRST_POINT,
      countFillers: true,
    });

    expect(firstPoint).toEqual({ afterMs: 6_840, quote: FIRST_POINT.quote });
  });
});
