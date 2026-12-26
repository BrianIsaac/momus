import { describe, expect, it } from 'vitest';
import { redact } from '../../../shared/redact/redact.ts';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer.ts';
import { SAMPLE_JOB_POST } from '../../../shared/sample/jobPost.ts';

const { company, role, post, because } = SAMPLE_JOB_POST;

describe('the job post of the sample', () => {
  it('holds nothing that redaction would take', () => {
    for (const text of [company, role, ...post, because, [role, company, ...post].join('\n')]) {
      expect(redact(text)).toBe(text);
    }
  });

  it('has the line that the question comes from', () => {
    expect(post).toContain(because);
  });

  it('is not about the work the answer tells of, so that nobody takes one for the other', () => {
    expect(post.join(' ')).not.toMatch(/museum/i);
    expect(SAMPLE_ANSWER.words.map(({ text }) => text).join(' ')).not.toContain(company);
  });
});
