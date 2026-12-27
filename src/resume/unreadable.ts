/** A file whose text cannot be had. Its message is a sentence for the person, with nothing of the file. */
export class UnreadableFile extends Error {
  override readonly name = 'UnreadableFile';
}
