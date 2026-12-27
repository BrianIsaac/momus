import { redact } from '../../shared/redact/redact';
import { redactResume } from '../../shared/resume/redactResume';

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
 * Every way to make a `RedactedText` goes through this one. Call it on the words of a person or a
 * job post, and before anything is cut from them: a name cut in half is not found.
 *
 * @param text - Text from a person or a job post.
 */
export function toRedacted(text: string): RedactedText {
  return redact(text) as RedactedText;
}

/**
 * Characters that are not drawn: Unicode's class Cf, those it says to ignore by default, and control
 * characters that end no line and are no tab. A few of them do show or change how others are drawn.
 */
const UNSEEN = /(?:[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\s\u0085])\p{Cc})+/gu;
/** Where one parts a word from a number or from a name after it, and not before the "@" of an address. */
const PARTING =
  /\u200b(?:(?<=\p{L}\u200b)(?=[\d(])|(?<=\d\u200b)(?=\p{L})|(?<=\p{Ll}\u200b)(?=\p{Lu}))(?!\S*@)/gu;

/**
 * Makes a text fit to send. Characters that are not drawn go, because inside a number or an address
 * they hide it from the redaction, and a blank of any width becomes a plain space for the same reason.
 * Where such a character parts a number or a name from the word beside it, the text is redacted once
 * before that goes. Held by `holds no part of %j`: keeping each of its six texts as an answer and as
 * notes, and sending it, leaves `[contact]` or `[name]` in the place of the whole detail.
 *
 * @param text - What was typed, said or kept.
 */
export function cleanToSend(text: string): RedactedText {
  const marked = text.replace(/[\p{Zs}\u2800]/gu, ' ').replace(UNSEEN, '\u200b');
  const parted = marked.replace(PARTING, '\u2060').replaceAll('\u200b', '');
  const whole = toRedacted(parted).replaceAll('\u2060', '');
  return toRedacted(whole.trim());
}

/**
 * Makes a résumé fit to send and to keep: as `cleanToSend` does, and with the name and the contact
 * details at its head taken out that no other text has in that form.
 *
 * @param text - The résumé, whatever the page has removed from it.
 */
export function toRedactedResume(text: string): RedactedText {
  return cleanToSend(redactResume(cleanToSend(text)));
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
