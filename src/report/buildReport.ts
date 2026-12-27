import { describeDelivery } from '../../shared/delivery/describe';
import type { Delivery } from '../../shared/delivery/measure';
import type { GroundedSentence } from '../../shared/feedback/grounding';
import type { Comment, Feedback } from '../../shared/feedback/parse';

/** What the summary tells of one answer. */
export interface ReportedAnswer {
  /** The place of its question in the interview, counted from 0. */
  readonly question: number;
  readonly text: string;
  readonly transcript: string;
  readonly delivery: Delivery | null;
  readonly feedback: Feedback | null;
}

/** One answer as text, with what the camera counted in it. */
export interface ReportedSection {
  readonly text: string;
  readonly observed: readonly string[];
}

const LABELS: Readonly<Record<Comment['about'], string>> = {
  worked: 'This worked',
  missing: 'This was missing',
};
const SOURCES: Readonly<Record<GroundedSentence['source'], string>> = {
  answer: ' (from your answer)',
  notes: ' (from your notes)',
  resume: ' (from your résumé)',
  gap: ' (missing, for you to add)',
};
const LINE = '-'.repeat(40);
/** Only an answer read back after a reload has words and no measures. */
const TIMINGS_LOST = 'Any timings of this answer were lost when the page was loaded again.';
const NO_TIMINGS = 'There are no words of this answer, so there are no timings.';
/** What `BetterAnswer.tsx` says under its sentences. Here the source stands after each of them. */
const HOW_CHECKED =
  'After each sentence is the source it is meant to come from. momus looked there for its numbers, dates and capitalised names. It can miss some, and it checks nothing else, so read this and change what is not true.';

/**
 * Writes one answer as plain text: the question, the words, the review and what could be heard.
 *
 * @param answer - What the tab holds of it.
 */
export function writeAnswer(answer: ReportedAnswer): string {
  const { question, text, transcript, delivery, feedback } = answer;
  const parts = [
    `Question ${question + 1}: ${text}`,
    `Your answer\n${transcript || 'There are no words of this answer.'}`,
    ...(feedback
      ? [writeComments(feedback.comments), writeBetterAnswer(feedback.betterAnswer)]
      : ['Review\nThere is no review of this answer.']),
    delivery
      ? list(
          'Delivery',
          describeDelivery(delivery).map(({ label, sentence }) => `${label}: ${sentence}`),
        )
      : `Delivery\n${transcript ? TIMINGS_LOST : NO_TIMINGS}`,
  ];
  return parts.join('\n\n');
}

/**
 * Puts the answers of an interview into one text.
 *
 * @param title - The first line.
 * @param sections - The answers, in order.
 */
export function buildReport(title: string, sections: readonly ReportedSection[]): string {
  const answers = sections.map(({ text, observed }) =>
    observed.length > 0 ? `${text}\n\n${list('Body language', observed)}` : text,
  );
  const note = '[name] and [contact] stand where a private detail was taken out.';
  return `${[`${title}\n\n${note}`, ...answers].join(`\n\n${LINE}\n\n`)}\n`;
}

/**
 * Writes the comments, each with the words it is about.
 *
 * @param comments - The comments.
 */
function writeComments(comments: readonly Comment[]): string {
  const heading = 'What worked and what was missing';
  return comments.length === 0
    ? `${heading}\nThere is no comment on this answer.`
    : list(
        heading,
        comments.map(
          ({ about, text, quote }) => `${LABELS[about]}: ${text}\n  You said: “${quote}”`,
        ),
      );
}

/**
 * Writes the better answer, each sentence with its source.
 *
 * @param given - The sentences. A gap without brackets is a note about the whole. It has no source, so
 *   it stands below them.
 */
function writeBetterAnswer(given: readonly GroundedSentence[]): string {
  const heading = 'A better answer';
  const isNote = ({ text, source }: GroundedSentence): boolean =>
    source === 'gap' && !text.includes('[');
  const sentences = given.filter((sentence) => !isNote(sentence));
  if (sentences.length === 0) {
    return `${heading}\nmomus could not build one from what you said.`;
  }
  const lines = sentences.map(({ text, source }) => `${text}${SOURCES[source]}`);
  const notes = given.filter(isNote).map(({ text }) => text);
  return [list(heading, lines), ...notes, HOW_CHECKED].join('\n');
}

/**
 * Writes a heading with a list under it.
 *
 * @param heading - The heading.
 * @param lines - What stands under it.
 */
function list(heading: string, lines: readonly string[]): string {
  return [heading, ...lines.map((line) => `- ${line}`)].join('\n');
}
