import { describe, expect, it } from 'vitest';
import { FILLERS, HEDGES } from '../../../shared/delivery/wordLists.ts';

describe('the word lists', () => {
  it('hold what the plan names and nothing else', () => {
    expect(FILLERS).toEqual(['um', 'uh', 'you know', 'sort of']);
    expect(HEDGES).toEqual(['I think', 'maybe', 'kind of', 'I guess']);
  });
});
