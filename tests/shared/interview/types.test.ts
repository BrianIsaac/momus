import { describe, expect, it } from 'vitest';
import { JUDGE_CALLS_PER_ANSWER, SESSION_LIFETIME_MS } from '../../../shared/interview/types';

describe('the limits of a session', () => {
  it('lasts two hours', () => {
    expect(SESSION_LIFETIME_MS).toBe(7_200_000);
  });

  it('lets the engine ask fifteen times an answer', () => {
    expect(JUDGE_CALLS_PER_ANSWER).toBe(15);
  });
});
