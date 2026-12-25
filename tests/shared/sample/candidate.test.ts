import { describe, expect, it } from 'vitest';
import { redact } from '../../../shared/redact/redact.ts';
import { SAMPLE_CANDIDATE } from '../../../shared/sample/candidate.ts';

describe('the candidate of the sample', () => {
  it('holds nothing that redaction would take', () => {
    const { name, about, notes } = SAMPLE_CANDIDATE;

    for (const text of [name, about, notes, `${name}\n${about}\n${notes}`]) {
      expect(redact(text)).toBe(text);
    }
  });

  it('is said to be made up where they are described', () => {
    expect(SAMPLE_CANDIDATE.about).toMatch(/made up/);
  });
});
