/** How long the browser has to take the file before its address is dropped. */
const TAKEN_MS = 10_000;

/**
 * Saves a text as a file of the person's own. It is made here, and nothing is sent.
 *
 * @param text - What goes into the file.
 * @param name - The name of the file.
 */
export function download(text: string, name: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), TAKEN_MS);
}
