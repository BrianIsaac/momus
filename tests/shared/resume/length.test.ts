import { expect, it } from 'vitest';
import { findLengthFault, MAX_RESUME_LENGTH } from '../../../shared/resume/length';

it('takes a résumé up to the most, without the blanks round it, and says how long a longer one is', () => {
  const longest = 'a'.repeat(MAX_RESUME_LENGTH);

  expect(findLengthFault('')).toBeNull();
  expect(findLengthFault(`\n ${longest} \n`)).toBeNull();
  expect(findLengthFault(`${longest}a`)).toBe(
    'That résumé is too long. It has 15,001 characters, and momus can use 15,000, about five pages. Cut what matters least for this job.',
  );
});
