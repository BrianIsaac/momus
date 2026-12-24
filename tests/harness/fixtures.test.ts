import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAnswers } from '../../harness/fixtures.ts';

describe('loading the labelled answers', () => {
  let folder = '';
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'answers-'));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  /**
   * Saves an answer that holds nothing but its name and origin.
   *
   * @param id - Its name.
   * @param origin - Where it says it comes from.
   */
  function save(id: string, origin?: string): void {
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ id, origin }));
  }

  it('finds the ten written ones, in order', () => {
    const { written } = loadAnswers();

    expect(written).toHaveLength(10);
    expect(written.map(({ id }) => id.slice(0, 2))).toEqual(
      Array.from({ length: 10 }, (_, index) => String(index + 1).padStart(2, '0')),
    );
  });

  it('keeps recorded ones apart', () => {
    save('b', 'recorded');
    save('a', 'written');
    writeFileSync(join(folder, 'notes.txt'), 'Not an answer.');
    const { written, recorded } = loadAnswers(folder);

    expect(written.map(({ id }) => id)).toEqual(['a']);
    expect(recorded.map(({ id }) => id)).toEqual(['b']);
  });

  it('refuses an answer that does not say where it comes from', () => {
    save('a', 'written');
    save('b');

    expect(() => loadAnswers(folder)).toThrow('b.json');
  });

  it('refuses to measure nothing', () => {
    save('a', 'recorded');

    expect(() => loadAnswers(folder)).toThrow('no written answers');
  });
});
