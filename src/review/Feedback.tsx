import { type ReactElement, useId } from 'react';
import type { Comment } from '../../shared/feedback/parse';
import { MIN_COMMENTS } from '../../shared/feedback/prompt';
import './Feedback.css';

const LABELS: Readonly<Record<Comment['about'], string>> = {
  worked: 'This worked',
  missing: 'This was missing',
};
const RULE = 'momus shows a comment only when the words it quotes are in your answer';

/**
 * The comments on one answer, each with the words it is about.
 *
 * @param props.comments - The comments, from `feedback.write` or `answers.get`.
 */
export function Feedback({ comments }: { comments: readonly Comment[] }): ReactElement {
  const headingId = useId();

  return (
    <section className="feedback" aria-labelledby={headingId}>
      <h2 id={headingId}>What worked and what was missing</h2>
      {comments.length > 0 && (
        <ul>
          {comments.map(({ about, text, quote }) => (
            <li key={text}>
              <p className="feedback-about">{LABELS[about]}</p>
              <p>{text}</p>
              <p className="feedback-quote">You said: “{quote}”</p>
            </li>
          ))}
        </ul>
      )}
      {comments.length < MIN_COMMENTS && (
        <p className="feedback-note">
          {comments.length === 0
            ? `There is no comment on this answer. ${RULE}.`
            : `${RULE}, so there can be few.`}
        </p>
      )}
    </section>
  );
}
