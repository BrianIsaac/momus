import { SERVICES, type Service } from '../spend/prices';

/** What can go wrong in the page, and the sentence that is reported for it. */
export const PAGE_FAILURES = {
  screen_lost: 'A screen of the page could not be drawn.',
  page_error: 'Something in the page failed.',
  page_promise: 'Something the page was waiting for failed.',
} as const;

/** What can go wrong in a call to a provider, and the sentence that is reported for it. */
export const CALL_FAILURES = {
  call_failed: 'A call to a provider failed.',
  call_timed_out: 'A call to a provider took too long.',
} as const;

/** The name of a failure of the page. */
export type PageCode = keyof typeof PAGE_FAILURES;

/** The name of a failure of a call to a provider. */
export type CallCode = keyof typeof CALL_FAILURES;

/** What is reported as the type of an error whose own name is not on the list. */
export const OTHER_TYPE = 'OtherError';

/**
 * The names of errors that may be reported. An error can be given any name while the program runs, a
 * person's included, so a name that is not here is never passed on.
 */
const ERROR_TYPES: readonly string[] = [
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'ConvexError',
  // What a browser calls its own failures: the network, the microphone, the camera, storage.
  'AbortError',
  'DataCloneError',
  'EncodingError',
  'InvalidAccessError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'OperationError',
  'OverconstrainedError',
  'QuotaExceededError',
  'SecurityError',
  'TimeoutError',
  // What Sentry calls a promise that failed with something other than an error.
  'UnhandledRejection',
];

const TIMEOUTS: readonly string[] = ['AbortError', 'TimeoutError'];

/**
 * Finds the type of an error on the list.
 *
 * @param name - The name the error gives itself, or anything else.
 * @returns The name when it is on the list, and `OtherError` for all the rest.
 */
export function readType(name: unknown): string {
  return ERROR_TYPES.find((known) => known === name) ?? OTHER_TYPE;
}

/**
 * Finds a failure of the page by its code.
 *
 * @param code - What should be the code.
 * @returns The code, or null when it is none.
 */
export function readPageCode(code: unknown): PageCode | null {
  const codes = Object.keys(PAGE_FAILURES) as PageCode[];
  return codes.find((known) => known === code) ?? null;
}

/**
 * Finds a service by its name.
 *
 * @param name - What should be the name.
 * @returns The name, or null when no service has it.
 */
export function readService(name: unknown): Service | null {
  return SERVICES.find((known) => known === name) ?? null;
}

/**
 * Turns the failure of a call into a code. Nothing but the type of the error is looked at.
 *
 * @param type - The type, as `readType` gives it.
 */
export function readCallCode(type: string): CallCode {
  return TIMEOUTS.includes(type) ? 'call_timed_out' : 'call_failed';
}
