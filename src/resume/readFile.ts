import { readDocx } from './readDocx';
import { UnreadableFile } from './unreadable';

/** The largest file that is opened, in bytes. A résumé with a photograph in it is far smaller. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** What the page offers to choose from. A person can choose another kind all the same. */
export const FILE_KINDS =
  '.pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown';

const OTHER_KIND =
  'momus can read a PDF, a Word file that ends in .docx, or a plain text file. Paste the text of this one instead.';
const NO_TEXT =
  'momus found no text in that file. It may be a scan or a picture. Paste the text instead.';

/**
 * Reads the text of a résumé. All of it happens in this browser: neither the file nor its name is
 * sent, stored or logged.
 *
 * @param file - The file that was chosen.
 * @returns The text, which is never empty.
 * @throws {UnreadableFile} With a sentence for the person, when there is no text to be had.
 */
export async function readFile(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new UnreadableFile('That file is larger than 10 MB. Paste the text of it instead.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = (await readKind(bytes, file.name))
    .replace(/\r\n?/g, '\n')
    // Control characters are not drawn, and a program may leave some between the words.
    .replace(/(?![\n\t])\p{Cc}/gu, '')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(text)) {
    throw new UnreadableFile(NO_TEXT);
  }
  return text;
}

/**
 * Reads a file by what it starts with, because a name can be wrong. Plain text starts with nothing of
 * its own, so there the name counts.
 *
 * @param bytes - The file.
 * @param name - Its name.
 * @throws {UnreadableFile} When it is of a kind that cannot be read here.
 */
async function readKind(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<string> {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (start.includes('%PDF-')) {
    // It is large, so the page loads it for a PDF alone.
    const { readPdf } = await import('./readPdf');
    return await readPdf(bytes);
  }
  if (start.startsWith('PK')) {
    const text = await readDocx(bytes);
    if (text === null) {
      throw new UnreadableFile(OTHER_KIND);
    }
    return text;
  }
  if (!/\.(?:txt|text|md)$/i.test(name) || start.startsWith('{\\rtf')) {
    throw new UnreadableFile(OTHER_KIND);
  }
  return readPlain(bytes);
}

/**
 * Reads plain text as the program that wrote it may have saved it.
 *
 * @param bytes - The file.
 */
function readPlain(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) {
    return new TextDecoder(first === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
