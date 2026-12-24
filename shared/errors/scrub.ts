import {
  CALL_FAILURES,
  PAGE_FAILURES,
  type PageCode,
  readCallCode,
  readPageCode,
  readService,
  readStatus,
  readType,
} from './codes';

/** Where in the page's own code something failed. */
interface Frame {
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
  readonly in_app: true;
}

/** All that is ever sent about one failure, in the shape Sentry reads. */
export interface Report {
  readonly event_id: string;
  readonly timestamp: number;
  readonly platform: 'javascript';
  readonly level: 'error';
  readonly release?: string;
  readonly transaction?: string;
  readonly fingerprint?: readonly string[];
  readonly tags: { readonly code: string; readonly status?: string };
  readonly exception: {
    readonly values: readonly [
      {
        readonly type: string;
        readonly value: string;
        readonly stacktrace?: { readonly frames: readonly Frame[] };
      },
    ];
  };
  readonly sdk: typeof SENDER;
}

/** One report and what goes before it on the wire. Sentry calls the two together an envelope. */
export type Envelope = readonly [
  { readonly event_id: string; readonly sent_at: string },
  readonly [readonly [{ readonly type: 'event' }, Report]],
];

/** What the page knows about itself. Nothing in it comes from a person. */
export interface PageBuild {
  /** The full addresses of the files of code this page has loaded. */
  readonly files: readonly string[];
  /** The commit the page was built from. */
  readonly release?: string | undefined;
}

/** Who sends the report. The setting asks Sentry not to work out an address from the connection. */
const SENDER = { name: 'momus', version: '1', settings: { infer_ip: 'never' } } as const;

const COMMIT = /^[0-9a-f]{40}$/;
const CODE_FILE = /^\/[\w./-]+\.[jt]sx?$/;
/** A line or a column above this is no place in the page's code. */
const LAST_PLACE = 999_999;

/**
 * Writes the report of a failure in the page from what Sentry has collected about it.
 *
 * It takes nothing over. Each field is looked up on a list the program holds, counted, or made new:
 * the code and its sentence, the type, places in files this page has loaded, and the commit. What an
 * error says, what caused it and what its functions are called are not read into the report.
 *
 * @param event - What Sentry collected, or a report this function wrote before.
 * @param build - What the page knows about itself.
 */
export function reportPage(event: unknown, build: PageBuild): Report {
  const [exception] = readList(read(read(event, 'exception'), 'values'));
  const code = readPageCode(read(read(event, 'tags'), 'code')) ?? guessCode(exception);
  const frames = readFrames(exception, build.files);
  return {
    ...startReport(code),
    ...(COMMIT.test(build.release ?? '') && { release: build.release }),
    exception: {
      values: [
        {
          type: readType(read(exception, 'type')),
          value: PAGE_FAILURES[code],
          ...(frames.length > 0 && { stacktrace: { frames } }),
        },
      ],
    },
  };
}

/**
 * Writes the report of a failed call to a provider. Of the error it reads the name, the kind and the
 * HTTP status, each looked up on a list.
 *
 * @param service - The service that was called.
 * @param error - What the call threw.
 */
export function reportCall(service: unknown, error: unknown): Report {
  const type = readType(read(error, 'name'));
  const code = readCallCode(read(error, 'kind'), type);
  const status = readStatus(read(error, 'status'));
  const place = readService(service) ?? 'unknown';
  return {
    ...startReport(code),
    transaction: place,
    // Without a place in the code, Sentry would put the failures of all services together.
    fingerprint: [code, place, type, ...(status ? [status] : [])],
    tags: { code, ...(status && { status }) },
    exception: { values: [{ type, value: CALL_FAILURES[code] }] },
  };
}

/**
 * Puts a report into its envelope.
 *
 * @param report - The report.
 */
export function wrapReport(report: Report): Envelope {
  const sent = { event_id: report.event_id, sent_at: new Date().toISOString() };
  return [sent, [[{ type: 'event' }, report]]];
}

/**
 * Writes an envelope of the page again from nothing, so that it holds reports of failures alone. An
 * attachment, a comment, a session or a log in it is left behind.
 *
 * @param envelope - What Sentry is about to send.
 * @param build - What the page knows about itself.
 * @returns The new envelope, or null when the old one holds no failure.
 */
export function rewrapPage(envelope: unknown, build: PageBuild): Envelope | null {
  const items = readList(readList(envelope)[1]).map(readList);
  const failure = items.find(([header]) => read(header, 'type') === 'event');
  return failure ? wrapReport(reportPage(failure[1], build)) : null;
}

/**
 * Starts a report with what every one of them holds.
 *
 * @param code - What went wrong, from the list.
 */
function startReport(code: string) {
  return {
    event_id: makeId(),
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: 'error',
    tags: { code },
    sdk: SENDER,
  } as const;
}

/**
 * Makes the number of a report, a random uuid without its dashes. One that Sentry's code made is not
 * taken over.
 */
function makeId(): string {
  const digits = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  // Two digits of a uuid are not random: they say that the rest of it is.
  return `${digits.slice(0, 12)}4${digits.slice(13, 16)}8${digits.slice(17)}`;
}

/**
 * Tells from the way an error was caught what went wrong in the page.
 *
 * @param exception - What Sentry collected about the error.
 */
function guessCode(exception: unknown): PageCode {
  const caughtBy = String(read(read(exception, 'mechanism'), 'type') ?? '');
  if (caughtBy.endsWith('.error_boundary')) {
    return 'screen_lost';
  }
  return caughtBy.endsWith('.onunhandledrejection') ? 'page_promise' : 'page_error';
}

/**
 * Lists the places of an error that are in files this page has loaded.
 *
 * Some browsers start the stack of an error with its message. A message that names one of the files
 * could pass for a place, so none is taken from such an error.
 *
 * @param exception - What Sentry collected about the error.
 * @param files - The full addresses of the files.
 */
function readFrames(exception: unknown, files: readonly string[]): Frame[] {
  const paths = new Map<unknown, string>();
  for (const file of files) {
    const path = URL.canParse(file) ? new URL(file).pathname : '';
    if (CODE_FILE.test(path)) {
      // The second is how a report that is read again names the file.
      paths.set(file, path).set(path, path);
    }
  }
  const message = String(read(exception, 'value') ?? '');
  if ([...paths.values()].some((path) => message.includes(path))) {
    return [];
  }
  return readList(read(read(exception, 'stacktrace'), 'frames')).flatMap((frame) => {
    const filename = paths.get(read(frame, 'filename'));
    const lineno = readPlace(read(frame, 'lineno'));
    const colno = readPlace(read(frame, 'colno'));
    return filename && lineno && colno ? [{ filename, lineno, colno, in_app: true }] : [];
  });
}

/**
 * Reads the number of a line or a column.
 *
 * @param value - What should be the number.
 * @returns The number, or null when it can be none.
 */
function readPlace(value: unknown): number | null {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= LAST_PLACE
    ? Number(value)
    : null;
}

/**
 * Reads one field of something that may have none.
 *
 * @param holder - Anything.
 * @param key - The name of the field.
 */
function read(holder: unknown, key: string): unknown {
  return typeof holder === 'object' && holder !== null
    ? (holder as Record<string, unknown>)[key]
    : undefined;
}

/**
 * Reads a list.
 *
 * @param value - What should be one.
 * @returns The list, or an empty one.
 */
function readList(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
