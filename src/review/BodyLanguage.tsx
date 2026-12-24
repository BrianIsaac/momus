import { type ReactElement, useId } from 'react';
import { describeGaze, type GazeGap, type GazeMeasures } from '../../shared/gaze/summarise';
import './BodyLanguage.css';

/**
 * What the camera counted in one answer, as plain sentences. Leave it out for an answer without the
 * camera.
 *
 * @param props.counted - What was counted, or why nothing was, from `useCamera`.
 */
export function BodyLanguage({ counted }: { counted: GazeMeasures | GazeGap }): ReactElement {
  const headingId = useId();

  return (
    <section className="body-language" aria-labelledby={headingId}>
      <h2 id={headingId}>Body language</h2>
      <ul>
        {describeGaze(counted).map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
      {typeof counted !== 'string' && (
        <p className="body-language-note">
          Counted on this device, by comparing where your head and eyes pointed with your
          three-second look at the camera. Out of the picture means that no face was found.
        </p>
      )}
    </section>
  );
}
