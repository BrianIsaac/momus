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
