/**
 * Keeps a sentence of the backend from the person when it names a setting or a service as the code
 * does. Such a sentence is written for whoever runs momus.
 *
 * @param sentence - The sentence.
 * @param instead - What the person is told in its place.
 */
export function sayPlainly(sentence: string, instead: string): string {
  return /[a-z0-9]_[a-z0-9]/i.test(sentence) ? instead : sentence;
}

/**
 * Tells whether a call ended because the connection went while the backend was at work. Nobody knows
 * then whether it was done. The client of Convex has no code for it, only these words.
 *
 * @param error - What was thrown.
 */
export function wasCutOff(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes('Connection lost while action was in flight')
  );
}
