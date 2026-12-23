import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listPages } from '../vite.config';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pages-'));
});

afterEach(() => {
  rmSync(root, { recursive: true });
});

describe('listPages', () => {
  it('builds the app and every bench page in bench mode', () => {
    mkdirSync(join(root, 'bench'));
    writeFileSync(join(root, 'bench', 'voice.html'), '');
    writeFileSync(join(root, 'bench', 'camera.html'), '');
    writeFileSync(join(root, 'bench', 'notes.txt'), '');

    expect(listPages('bench', root)).toEqual([
      join(root, 'index.html'),
      join(root, 'bench', 'camera.html'),
      join(root, 'bench', 'voice.html'),
    ]);
  });

  it('builds the app alone in every other mode', () => {
    mkdirSync(join(root, 'bench'));
    writeFileSync(join(root, 'bench', 'voice.html'), '');

    expect(listPages('production', root)).toEqual([join(root, 'index.html')]);
  });

  it('builds the app when there is no bench page yet', () => {
    expect(listPages('bench', root)).toEqual([join(root, 'index.html')]);
  });
});
