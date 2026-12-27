import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { findLengthFault } from '../../shared/resume/length';
import { FILE_KINDS, readFile } from './readFile';
import './ResumeField.css';
import { UnreadableFile } from './unreadable';

/**
 * The field for the person's résumé: a box to paste it into, and a button that reads a file on the
 * device and puts its text in the same box. What stands in the box is what is used, so the person
 * sees all of it and can cut from it.
 *
 * While a file is being read, or when the résumé is too long, the browser does not let the form go.
 *
 * @param props.value - The résumé.
 * @param props.onChange - Takes the résumé after every change.
 */
export function ResumeField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [isReading, setIsReading] = useState(false);
  const [said, setSaid] = useState('');
  const fault = findLengthFault(value);

  useEffect(() => {
    box.current?.setCustomValidity(isReading ? 'momus is still reading your file.' : (fault ?? ''));
  }, [isReading, fault]);

  const read = async (file: File): Promise<void> => {
    setIsReading(true);
    setSaid('Reading the file on this device.');
    try {
      onChange(await readFile(file));
      setSaid('The text of the file is in the box. Read it, and cut what you do not want to send.');
    } catch (error) {
      setSaid(
        error instanceof UnreadableFile
          ? error.message
          : 'momus could not read that file. Paste the text instead.',
      );
    } finally {
      setIsReading(false);
    }
  };

  return (
    <div className="setup-field resume-field">
      <div className="resume-head">
        <label htmlFor={id}>Your résumé</label>
        <button type="button" disabled={isReading} onClick={() => chooser.current?.click()}>
          Choose a file
        </button>
        <input
          ref={chooser}
          type="file"
          hidden
          accept={FILE_KINDS}
          aria-label="File of your résumé"
          onChange={({ target }) => {
            const [file] = target.files ?? [];
            // Emptied, so that the same file can be chosen again after a change to it.
            target.value = '';
            if (file) {
              void read(file);
            }
          }}
        />
      </div>
      <textarea
        ref={box}
        id={id}
        rows={8}
        aria-readonly={isReading}
        aria-invalid={fault !== null}
        aria-describedby={`${id}-hint ${id}-fault`}
        value={value}
        onChange={(event) => {
          // A box that is `readOnly` is not checked by the browser, and the form would go.
          if (!isReading) {
            onChange(event.target.value);
          }
        }}
      />
      <p id={`${id}-fault`} className="resume-fault">
        {fault}
      </p>
      <p id={`${id}-hint`} className="setup-hint">
        Paste it, or choose a file. momus reads the file on this device and sends only the text in
        the box, without the names and contact details it finds. The questions and the better
        answers use it.
      </p>
      <p className="resume-said" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
