import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { download } from '../../../src/report/download';

const makeAddress = vi.fn((_blob: Blob) => 'blob:made-here');
const dropAddress = vi.fn();
const clicked: { href: string; download: string }[] = [];

/**
 * Reads a file as text.
 *
 * @param blob - The file.
 */
function readText(blob: Blob): Promise<unknown> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  clicked.length = 0;
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: makeAddress,
      revokeObjectURL: dropAddress,
    }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push({ href: this.href, download: this.download });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('saves a text under a name, and lets go of it afterwards', async () => {
  download('What I said at the café.', 'a-name.txt');

  expect(clicked).toEqual([{ href: 'blob:made-here', download: 'a-name.txt' }]);
  const blob = makeAddress.mock.calls[0]?.[0];
  expect(blob?.type).toBe('text/plain;charset=utf-8');
  expect(await readText(blob ?? expect.fail('no file was made'))).toBe('What I said at the café.');
  expect(dropAddress).not.toHaveBeenCalled();

  vi.runAllTimers();
  expect(dropAddress).toHaveBeenCalledExactlyOnceWith('blob:made-here');
});
