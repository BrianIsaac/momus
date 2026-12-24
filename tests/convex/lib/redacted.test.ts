import { describe, expect, expectTypeOf, it } from 'vitest';
import { type RedactedText, redactedMessage, toRedacted } from '../../../convex/lib/redacted';

/**
 * Stands in for a wrapper round a provider, which takes redacted text only.
 *
 * @param text - What would be sent.
 */
function send(text: RedactedText): string {
  return text;
}

describe('toRedacted', () => {
  it('removes names and contacts that the page has missed or was never asked to remove', () => {
    expect(send(toRedacted('My manager Sarah: sarah@example.com'))).toBe(
      'My manager [name]: [contact]',
    );
  });

  it('leaves text alone that the page has redacted already', () => {
    expect(toRedacted('[name] wrote to [contact].')).toBe('[name] wrote to [contact].');
  });
});

describe('redactedMessage', () => {
  it('joins our own words, redacted text and numbers, and changes none of them', () => {
    expect(
      send(redactedMessage`Answer ${2} of Sarah's example:\n${toRedacted('I asked Priya.')}\nEnd.`),
    ).toBe("Answer 2 of Sarah's example:\nI asked [name].\nEnd.");
  });
});

describe('RedactedText', () => {
  it('cannot be made from a plain string by accident', () => {
    expectTypeOf<string>().not.toExtend<RedactedText>();
    expectTypeOf<RedactedText>().toExtend<string>();
    expectTypeOf(send).parameter(0).toEqualTypeOf<RedactedText>();
    // @ts-expect-error A plain string has not been redacted.
    send('My manager Sarah');
    // @ts-expect-error Neither has one put into a message.
    redactedMessage`The answer: ${'My manager Sarah'}`;
  });
});
