import { describe, expect, it } from 'vitest';
import { redactResume } from '../../../shared/resume/redactResume';
import { RESUME, TAKEN, USED } from '../../fixtures/resumes/resume';

/**
 * Redacts one line of the head of a résumé, below a name and a job.
 *
 * @param line - The line.
 */
function redactHead(line: string): string | undefined {
  return redactResume(`Kwabena Osei\nPlanner\n${line}\n\nExperience\nPlanner`).split('\n')[2];
}

/**
 * Redacts one line that stands below the first heading.
 *
 * @param line - The line.
 */
function redactBody(line: string): string | undefined {
  return redactResume(`Kwabena Osei\nExperience\n${line}`).split('\n')[2];
}

describe('a whole résumé', () => {
  it('loses who the person is and how to reach them, and keeps what they did', () => {
    const left = redactResume(RESUME);

    expect(TAKEN.filter((detail) => left.includes(detail))).toEqual([]);
    expect(USED.filter((fact) => !left.includes(fact))).toEqual([]);
    expect(left.split('\n').slice(0, 5)).toEqual([
      '[name]',
      'Senior Data Engineer',
      '[contact] | [contact] | [contact]',
      'GitHub: [contact] • Portfolio: [contact] • [contact]',
      '[contact]',
    ]);
    expect(redactResume(left)).toBe(left);
  });

  it('still holds a date of birth, which nothing looks for', () => {
    expect(redactResume(RESUME)).toContain('Date of birth: 14 March 1994');
  });

  it('is read in a moment, however it is made', () => {
    const start = performance.now();
    for (const piece of ['A ', 'aa.', ' ', 'Kwabena Osei ', 'x, ']) {
      redactResume(piece.repeat(15_000 / piece.length));
    }

    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('the name on the first line', () => {
  it.each([
    ['WEI LING TAN', '[name]'],
    ['Kwabena Osei-Tutu, PMP', '[name], PMP'],
    ['Kwabena B. van der Osei | Berlin', '[name] | Berlin'],
    ['Name: Kwabena Osei', 'Name: [name]'],
    ['Curriculum Vitae\n\nKwabena Osei', 'Curriculum Vitae\n\n[name]'],
  ])('is taken from "%s"', (head, left) => {
    expect(redactResume(`${head}\nPlanner`)).toBe(`${left}\nPlanner`);
  });

  it.each(['Senior Data Engineer', 'Registered Nurse', 'Planner', 'Work Experience'])(
    'is not "%s"',
    (head) => {
      expect(redactResume(`${head}\nFernhollow Dairy`)).toBe(`${head}\nFernhollow Dairy`);
    },
  );

  it('is taken wherever it stands whole, and a word it shares stays', () => {
    expect(redactResume('Ama Field\nExperience\nField work.\nAMA  FIELD, page 2')).toBe(
      '[name]\nExperience\nField work.\n[name], page 2',
    );
  });
});

describe('a contact detail', () => {
  it.each([
    ['LinkedIn: kwabena-osei', 'LinkedIn: [contact]'],
    ['LinkedIn: kwabs, GitHub: @kwabs', 'LinkedIn: [contact], GitHub: [contact]'],
    ['Website: kwabs.design/work', 'Website: [contact]'],
    ['Address: 7 Rue des Lilas, 75011 Paris', 'Address: [contact]'],
  ])('is taken by its label anywhere: "%s"', (line, left) => {
    expect(redactHead(line)).toBe(left);
    expect(redactBody(line)).toBe(left);
  });

  it.each([
    ['kwabs.studio', '[contact]'],
    ['Berlin • in/kwabena-osei • @kwabs', 'Berlin • [contact] • [contact]'],
    ['GitHub kwabs', 'GitHub [contact]'],
    ['Hauptstrasse 12, 10115 Berlin', '[contact]'],
    ['Flat 4, Rowan House | Berlin', '[contact] | Berlin'],
    ['7 Rue des Lilas, Paris', '[contact]'],
  ])('is taken from the head without one: "%s"', (line, left) => {
    expect(redactHead(line)).toBe(left);
  });

  it.each([
    'Python • Node.js • ASP.NET • GitHub Actions',
    '10 Years Experience • PMP, 2019 • Free from March 2027',
    'London, UK',
  ])('is not in this line of the head: "%s"', (line) => {
    expect(redactHead(line)).toBe(line);
  });

  it.each([
    'Moved the feeds in/out of @tanstack for 12345 orders.',
    'Fernhollow 12, a depot of 10115 pallets',
    'Website: rebuilt the checkout for Fernhollow',
    'GitHub: wrote the checks that every change runs',
  ])('is not in this line of the rest: "%s"', (line) => {
    expect(redactBody(line)).toBe(line);
  });
});
