import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import {
  type Direction,
  EYE_PLACES,
  type EyeLook,
  readDirection,
} from '../../shared/gaze/classify';

/** Where momus serves the engine and the model. `vite.config.ts` and `public/models/` put them there. */
const ENGINE_FOLDER = '/mediapipe';
const MODEL_FILE = '/models/face_landmarker.task';

/** Finds the face in the picture of a camera and says where it points. */
export interface FaceReader {
  /**
   * Reads the picture a video shows now.
   *
   * @returns Where the face points, or null when no face is found.
   */
  read(video: HTMLVideoElement, atMs: number): Direction | null;
  close(): void;
}

/**
 * Loads the engine and the model that find a face, both from momus itself. Call it only once the
 * person has agreed to the camera.
 *
 * The engine tries to send figures on its own use to its maker. The content security policy of the
 * page refuses that, and the engine works without.
 *
 * @returns The reader. Close it to let go of the engine.
 */
export async function loadFaceReader(): Promise<FaceReader> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const landmarker = await FaceLandmarker.createFromOptions(
    await FilesetResolver.forVisionTasks(ENGINE_FOLDER),
    {
      baseOptions: { modelAssetPath: MODEL_FILE, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    },
  );
  return {
    read: (video, atMs) => readFace(landmarker.detectForVideo(video, atMs)),
    close: () => landmarker.close(),
  };
}

/**
 * Turns what the engine found in one picture into a direction, and empties it.
 *
 * The engine hands over the points of the face and a list of 52 values, most of them on expression.
 * Only the eight that say where the eyes point are looked at, each by its place.
 *
 * @param found - What the engine found. It is empty afterwards, because the engine holds on to it.
 * @returns Where the face points, or null when no face was found.
 * @throws Error when the list is not in the order this was written for.
 */
export function readFace(found: FaceLandmarkerResult): Direction | null {
  try {
    const matrix = found.facialTransformationMatrixes[0];
    const list = found.faceBlendshapes[0]?.categories;
    if (!matrix || !list) {
      return null;
    }
    const eyes = Object.entries(EYE_PLACES).map(([name, place]) => {
      const value = list[place];
      if (value?.categoryName !== name) {
        throw new Error(`The face engine does not give ${name} where it is expected.`);
      }
      return [name, value.score];
    });
    return readDirection(matrix.data, Object.fromEntries(eyes) as EyeLook);
  } finally {
    found.faceLandmarks.length = 0;
    found.faceBlendshapes.length = 0;
    found.facialTransformationMatrixes.length = 0;
  }
}
