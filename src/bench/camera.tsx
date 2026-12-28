import { type ReactElement, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { GazeSituation } from '../../shared/gaze/live';
import type { GazeGap, GazeMeasures } from '../../shared/gaze/summarise';
import { CameraPreview } from '../camera/CameraPreview';
import { type FaceReader, loadFaceReader } from '../camera/faceLandmarker';
import { useCamera } from '../camera/useCamera';
import { BodyLanguage } from '../review/BodyLanguage';
import { Consent } from '../screens/Consent';
import { withdrawConsent } from '../session/consent';
import '../styles.css';

/** Made up, to show the three sentences where the camera has no face to count. */
const MADE_UP: GazeMeasures = {
  facedCameraPercent: 60,
  lookedAwayTimes: 4,
  outOfPicturePercent: 10,
};

const SITUATIONS: Readonly<Record<GazeSituation, string>> = {
  repeatedAway: 'repeated looks away',
  lateDrift: 'late drift',
  outOfPicture: 'out of the picture',
};

/** How often the camera has been read since the page opened. */
let readings = 0;

/** Loads the real reader and counts how often it is used. */
async function loadCountedReader(): Promise<FaceReader> {
  const reader = await loadFaceReader();
  return {
    read: (video, atMs) => {
      readings += 1;
      return reader.read(video, atMs);
    },
    close: reader.close,
  };
}

/** The bench page of the camera: the consent screen first, then the camera alone. */
export function CameraBench(): ReactElement {
  const [place, setPlace] = useState<'consent' | 'camera' | 'refused'>('consent');

  if (place === 'consent') {
    return (
      <Consent
        busy={false}
        onAgree={() => setPlace('camera')}
        onRefuse={() => setPlace('refused')}
      />
    );
  }
  return place === 'camera' ? (
    <CameraTrial />
  ) : (
    <main className="page">
      <h1>Camera</h1>
      <p className="lead">Nothing was turned on.</p>
    </main>
  );
}

/** The preview, an answer to start and end by hand, its sentences and the rates. */
function CameraTrial(): ReactElement {
  const [question, setQuestion] = useState(1);
  const [isAnswering, setIsAnswering] = useState(false);
  const [counted, setCounted] = useState<GazeMeasures | GazeGap | null>(null);
  const camera = useCamera({
    isWanted: true,
    answering: isAnswering ? question : null,
    onCounted: (_question, result) => setCounted(result),
    load: loadCountedReader,
    bench: true,
  });

  const start = (): void => {
    setCounted(null);
    setIsAnswering(true);
  };
  const end = (): void => {
    setIsAnswering(false);
    setQuestion(question + 1);
  };

  return (
    <main className="page">
      <h1>Camera</h1>
      <CameraPreview camera={camera} />
      <Rates />
      {isAnswering && (
        <p className="progress">
          Camera situation: {camera.gazeSituation ? SITUATIONS[camera.gazeSituation] : 'none'}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={isAnswering ? end : start}>
          {isAnswering ? 'End the answer' : `Start answer ${question}`}
        </button>
        <button type="button" onClick={withdrawConsent}>
          Withdraw consent
        </button>
      </div>
      {counted && <BodyLanguage counted={counted} />}
      <p className="notice">The same with made-up figures:</p>
      <BodyLanguage counted={MADE_UP} />
    </main>
  );
}

/** How many pictures the page draws in a second, and how often the camera is read. */
function Rates(): ReactElement {
  const [rates, setRates] = useState({ frames: 0, lowest: Number.POSITIVE_INFINITY, reads: 0 });

  useEffect(() => {
    let frames = 0;
    let fromMs = performance.now();
    let readsBefore = readings;
    let request = requestAnimationFrame(function count(nowMs) {
      frames += 1;
      if (nowMs - fromMs >= 1000) {
        const seconds = (nowMs - fromMs) / 1000;
        const perSecond = Math.round(frames / seconds);
        const reads = Math.round((readings - readsBefore) / seconds);
        setRates(({ lowest }) => ({
          frames: perSecond,
          lowest: Math.min(lowest, perSecond),
          reads,
        }));
        frames = 0;
        fromMs = nowMs;
        readsBefore = readings;
      }
      request = requestAnimationFrame(count);
    });
    return () => cancelAnimationFrame(request);
  }, []);

  return (
    <p className="progress">
      Frames a second: {rates.frames}, lowest {Number.isFinite(rates.lowest) ? rates.lowest : 0}.
      Readings a second: {rates.reads}.
    </p>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <CameraBench />
    </StrictMode>,
  );
}
