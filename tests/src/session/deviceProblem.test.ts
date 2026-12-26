import { expect, it } from 'vitest';
import { nameProblem } from '../../../src/session/deviceProblem';

it.each([
  ['NotAllowedError', 'refused'],
  ['SecurityError', 'refused'],
  ['NotFoundError', 'missing'],
  ['OverconstrainedError', 'missing'],
  ['NotReadableError', 'busy'],
  ['AbortError', 'busy'],
  ['NotSupportedError', 'failed'],
])('names %s "%s"', (name, problem) => {
  expect(nameProblem(new DOMException('no', name))).toBe(problem);
});

it('takes anything that is no error for a failure', () => {
  expect(nameProblem('NotAllowedError')).toBe('failed');
});
