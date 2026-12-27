import { UnreadableFile } from './unreadable';

/** Where a Word file keeps its text. */
const DOCUMENT = 'word/document.xml';
/** The most that is unpacked, in bytes, so that a small file cannot fill the memory of the page. */
const MAX_UNPACKED_BYTES = 20 * 1024 * 1024;
/** The marks at which the list of a zip file ends, and at which each of its items starts. */
const LIST_END = 0x06054b50;
const LIST_ITEM = 0x02014b50;
const LIST_END_BYTES = 22;
const LIST_ITEM_BYTES = 46;
const FILE_HEAD_BYTES = 30;
/** How a file in a zip file can be packed: as it is, or by "deflate". Word uses no other way. */
const STORED = 0;
const DEFLATED = 8;

/**
 * Parts whose text is not read: settings of a paragraph, what was moved away, and the second copy of
 * a text box that Word keeps for older programs.
 */
const PASSED_OVER = new Set(['pPr', 'rPr', 'moveFrom', 'Fallback']);
const BROKEN = 'momus could not read that Word file. Paste the text instead.';

/**
 * Reads the text of a Word file, which is a zip file with XML in it. The browser can unpack and read
 * both. The lines at the top and bottom of each page, notes, comments and pictures are not read.
 *
 * @param bytes - A zip file.
 * @returns The text, or null when the zip file is no Word file.
 * @throws {UnreadableFile} When it is broken or unpacks to too much.
 */
export async function readDocx(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  let xml: string | null;
  try {
    xml = await unpack(bytes, DOCUMENT);
  } catch {
    throw new UnreadableFile(BROKEN);
  }
  if (xml === null) {
    return null;
  }
  const page = new DOMParser().parseFromString(xml, 'application/xml');
  // No Word file has a document type. One that is planted can make a small file very long.
  if (page.doctype || page.getElementsByTagName('parsererror').length > 0) {
    throw new UnreadableFile(BROKEN);
  }
  return readParts(page.documentElement);
}

/**
 * Reads the text in an element, with the ends of its lines.
 *
 * @param element - The element.
 */
function readParts(element: Element): string {
  if (PASSED_OVER.has(element.localName)) {
    return '';
  }
  switch (element.localName) {
    case 't':
      return element.textContent ?? '';
    case 'tab':
      return '\t';
    case 'br':
    case 'cr':
      return '\n';
    case 'noBreakHyphen':
      return '-';
    default: {
      const text = Array.from(element.children, readParts).join('');
      return element.localName === 'p' ? `${text}\n` : text;
    }
  }
}

/**
 * Unpacks one file out of a zip file.
 *
 * @param bytes - The zip file.
 * @param wanted - The name of the file in it.
 * @returns Its text, or null when there is no such file.
 * @throws Error when the zip file is broken, or the file is packed in a way or to a size not known here.
 */
async function unpack(bytes: Uint8Array<ArrayBuffer>, wanted: string): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - LIST_END_BYTES;
  while (end >= 0 && view.getUint32(end, true) !== LIST_END) {
    end -= 1;
  }
  if (end < 0) {
    throw new Error('The zip file has no list.');
  }
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(at, true) !== LIST_ITEM) {
      throw new Error('The list of the zip file is broken.');
    }
    const [nameLength, extraLength, noteLength] = [28, 30, 32].map((place) =>
      view.getUint16(at + place, true),
    ) as [number, number, number];
    const nameStart = at + LIST_ITEM_BYTES;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength));
    if (name === wanted) {
      const head = view.getUint32(at + 42, true);
      const start =
        head + FILE_HEAD_BYTES + view.getUint16(head + 26, true) + view.getUint16(head + 28, true);
      const packed = bytes.subarray(start, start + view.getUint32(at + 20, true));
      return new TextDecoder().decode(await inflate(packed, view.getUint16(at + 10, true)));
    }
    at = nameStart + nameLength + extraLength + noteLength;
  }
  return null;
}

/**
 * Unpacks the bytes of one file.
 *
 * @param packed - The bytes, as the zip file has them.
 * @param method - How they are packed.
 * @throws Error when they are packed in another way, are broken or come to too much.
 */
async function inflate(
  packed: Uint8Array<ArrayBuffer>,
  method: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (method === STORED) {
    return packed;
  }
  if (method !== DEFLATED) {
    throw new Error('The file is packed in a way that is not known here.');
  }
  const { readable, writable } = new DecompressionStream('deflate-raw');
  const writer = writable.getWriter();
  // A failure of either also ends the reading below, which is where it is met.
  writer.write(packed).catch(() => {});
  writer.close().catch(() => {});
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = readable.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.length;
    if (size > MAX_UNPACKED_BYTES) {
      await reader.cancel();
      throw new Error('The file unpacks to too much.');
    }
    pieces.push(next.value);
  }
  return new Uint8Array(await new Blob(pieces).arrayBuffer());
}
