import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { readPdf } from '../../../src/resume/readPdf';
import { makePdf } from '../../fixtures/resumes/files';

// Without a browser the worker is a file on this computer, and not at an address of the page.
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: join(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
}));

const read = (file: string): Promise<string> => readPdf(new TextEncoder().encode(file));

it('reads every page, line by line', async () => {
  const file = makePdf([['Planner', 'Ran two depots.'], ['Education']]);

  expect(await read(file)).toBe('Planner\nRan two depots.\n\nEducation');
});

it('gives no text for a PDF that has none, as a scan has none', async () => {
  expect((await read(makePdf([[]]))).trim()).toBe('');
});

it.each([
  ['is locked', makePdf([['Planner']], true), 'That PDF is locked with a password.'],
  ['is broken', '%PDF-1.4\nnothing', 'momus could not read that PDF.'],
])('says in plain words when it %s', async (_, file, sentence) => {
  await expect(read(file)).rejects.toMatchObject({
    name: 'UnreadableFile',
    message: `${sentence} Paste the text instead.`,
  });
});
