/** The line of the post that the question comes from. */
const BECAUSE = 'Keep a launch on track when something goes wrong late.';

/** The job post of the sample. The company does not exist. */
export const SAMPLE_JOB_POST: {
  readonly company: string;
  readonly role: string;
  /** Its text, a line at a time. */
  readonly post: readonly string[];
  readonly because: string;
} = {
  company: 'Thistlemoor Maps',
  role: 'Web Developer',
  post: [
    'We draw walking maps for small towns, and our website is older than some of the paths.',
    'Move our routes into a new website before the walking season.',
    BECAUSE,
    'Explain your choices to people who draw maps and do not write code.',
  ],
  because: BECAUSE,
};
