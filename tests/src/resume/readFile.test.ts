import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { MAX_FILE_BYTES, readFile } from '../../../src/resume/readFile';
import { makePdf, makeZip, wordXml } from '../../fixtures/resumes/files';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: join(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
}));

const OTHER_KIND =
  'momus can read a PDF, a Word file that ends in .docx, or a plain text file. Paste the text of this one instead.';
const NO_TEXT =
  'momus found no text in that file. It may be a scan or a picture. Paste the text instead.';

it('reads a PDF and a Word file by what they hold, whatever they are called', async () => {
  const word = await makeZip(
    'word/document.xml',
    wordXml('<w:p><w:r><w:t>Planner</w:t></w:r></w:p>'),
  );

  expect(await readFile(new File([makePdf([['Planner']])], 'cv'))).toBe('Planner');
  expect(await readFile(new File([word], 'cv.pdf'))).toBe('Planner');
});

it.each([
  ['UTF-8', new TextEncoder().encode('Été\r\n\r\n\r\n\r\nPlanner  \r\n')],
  [
    'UTF-16',
    new Uint8Array([
      0xff,
      0xfe,
      ...new Uint8Array(
        Uint16Array.from('Été\n\nPlanner', (letter) => letter.charCodeAt(0)).buffer,
      ),
    ]),
  ],
  ['Windows-1252', Uint8Array.from('Été\n\nPlanner', (letter) => letter.charCodeAt(0))],
])('reads plain text in %s, with its lines tidied', async (_, bytes) => {
  expect(await readFile(new File([bytes], 'cv.txt'))).toBe('Été\n\nPlanner');
});

it.each([
  ['a picture', new File(['\u0089PNG'], 'cv.png'), OTHER_KIND],
  ['an old Word file', new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], 'cv.doc'), OTHER_KIND],
  ['rich text called plain', new File(['{\\rtf1 Planner}'], 'cv.txt'), OTHER_KIND],
  ['a PDF without text', new File([makePdf([[]])], 'cv.pdf'), NO_TEXT],
  ['an empty file', new File([], 'cv.txt'), NO_TEXT],
  [
    'a file that is too large',
    new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'cv.txt'),
    'That file is larger than 10 MB. Paste the text of it instead.',
  ],
])('refuses %s in plain words', async (_, file, sentence) => {
  await expect(readFile(file)).rejects.toMatchObject({ name: 'UnreadableFile', message: sentence });
});

it('refuses a zip file that is no Word file as another kind', async () => {
  const file = new File([await makeZip('xl/workbook.xml', '<a/>')], 'cv.docx');

  await expect(readFile(file)).rejects.toThrow(OTHER_KIND);
});
