import { describe, expect, it } from 'vitest';
import { JudgeFailure } from '../../../shared/nudge/types.ts';

describe('a failure of the judge', () => {
  it('carries its kind beside the reason', () => {
    const failure = new JudgeFailure('malformed', 'The reply is not JSON.');

    expect(failure).toBeInstanceOf(Error);
    expect(failure.kind).toBe('malformed');
    expect(failure.message).toBe('The reply is not JSON.');
    expect(failure.name).toBe('JudgeFailure');
  });
});
