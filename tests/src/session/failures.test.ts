import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sayPlainly, wasCutOff } from '../../../src/session/failures';

describe('sayPlainly', () => {
  it.each([
    ['HEDRA_API_KEY is not set, so momus cannot ask the text model.', 'instead'],
    ['hedra_feedback has no price, so it cannot be called.', 'instead'],
    ['momus has reached what it may spend today.', 'momus has reached what it may spend today.'],
  ])('%s', (sentence, said) => {
    expect(sayPlainly(sentence, 'instead')).toBe(said);
  });
});

describe('wasCutOff', () => {
  /** What the client of Convex says of an action whose connection has gone. */
  const CUT_OFF = 'Connection lost while action was in flight';

  it('tells a call that lost its connection from one that the backend refused', () => {
    expect(wasCutOff(new Error(`[CONVEX A(feedback:write)] ${CUT_OFF}\n  Called by client`))).toBe(
      true,
    );
    expect(wasCutOff(new Error('[CONVEX A(feedback:write)] Server Error'))).toBe(false);
    expect(wasCutOff(CUT_OFF)).toBe(false);
  });

  it('looks for the words that the installed client uses', () => {
    expect(
      readFileSync('node_modules/convex/src/browser/sync/request_manager.ts', 'utf8'),
    ).toContain(`"${CUT_OFF}"`);
  });
});
