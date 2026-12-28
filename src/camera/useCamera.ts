import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  classifyGaze,
  continueLook,
  type Direction,
  type Gaze,
  isLookDone,
  type Look,
} from '../../shared/gaze/classify';
import {
  continueGazeRun,
  type GazeRun,
  gazeSituation,
  type GazeSituation,
} from '../../shared/gaze/live';
import {
  type GazeGap,
  type GazeMeasures,
  type GazeTally,
  startGazeTally,
} from '../../shared/gaze/summarise';
import { type ConsentRecord, readConsent } from '../session/consent';
import { type DeviceProblem, nameProblem } from '../session/deviceProblem';
import { type FaceReader, loadFaceReader } from './faceLandmarker';

/** Ten readings a second. */
const READ_EVERY_MS = 100;
/** The time to look up from the button before the three-second look is measured. */
const LOOK_UP_MS = 1000;
/** How long no face has to be found before the person is told. */
const TELL_NO_FACE_MS = 1000;
/** A tab out of sight for this long is taken to have been left. */
export const LEFT_AFTER_MS = 10_000;

/** What the camera is doing, or why it is off although it was asked for. */
export type CameraState = 'off' | 'opening' | 'loading' | 'on' | CameraProblem;
export type CameraProblem = DeviceProblem | 'stopped' | 'left';

/** What the preview needs to know. */
export interface CameraView {
  readonly state: CameraState;
  /** False once no face has been found for a while. */
  readonly hasFace: boolean;
  readonly look: 'todo' | 'looking' | 'done';
  readonly isAnswering: boolean;
  /** Set once at an opportunity, cleared as soon as the situation changes. */
  readonly gazeReminder?: GazeSituation | null;
  /** Only the bench asks for a live label. */
  readonly gazeSituation?: GazeSituation | null;
}

/** The camera, as the preview uses it. */
export interface Camera extends CameraView {
  /** Shows the picture in a video, which is also where it is read from. */
  showIn(video: HTMLVideoElement | null): void;
  /** Starts the three-second look at the camera, or takes it again. */
  startLook(): void;
  /** Asks for the camera again after a problem. */
  tryAgain(): void;
}

/** What the camera is wanted for, and who is told what was counted. */
export interface CameraUse {
  /** Whether the camera may be on. It is opened only when the consent record says yes as well. */
  readonly isWanted: boolean;
  /** The number of the question being answered, or null. */
  readonly answering: number | null;
  /** Given what was counted when an answer ends. Not called for a person who said no to the camera. */
  readonly onCounted: (question: number, counted: GazeMeasures | GazeGap) => void;
  /** Loads what finds a face. Tests give their own. */
  readonly load?: () => Promise<FaceReader>;
  /** Set only when the camera bench creates its reader. */
  readonly bench?: boolean;
  /** Whether to follow consecutive readings, and when the text engine spared a place. */
  readonly reminders?: boolean;
  readonly opportunityAt?: number | null;
  readonly answerAgeMs?: number;
}

/**
 * Where the person looked in the three-second look, as two angles, and the consent it was taken under.
 * It is kept in memory for the whole interview, because each screen shows a preview of its own.
 */
let keptLook: { readonly consent: ConsentRecord; readonly direction: Direction } | null = null;

/**
 * The consent under which the browser refused the camera. Until the person asks for it again it is not
 * opened, because many browsers would put their question over an answer that has just begun. Each
 * screen has a camera of its own, so this is kept for all of them.
 */
let refusedUnder: ConsentRecord | null = null;

/** Reads the three-second look. One taken before consent was asked again is forgotten. */
function readLook(): Direction | null {
  if (keptLook?.consent !== readConsent()) {
    keptLook = null;
  }
  return keptLook?.direction ?? null;
}

const OFF: CameraView = { state: 'off', hasFace: true, look: 'todo', isAnswering: false };

/**
 * Runs the camera: opens it once it is wanted and agreed to, counts each answer, and turns it off.
 *
 * The camera goes off when an answer ends, when it is no longer wanted, when the tab is closed or left
 * out of sight, when the screen that uses this is left, and when consent is withdrawn. After an answer
 * it comes back on for the next one, or when `isWanted` has been false in between, unless the browser
 * has refused it: then it waits for `tryAgain`.
 *
 * @param use - What the camera is wanted for.
 * @returns The camera, to give to the preview. Without a preview nothing can be read.
 */
export function useCamera({
  isWanted,
  answering,
  onCounted,
  load,
  bench = false,
  reminders = false,
  opportunityAt = null,
  answerAgeMs = 0,
}: CameraUse): Camera {
  const [view, setView] = useState(OFF);
  const tell = useRef(onCounted);
  const [camera] = useState(() =>
    createCamera(setView, (...counted) => tell.current(...counted), load ?? loadFaceReader, bench),
  );

  useEffect(() => {
    tell.current = onCounted;
  }, [onCounted]);
  useLayoutEffect(() => {
    camera.coach(reminders, opportunityAt, answerAgeMs);
  }, [camera, reminders, opportunityAt, answerAgeMs]);
  useEffect(() => camera.start(), [camera]);
  useEffect(() => camera.use(isWanted, answering), [camera, isWanted, answering]);

  return { ...view, ...camera.controls };
}

/**
 * Makes the camera behind the hook. All it holds of what was measured is the counts of the answer that
 * is going on, when a face was last found, and the average so far of a three-second look.
 *
 * @param show - Given every change of what the preview shows.
 * @param tell - Given what was counted in an answer.
 * @param load - Loads what finds a face.
 * @param bench - Whether to measure consecutive readings for the bench label.
 */
function createCamera(
  show: (view: CameraView) => void,
  tell: CameraUse['onCounted'],
  load: () => Promise<FaceReader>,
  bench: boolean,
) {
  let view = OFF;
  let isWanted = false;
  let answering: number | null = null;
  let video: HTMLVideoElement | null = null;
  /** Goes up each time the camera is opened or closed, so that what arrives late can tell. */
  let opening = 0;
  let stream: MediaStream | null = null;
  let reader: FaceReader | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  let telling: ReturnType<typeof setTimeout> | undefined;

  let look: { readonly fromMs: number; soFar: Look | null } | null = null;
  let tally: GazeTally | null = null;
  let answerStartMs = 0;
  let gazeRun: GazeRun | null = null;
  let reminders = false;
  let speechStartMs = 0;
  let lastFaceMs = 0;
  /** The place in the video of the last picture read, so that one that stands still is not read twice. */
  let lastPicture = -1;

  const update = (change: Partial<CameraView>): void => {
    const next = { ...view, ...change };
    if (Object.entries(next).some(([name, value]) => view[name as keyof CameraView] !== value)) {
      view = next;
      show(view);
    }
  };

  /** Missing pictures cannot prolong a run or mean no face. Only the bench gets a continuous label. */
  const observe = (reading: Gaze | null, atMs: number): void => {
    const ageMs = atMs - answerStartMs;
    gazeRun = continueGazeRun(gazeRun, reading, ageMs);
    if (bench) update({ gazeSituation: gazeSituation(gazeRun, ageMs) });
    if (
      view.gazeReminder &&
      gazeSituation(gazeRun, ageMs, atMs - speechStartMs) !== view.gazeReminder
    ) {
      update({ gazeReminder: null });
    }
  };

  /** Clear the label on interruption, even if the timer stops with the camera. */
  const clearGazeRun = (): void => {
    if (gazeRun) {
      gazeRun = null;
      update({ gazeSituation: null, gazeReminder: null });
    }
  };

  const stopLook = (): void => {
    look = null;
    update({ look: readLook() ? 'done' : 'todo' });
  };

  const close = (state: CameraState): void => {
    opening += 1;
    clearInterval(timer);
    for (const track of stream?.getTracks() ?? []) {
      track.stop();
    }
    stream = null;
    if (video) {
      video.srcObject = null;
    }
    const closing = reader;
    reader = null;
    lastPicture = -1;
    clearGazeRun();
    stopLook();
    update({ state, hasFace: true });
    closing?.close();
  };

  /** Turns the camera off and drops the count. The look goes with the consent: see `readLook`. */
  const forget = (): void => {
    tally = null;
    close('off');
  };

  const read = (): void => {
    if (!readConsent().camera) {
      forget();
      return;
    }
    if (
      !reader ||
      !video ||
      document.hidden ||
      video.readyState < video.HAVE_CURRENT_DATA ||
      video.currentTime === lastPicture
    ) {
      if (gazeRun) observe(null, performance.now());
      return;
    }
    lastPicture = video.currentTime;
    const atMs = performance.now();
    let seen: Direction | null;
    try {
      seen = reader.read(video, atMs);
    } catch {
      close('failed');
      return;
    }
    if (seen) {
      lastFaceMs = atMs;
    }
    update({ hasFace: atMs - lastFaceMs < TELL_NO_FACE_MS });
    if (look && atMs >= look.fromMs) {
      look.soFar = continueLook(look.soFar, seen, atMs);
      if (look.soFar && isLookDone(look.soFar)) {
        keptLook = { consent: readConsent(), direction: look.soFar.average };
        stopLook();
      }
    }
    const lookedAt = readLook();
    if (tally && lookedAt) {
      const reading = classifyGaze(seen, lookedAt);
      tally.addGaze(reading, atMs);
      if (bench || reminders) observe(reading, atMs);
    } else if (gazeRun) {
      clearGazeRun();
    }
  };

  const open = async (): Promise<void> => {
    close('off');
    if (!readConsent().camera) {
      forget();
      return;
    }
    if (document.hidden) {
      close('left');
      return;
    }
    const mine = opening;
    const isStale = (): boolean => mine !== opening;
    update({ state: 'opening' });
    timer = setInterval(read, READ_EVERY_MS);
    let opened: MediaStream;
    try {
      opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      });
    } catch (error) {
      if (!isStale()) {
        const problem = nameProblem(error);
        refusedUnder = problem === 'refused' ? readConsent() : null;
        close(problem);
      }
      return;
    }
    refusedUnder = null;
    if (isStale() || !readConsent().camera) {
      for (const track of opened.getTracks()) {
        track.stop();
      }
      if (!isStale()) {
        forget();
      }
      return;
    }
    stream = opened;
    for (const track of opened.getTracks()) {
      track.addEventListener('ended', () => {
        if (!isStale()) {
          close('stopped');
        }
      });
    }
    controls.showIn(video);
    update({ state: 'loading' });
    try {
      const loaded = await load();
      if (isStale()) {
        loaded.close();
        return;
      }
      reader = loaded;
      lastFaceMs = performance.now();
      update({ state: 'on' });
    } catch {
      if (!isStale()) {
        close('failed');
      }
    }
  };

  /** Ends the answer and turns the camera off. Gives what there is to tell, if anything. */
  const endAnswer = (): (() => void) | null => {
    const question = answering;
    const counted = tally?.finishGaze(performance.now());
    tally = null;
    close('off');
    if (!readConsent().camera) {
      forget();
      return null;
    }
    const result = readLook() ? counted : 'noLookAtCamera';
    return counted && result && question !== null ? () => tell(question, result) : null;
  };

  const controls = {
    showIn(shown: HTMLVideoElement | null): void {
      video = shown;
      if (video) {
        video.srcObject = stream;
      }
    },
    startLook(): void {
      if (view.state === 'on' && !view.isAnswering) {
        look = { fromMs: performance.now() + LOOK_UP_MS, soFar: null };
        update({ look: 'looking' });
      }
    },
    tryAgain(): void {
      if (isWanted) {
        void open();
      }
    },
  };

  const watchTab = (): void => {
    clearTimeout(leaving);
    if (document.hidden) {
      clearGazeRun();
      leaving = setTimeout(leave, LEFT_AFTER_MS);
    }
  };
  const leave = (): void => {
    if (stream || view.state === 'opening') {
      close('left');
    }
  };

  return {
    controls,
    /** Inspect the current run only once. A later reading can withdraw a line, never earn one. */
    coach(enabled: boolean, at: number | null, age: number): void {
      reminders = enabled;
      if (!enabled && !bench) clearGazeRun();
      if (!enabled || at === null || !tally || !readLook() || document.hidden) {
        if (view.gazeReminder) update({ gazeReminder: null });
        return;
      }
      speechStartMs = at - age;
      const now = performance.now();
      const then = gazeSituation(gazeRun, at - answerStartMs, age);
      const current = gazeSituation(gazeRun, now - answerStartMs, now - speechStartMs);
      update({ gazeReminder: then === current ? current : null });
    },
    /** Watches the tab until the page takes the camera down again. */
    start(): () => void {
      document.addEventListener('visibilitychange', watchTab);
      window.addEventListener('pagehide', leave);
      clearTimeout(telling);
      return () => {
        document.removeEventListener('visibilitychange', watchTab);
        window.removeEventListener('pagehide', leave);
        clearTimeout(leaving);
        const report = endAnswer();
        isWanted = false;
        answering = null;
        if (report) {
          // Strict mode takes the camera down and starts it again at once, which ends no answer.
          telling = setTimeout(report, 0);
        }
      };
    },
    /** Takes in what the camera is wanted for now. */
    use(nowWanted: boolean, nowAnswering: number | null): void {
      if (answering !== null && nowAnswering !== answering) {
        endAnswer()?.();
      }
      const starts = nowAnswering !== null && nowAnswering !== answering;
      const isAsked = !isWanted || starts;
      isWanted = nowWanted;
      answering = nowAnswering;
      if (starts) {
        stopLook();
        answerStartMs = performance.now();
        tally = isWanted && readConsent().camera ? startGazeTally(answerStartMs) : null;
      }
      update({ isAnswering: answering !== null });
      if (!isWanted) {
        close('off');
      } else if (isAsked && !stream && view.state !== 'opening') {
        if (refusedUnder === readConsent()) {
          close('refused');
        } else {
          void open();
        }
      }
    },
  };
}
