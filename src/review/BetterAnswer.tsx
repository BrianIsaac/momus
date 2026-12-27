import { type ReactElement, useId } from 'react';
import type { GroundedSentence } from '../../shared/feedback/grounding';
import './BetterAnswer.css';

/** What is said of the sources of an answer that has been through the checks of `feedback.write`. */
const OF_SOURCES =
  'Under each sentence is the source it is meant to come from. momus looked there for its numbers, ' +
  'dates and capitalised names. It can miss some, and it checks nothing else, so read this and ' +
  'change what is not true.';

const SOURCES: Readonly<Record<GroundedSentence['source'], string>> = {
  answer: 'From your answer',
  notes: 'From your notes',
  resume: 'From your résumé',
  gap: 'Missing, for you to add',
};
/** What stands in brackets. A mark of the redaction is no gap: nobody has to fill it in. */
const BRACKETS = /(\[[^[\]]*\])/;
const MARK = /^\[(?:name|contact)\]$/;

/** Every gap has brackets, so a gap without them is no sentence to say. `sayCut` puts it there. */
const isNote = ({ text, source }: GroundedSentence): boolean =>
  source === 'gap' && !BRACKETS.test(text);

/**
 * A better answer to one question, made of what the person said and noted, with the source of every
 * sentence and a gap for what is missing.
 *
 * @param props.sentences - The sentences, from `feedback.write` or `answers.get`, with the one that
 *   says that the answer was cut, if it was.
 * @param props.ofSources - What is said of the sources below them. An answer that nothing checked
 *   needs a sentence of its own.
 */
export function BetterAnswer({
  sentences: given,
  ofSources = OF_SOURCES,
}: {
  sentences: readonly GroundedSentence[];
  ofSources?: string;
}): ReactElement {
  const headingId = useId();
  const sentences = given.filter((sentence) => !isNote(sentence));
  const pieces = sentences.flatMap(({ text }) => text.split(BRACKETS));
  const hasGaps = pieces.some(isGap);
  const hasMarks = pieces.some((piece) => MARK.test(piece));

  return (
    <section className="better-answer" aria-labelledby={headingId}>
      <h2 id={headingId}>A better answer</h2>
      {sentences.length === 0 ? (
        <p className="better-answer-note">
          momus could not build a better answer from what you said.
        </p>
      ) : (
        <>
          <ol>
            {sentences.map(({ text, source }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two shortened sentences can be the same.
              <li key={index}>
                <p>
                  <Sentence text={text} />
                </p>
                <p className="better-answer-source">{SOURCES[source]}</p>
              </li>
            ))}
          </ol>
          {given.filter(isNote).map(({ text }) => (
            <p key={text} className="better-answer-note">
              {text}
            </p>
          ))}
          {(hasGaps || hasMarks) && (
            <p className="better-answer-note">
              {hasGaps && 'Fill in what is in [brackets]. '}
              {hasMarks && '[name] and [contact] stand where a private detail was taken out.'}
            </p>
          )}
          <p className="better-answer-note">{ofSources}</p>
        </>
      )}
    </section>
  );
}

/**
 * One sentence, with its gaps set apart from its words.
 *
 * @param props.text - The sentence.
 */
function Sentence({ text }: { text: string }): ReactElement {
  return (
    <>
      {text.split(BRACKETS).map((piece, index) =>
        isGap(piece) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a piece is known by its place alone.
          <span key={index} className="gap">
            {piece}
          </span>
        ) : (
          piece
        ),
      )}
    </>
  );
}

/**
 * Tells whether a piece of a sentence is a gap to fill.
 *
 * @param piece - A piece, cut at the brackets.
 */
function isGap(piece: string): boolean {
  return BRACKETS.test(piece) && !MARK.test(piece);
}
