import { type ReactElement, useEffect, useRef, useState } from 'react';
import { describeGaze } from '../../shared/gaze/summarise';
import { CameraPreview } from '../camera/CameraPreview';
import { useCamera } from '../camera/useCamera';
import { buildReport } from '../report/buildReport';
import { download } from '../report/download';
import { BodyLanguage } from '../review/BodyLanguage';
import { forgetCounted, keepCounted, useCounted } from './cameraRecord';
import { readConsent } from './consent';
import './OnDevice.css';

/*
 * The one door between the camera and the screens, which send. The screens tell it plain things, and it
 * tells them nothing: `tests/cameraSends.test.ts` holds that every prop is one and nothing comes back.
 */

const FILE_NAME = 'momus-summary.txt';
/** Stands under the sentences of the camera in the summary. */
const HOW_COUNTED =
  'Counted on this device, by comparing where your head and eyes pointed with your three-second look at the camera.';

/**
 * The camera beside a question: the check before it, and the picture while the person answers. It
 * draws nothing without a yes to the camera, or once the answer is over, when the camera is off.
 *
 * @param props.interview - The number of the interview, from the record of the tab.
 * @param props.question - The place of the question.
 * @param props.step - How far the question is.
 */
export function CameraWatch({
  interview,
  question,
  step,
  reminders = false,
  opportunityAt = null,
  answerAgeMs = 0,
}: {
  readonly reminders?: boolean;
  readonly opportunityAt?: number | null;
  readonly answerAgeMs?: number;
  readonly interview: number;
  readonly question: number;
  readonly step: 'check' | 'asking' | 'answering' | 'after';
}): ReactElement | null {
  /** The question in which the camera was last on while the person answered. */
  const seen = useRef<number | null>(null);
  const camera = useCamera({
    isWanted: step !== 'after',
    reminders: step === 'answering' && reminders,
    opportunityAt,
    answerAgeMs,
    answering: step === 'answering' ? question : null,
    // A camera that was refused or is missing says the same as one without a look, so it is told apart here.
    onCounted: (answered, counted) =>
      keepCounted(interview, answered, seen.current === answered ? counted : null),
  });
  const isAnswering = step === 'answering';
  const isSeen = camera.state === 'on' && isAnswering;

  useEffect(() => {
    if (isAnswering) {
      seen.current = null;
    }
  }, [isAnswering]);
  useEffect(() => {
    if (isSeen) {
      seen.current = question;
    }
  }, [isSeen, question]);

  return readConsent().camera && step !== 'after' ? (
    <div className={step === 'check' ? 'on-device' : 'on-device on-device-small'}>
      <CameraPreview camera={camera} />
    </div>
  ) : null;
}

/**
 * The sentences on what the camera counted in one answer, or nothing for one it did not see.
 *
 * @param props.interview - The number of the interview.
 * @param props.question - The place of the question.
 */
export function CameraSentences({
  interview,
  question,
}: {
  readonly interview: number;
  readonly question: number;
}): ReactElement | null {
  const counted = useCounted(interview).get(question);

  return counted === undefined ? null : <BodyLanguage counted={counted} />;
}

/**
 * The button that saves the summary. The file is made in the browser, and nothing is sent.
 *
 * When it is left, what the camera counted is forgotten.
 *
 * @param props.interview - The number of the interview.
 * @param props.title - The first line of the summary.
 * @param props.questions - The places of the questions that were answered.
 * @param props.answers - The words of the summary on each of these, in the same order.
 */
export function SaveSummary({
  interview,
  title,
  questions,
  answers,
}: {
  readonly interview: number;
  readonly title: string;
  readonly questions: readonly number[];
  readonly answers: readonly string[];
}): ReactElement {
  const counted = useCounted(interview);
  const [isSaved, setIsSaved] = useState(false);
  const forgetting = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    clearTimeout(forgetting.current);
    return () => {
      // Strict mode takes this down and puts it up again at once, which is no leaving.
      forgetting.current = setTimeout(forgetCounted, 0);
    };
  }, []);

  const save = (): void => {
    const sections = answers.map((text, index) => {
      const found = counted.get(questions[index] ?? -1);
      const observed = found === undefined ? [] : describeGaze(found);
      return { text, observed: typeof found === 'object' ? [...observed, HOW_COUNTED] : observed };
    });
    download(buildReport(title, sections), FILE_NAME);
    setIsSaved(true);
  };

  return (
    <div className="save-summary">
      <button type="button" onClick={save}>
        Save the summary
      </button>
      <p role="status">
        {isSaved ? (
          <>
            Your browser has the file. It is called{' '}
            <span className="save-summary-name">{FILE_NAME}</span>.
          </>
        ) : null}
      </p>
    </div>
  );
}
