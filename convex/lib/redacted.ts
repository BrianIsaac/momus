import { redact } from '../../shared/redact/redact';

declare const redacted: unique symbol;

/**
 * Text that has been through redaction. What calls a text model takes this type and never a plain
 * `string`, so forgetting to redact does not compile. It says that redaction was done, not that
 * every name was found.
 */
export type RedactedText = string & { readonly [redacted]: true };

/**
 * Removes names and contact details, whatever the page has already removed.
 *
 * This is the only way to make a `RedactedText`. Call it on the words of a person or a job post, and
 * before anything is cut from them: a name cut in half is not found.
 *
 * @param text - Text from a person or a job post.
 */
export function toRedacted(text: string): RedactedText {
  return redact(text) as RedactedText;
}

/**
 * Writes a message for a model from our own words and redacted text. Used as a tag, as in
 * `` redactedMessage`The answer so far: ${toRedacted(heard)}` ``, it takes no plain `string` in the
 * gaps, and it leaves our own words as they are written.
 *
 * @param ours - Our own words.
 * @param given - The redacted text that goes between them, or numbers.
 */
export function redactedMessage(
  ours: TemplateStringsArray,
  ...given: readonly (RedactedText | number)[]
): RedactedText {
  return String.raw({ raw: ours }, ...given) as RedactedText;
}
