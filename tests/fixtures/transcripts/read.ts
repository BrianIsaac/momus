import { readdirSync, readFileSync } from 'node:fs';

/** One thing that happens on a connection, and when, in milliseconds after it was opened. */
export type Happening =
  /** The transcriber sends a message. */
  | { readonly at: number; readonly message: Readonly<Record<string, unknown>> }
  /** The connection is closed from the other side. */
  | { readonly at: number; readonly close: { readonly code: number; readonly reason: string } }
  /** What follows comes only after the page has sent this message. */
  | { readonly at: number; readonly after: string };

/**
 * The messages of one answer. The two fields in which the provider rates its own guesses are left out:
 * nothing in momus reads them.
 */
export interface Recording {
  readonly origin: string;
  /** The page of the provider that gives the shape of the messages, and the day it was read. */
  readonly follows: string;
  readonly readOn: string;
  readonly about: string;
  /** What happens on each connection, in the order they are opened. */
  readonly connections: readonly (readonly Happening[])[];
}

const FOLDER = 'tests/fixtures/transcripts';

/**
 * Reads one recording.
 *
 * @param number - The two digits its file name starts with.
 */
export function readRecording(number: string): Recording {
  const name = listRecordings().find((file) => file.startsWith(`${number}-`));
  if (!name) {
    throw new Error(`There is no recording ${number}.`);
  }
  return JSON.parse(readFileSync(`${FOLDER}/${name}`, 'utf8'));
}

/** Lists the names of the files that hold a recording. */
export function listRecordings(): string[] {
  return readdirSync(FOLDER)
    .filter((name) => name.endsWith('.json'))
    .sort();
}
