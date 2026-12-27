import {
  getDocument,
  GlobalWorkerOptions,
  PasswordException,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { UnreadableFile } from './unreadable';

/**
 * Reads the text of a PDF, in the order in which the file holds it. That is mostly the order in which
 * it is read, but a file with columns can have it otherwise. Pictures and links are not read.
 *
 * The file is given as bytes and opened by a worker that momus serves itself, so nothing is asked of
 * another address.
 *
 * @param data - The file. Its bytes are handed to the worker and gone from here afterwards.
 * @returns The text, which is empty for a scan.
 * @throws {UnreadableFile} When it needs a password or is broken.
 */
export async function readPdf(data: Uint8Array<ArrayBuffer>): Promise<string> {
  GlobalWorkerOptions.workerSrc = workerUrl;
  const opening = getDocument({ data, verbosity: 0 });
  try {
    const pdf = await opening.promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const { items } = await (await pdf.getPage(number)).getTextContent();
      pages.push(
        items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join(''),
      );
    }
    return pages.join('\n\n');
  } catch (error) {
    throw new UnreadableFile(
      error instanceof PasswordException
        ? 'That PDF is locked with a password. Paste the text instead.'
        : 'momus could not read that PDF. Paste the text instead.',
    );
  } finally {
    await opening.destroy();
  }
}
