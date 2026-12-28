import type { ReactElement } from 'react';
import { GAZE_REMINDER } from '../../shared/gaze/live';
import type { Camera, CameraProblem } from './useCamera';
import './CameraPreview.css';

/** Why the camera is off, and what the person can do. The interview goes on in every case. */
const PROBLEMS: Readonly<Record<CameraProblem, string>> = {
  refused:
    'Your browser did not allow the camera. To use it, allow the camera for this page in your browser. The interview works without it.',
  missing: 'No camera was found. The interview works without one.',
  busy: 'The camera did not start. Another program may be using it. The interview works without it.',
  stopped: 'The camera stopped. The interview works without it.',
  failed: 'momus could not use the camera, so it is off. The interview works without it.',
  left: 'The camera went off because this tab was out of sight. The interview works without it.',
};

/**
 * The person's own picture while the camera is on, and what the camera needs from them: the
 * three-second look before an answer. The picture is also where the camera is read from, so
 * nothing is measured unless this is shown.
 *
 * @param props.camera - The camera, from `useCamera`.
 */
export function CameraPreview({ camera }: { camera: Camera }): ReactElement {
  const { state, look, isAnswering } = camera;
  const problem = readProblem(camera);
  const isOpen = state === 'loading' || state === 'on';

  return (
    <section className="camera" aria-label="Camera">
      <video
        ref={camera.showIn}
        className="camera-picture"
        hidden={!isOpen}
        aria-label="Your own picture"
        autoPlay
        muted
        playsInline
      />
      <p
        className={camera.gazeReminder ? 'camera-line camera-reminder' : 'camera-line'}
        role="status"
      >
        {describeCamera(camera)}
      </p>
      {problem && (
        <button type="button" onClick={camera.tryAgain}>
          Try the camera again
        </button>
      )}
      {state === 'on' && !isAnswering && look !== 'looking' && (
        <button type="button" onClick={camera.startLook}>
          {look === 'todo' ? 'Start the three seconds' : 'Take the three seconds again'}
        </button>
      )}
    </section>
  );
}

/**
 * Tells what went wrong with the camera, if anything did.
 *
 * @param camera - The camera.
 */
function readProblem({ state }: Camera): string | null {
  return state in PROBLEMS ? PROBLEMS[state as CameraProblem] : null;
}

/**
 * Says what the camera is doing, or what it needs.
 *
 * @param camera - The camera.
 * @returns One or two short sentences.
 */
function describeCamera(camera: Camera): string {
  const { state, hasFace, look, isAnswering } = camera;
  const problem = readProblem(camera);
  if (problem) {
    return problem;
  }
  if (state === 'off') {
    return 'The camera is off.';
  }
  if (state === 'opening') {
    return 'Turning the camera on. Your browser may ask you to allow it.';
  }
  if (state === 'loading') {
    return 'The camera is on. Getting ready to find your face, on this device.';
  }
  if (isAnswering && camera.gazeReminder) {
    return GAZE_REMINDER[camera.gazeReminder];
  }
  if (!hasFace) {
    return 'No face is found in the picture. More light, or moving the camera, may help.';
  }
  if (isAnswering) {
    return 'The camera is on. Your picture stays on this device.';
  }
  if (look === 'looking') {
    return 'Look into the camera now, until this line changes.';
  }
  return look === 'done'
    ? 'Done. Take the three seconds again if you or the camera have moved.'
    : 'Look into the camera for three seconds before you answer. Your answers are compared with that look.';
}
