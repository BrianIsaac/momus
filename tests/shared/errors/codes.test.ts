import { describe, expect, it } from 'vitest';
import {
  CALL_FAILURES,
  PAGE_FAILURES,
  readCallCode,
  readPageCode,
  readService,
  readStatus,
  readType,
} from '../../../shared/errors/codes';
import { SERVICES } from '../../../shared/spend/prices';

/** Names that every object answers to, and things that are no names at all. */
const STRANGERS = ['constructor', '__proto__', 'toString', '', ' Error', 'error', null, 7, {}, []];

describe('readType', () => {
  it.each(['Error', 'TypeError', 'ConvexError', 'NotAllowedError', 'UnhandledRejection'])(
    'knows %s',
    (name) => {
      expect(readType(name)).toBe(name);
    },
  );

  it.each([...STRANGERS, 'Bronagh Example', 'TypeError: I cut the bill'])(
    'never passes on %j',
    (name) => {
      expect(readType(name)).toBe('OtherError');
    },
  );
});

describe('readPageCode', () => {
  it('knows each code of the page and no other', () => {
    expect(Object.keys(PAGE_FAILURES).map(readPageCode)).toEqual(Object.keys(PAGE_FAILURES));
    expect([...STRANGERS, 'call_failed'].map(readPageCode)).toEqual(
      [...STRANGERS, 'call_failed'].map(() => null),
    );
  });
});

describe('readService', () => {
  it('knows each service and nothing else', () => {
    expect(SERVICES.map(readService)).toEqual([...SERVICES]);
    expect(STRANGERS.map(readService)).toEqual(STRANGERS.map(() => null));
  });
});

describe('readCallCode', () => {
  it.each([
    ['refused', 'OtherError', 'call_refused'],
    ['timeout', 'OtherError', 'call_timed_out'],
    ['unreachable', 'HedraError', 'call_unreachable'],
    ['unreadable', 'HedraError', 'call_unreadable'],
    [undefined, 'TimeoutError', 'call_timed_out'],
    [undefined, 'AbortError', 'call_timed_out'],
    [undefined, 'TypeError', 'call_failed'],
  ])('reads the kind %j of a %s as %s', (kind, type, code) => {
    expect(readCallCode(kind, type)).toBe(code);
  });

  it.each([...STRANGERS, 'I refused'])('takes %j for no kind', (kind) => {
    expect(readCallCode(kind, 'Error')).toBe('call_failed');
  });
});

describe('readStatus', () => {
  it('knows the statuses of a refusal', () => {
    expect([401, 402, 429, 503].map(readStatus)).toEqual(['401', '402', '429', '503']);
  });

  it.each([...STRANGERS, '429', 200, 429.5, 512, 85000, 91234567])(
    'never passes on %j',
    (given) => {
      expect(readStatus(given)).toBeNull();
    },
  );
});

it('has a sentence of its own for every code', () => {
  const sentences = [...Object.values(PAGE_FAILURES), ...Object.values(CALL_FAILURES)];

  expect(new Set(sentences).size).toBe(sentences.length);
  expect(sentences.filter((sentence) => !/^[A-Z][a-z ]+\.$/.test(sentence))).toEqual([]);
});
