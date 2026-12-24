import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The folders whose files must each have a test, and nothing else. */
const SOURCE_FOLDERS = /^(src|convex|shared|harness)\//;

/**
 * Lists the files Git tracks or would track, so ignored files never count.
 *
 * @returns Paths from the root of the repository, without those deleted on disk.
 */
function listFiles(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((path) => path !== '' && existsSync(path));
}

/**
 * Asks Git whether it would leave a path out of a commit.
 *
 * @param path - A path from the root of the repository. It need not exist.
 * @returns True when the path is ignored.
 */
function isIgnored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '--quiet', '--no-index', path]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a Node release or the lowest release of a range.
 *
 * @param text - Three numbers with dots between them, such as `22.18.0`.
 * @returns The three numbers.
 */
function parseRelease(text: string): [number, number, number] {
  const numbers = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!numbers) {
    throw new Error(`"${text}" is not a release this test can read.`);
  }
  return [Number(numbers[1]), Number(numbers[2]), Number(numbers[3])];
}

/**
 * Tells whether a range admits a Node release. It reads `^` and `>=`, joined by `||`, and throws at
 * anything else, so that a range it cannot judge never passes.
 *
 * @param range - What `engines.node` says.
 * @param release - The release, such as `22.18.0`.
 * @returns True when the release is in the range.
 */
function admits(range: string, release: string): boolean {
  const [major, minor, patch] = parseRelease(release);
  return range.split(' || ').some((part) => {
    const sign = part.startsWith('^') ? '^' : '>=';
    const [lowMajor, lowMinor, lowPatch] = parseRelease(part.replace(sign, ''));
    if (major !== lowMajor) {
      return sign === '>=' && major > lowMajor;
    }
    return minor === lowMinor ? patch >= lowPatch : minor > lowMinor;
  });
}

describe('the rules of the repository', () => {
  it('gives every source file a test at the mirrored path', () => {
    const files = new Set(listFiles());
    const untested = [...files]
      .filter((path) => SOURCE_FOLDERS.test(path) && /\.tsx?$/.test(path))
      .filter((path) => !path.startsWith('convex/_generated/') && !path.endsWith('.d.ts'))
      .filter((path) => {
        const mirrored = `tests/${path.replace(/\.tsx?$/, '')}`;
        return !files.has(`${mirrored}.test.ts`) && !files.has(`${mirrored}.test.tsx`);
      });

    expect(untested).toEqual([]);
  });

  it('keeps env files out of Git, apart from the example', () => {
    expect(
      ['.env', '.env.local', '.env.production', 'convex/.env.local'].filter(isIgnored),
    ).toEqual(['.env', '.env.local', '.env.production', 'convex/.env.local']);
    expect(isIgnored('.env.example')).toBe(false);
  });

  it('names the keys in the example without giving any a value', () => {
    const settings = readFileSync('.env.example', 'utf8')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));

    expect(settings.length).toBeGreaterThan(0);
    expect(settings.filter((line) => !/^[A-Z][A-Z0-9_]*=$/.test(line))).toEqual([]);
  });
});

describe('the Node releases that package.json allows', () => {
  const range: string = JSON.parse(readFileSync('package.json', 'utf8')).engines.node;

  it.each([
    ['22.17.1', 'does not run TypeScript without a flag'],
    ['22.18.0', 'is refused by jsdom at the install'],
    ['22.19.0', 'is refused by jsdom at the install'],
    ['22.22.1', 'is refused by jsdom at the install'],
    ['23.0.0', 'does not run TypeScript without a flag'],
    ['23.5.0', 'does not run TypeScript without a flag'],
    ['23.6.0', 'is refused by jsdom and vitest at the install'],
    ['23.11.1', 'is refused by jsdom and vitest at the install'],
    ['24.0.0', 'is refused by jsdom at the install'],
    ['24.14.1', 'is refused by jsdom at the install'],
    ['25.0.0', 'is refused by jsdom and vitest at the install'],
    ['25.9.0', 'is refused by jsdom and vitest at the install'],
    ['27.0.0', 'is not released'],
  ])('leave out %s, which %s', (release) => {
    expect(admits(range, release)).toBe(false);
  });

  it.each(['22.22.2', '22.24.0', '24.15.0', '24.24.0', '26.0.0', '26.15.1'])(
    'include %s',
    (release) => {
      expect(admits(range, release)).toBe(true);
    },
  );
});
