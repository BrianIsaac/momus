import { describe, expect, it } from 'vitest';
import {
  CALL_FAILURES,
  PAGE_FAILURES,
  readCallCode,
  readPageCode,
  readService,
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
  it('tells a call that took too long from one that failed', () => {
    expect(['TimeoutError', 'AbortError', 'TypeError', 'OtherError'].map(readCallCode)).toEqual([
      'call_timed_out',
      'call_timed_out',
      'call_failed',
      'call_failed',
    ]);
  });
});

it('has a sentence of its own for every code', () => {
  const sentences = [...Object.values(PAGE_FAILURES), ...Object.values(CALL_FAILURES)];

  expect(new Set(sentences).size).toBe(sentences.length);
  expect(sentences.filter((sentence) => !/^[A-Z][a-z ]+\.$/.test(sentence))).toEqual([]);
});
