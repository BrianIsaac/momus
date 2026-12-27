import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const README = readFileSync('README.md', 'utf8');

/**
 * Takes the line breaks and repeated blanks out of a text.
 *
 * @param text - The text.
 */
function flatten(text: string): string {
  return text.replace(/\s+/g, ' ');
}

it('begins with the one sentence', () => {
  expect(README.split('\n').slice(0, 3)).toEqual([
    '# momus',
    '',
    'Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language.',
  ]);
});

it('links to the demo video in its own paragraph', () => {
  expect(README.split('\n\n')).toContain('Demo video: https://youtu.be/9UzulJMLA4M');
});

it('says of the camera what the landing page says, and that it is counted on the device', () => {
  expect(flatten(README)).toContain(
    'If you turn your camera on and first look into it for three seconds, momus also counts, on ' +
      'your device, how much you faced the camera and how often you looked away for more than ' +
      'three seconds.',
  );
});

it('names only commands, files and settings that exist', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const commands = [...README.matchAll(/^(?:`)?pnpm ([a-z:]+)|`pnpm ([a-z:]+)/gm)].map(
    ([, one, other]) => one ?? other ?? '',
  );
  const files = [...README.matchAll(/`(?:node )?([\w./-]+(?:\/|\.(?:ts|md|example)))`/g)].map(
    ([, path = '']) => path,
  );
  const settings = [...README.matchAll(/`([A-Z]+(?:_[A-Z]+)+)`/g)].map(([, name = '']) => name);

  expect(commands).toContain('check');
  expect(commands.filter((name) => name !== 'install' && !(name in scripts))).toEqual([]);
  expect(files).toContain('harness/run.ts');
  expect(files.filter((path) => !existsSync(path))).toEqual([]);
  expect(settings).toEqual(['DAILY_SPEND_CAP_CENTS']);
  expect(readFileSync('.env.example', 'utf8')).toContain('\nDAILY_SPEND_CAP_CENTS=');
});

it('gives the Node releases that package.json allows', () => {
  const { engines } = JSON.parse(readFileSync('package.json', 'utf8'));

  expect(engines.node).toBe('^22.22.2 || ^24.15.0 || ^26.0.0');
  expect(README).toContain(
    'Node 22.22.2 or later in the 22 line, 24.15 or later in the 24 line, or 26',
  );
});

it('names every service that gets something, and says that the picture and the name go nowhere', () => {
  for (const name of ['AssemblyAI', 'Hedra', 'Firecrawl', 'Convex', 'Sentry']) {
    expect(README).toMatch(new RegExp(`^\\|.*${name}.*\\|$`, 'm'));
  }
  expect(README).toMatch(/^\| Your camera picture \| Nowhere\./m);
  expect(README).toMatch(/^\| The name you give in set-up \| Nowhere\./m);
});

it('says of invented facts what the landing page says, and no more', () => {
  expect(flatten(README)).toContain(
    'It gives no score and does not guess your feelings. It leaves a gap in the better answer for ' +
      'a number, a date or a capitalised name that it does not find in what you said or noted, or in ' +
      'your résumé. It can miss some, and it can get other things wrong.',
  );
  expect(README).not.toMatch(/make up|invent/i);
});

it('says in the words of the consent screen what goes to the model, and who serves the page', () => {
  const consent = flatten(readFileSync('src/screens/Consent.tsx', 'utf8'));
  const typed =
    'what you type, paste or choose from a file other than your name and a link, a job post, notes ' +
    'or your résumé included,';

  expect(consent).toContain(typed);
  expect(README).toMatch(
    new RegExp(
      `^\\| What you say, and ${typed} without .* \\| An AI model hosted by Hedra \\|`,
      'm',
    ),
  );
  expect(consent).toContain('The page is served by Vercel.');
  expect(README).toContain('\n| The page | Served by Vercel | |\n');
});

it('says of no screen that it is still to be built', () => {
  expect(README).not.toMatch(/not built yet|joined up/);
});

it('holds no path of a computer, no address of mail and no key', () => {
  expect(README).not.toMatch(/\/(?:home|Users|data|tmp)\/|[\w.]+@[\w-]+\.\w|\b(?:sk|pk|fc)-\w/);
  expect(README).not.toMatch(/confiden|\p{Extended_Pictographic}|[\u2013\u2014]/iu);
});
