import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import { describe, expect, it, vi } from 'vitest';
import { EYE_PLACES } from '../../../shared/gaze/classify';
import { loadFaceReader, readFace } from '../../../src/camera/faceLandmarker';

const engine = vi.hoisted(() => ({
  forVisionTasks: vi.fn(async (folder: string) => ({ folder })),
  createFromOptions: vi.fn(),
}));
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: engine.forVisionTasks },
  FaceLandmarker: { createFromOptions: engine.createFromOptions },
}));

/** The order in which the engine gave its 52 values when it was run on a drawn face. */
const ENGINE_ORDER =
  '_neutral browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft cheekSquintRight eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight eyeLookOutLeft eyeLookOutRight eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight'.split(
    ' ',
  );

/**
 * Makes what the engine gives for one picture, and notes everything that is read from its list.
 *
 * @param names - The names of the list, in its order.
 * @returns The result, and the places and names that were read.
 */
function find(names: readonly string[] = ENGINE_ORDER) {
  const placesRead = new Set<string>();
  const valuesRead = new Set<string>();
  const list = names.map(
    (categoryName, index) =>
      new Proxy(
        { categoryName, index, displayName: '', score: categoryName === 'eyeLookUpLeft' ? 1 : 0 },
        {
          get(value, key, receiver) {
            valuesRead.add(categoryName);
            return Reflect.get(value, key, receiver);
          },
        },
      ),
  );
  const categories = new Proxy(list, {
    get(value, key, receiver) {
      placesRead.add(String(key));
      return Reflect.get(value, key, receiver);
    },
  });
  const found: FaceLandmarkerResult = {
    faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0, visibility: 1 }]],
    faceBlendshapes: [{ categories, headIndex: 0, headName: '' }],
    facialTransformationMatrixes: [
      { rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, -2, -39, 1] },
    ],
  };
  return { found, placesRead, valuesRead };
}

describe('readFace', () => {
  it('reads the eight values of the eyes and touches no other', () => {
    const { found, placesRead, valuesRead } = find();

    expect(readFace(found)).toEqual({ across: 0, up: 15 });
    expect([...valuesRead].sort()).toEqual(Object.keys(EYE_PLACES).sort());
    expect([...placesRead].sort()).toEqual(Object.values(EYE_PLACES).map(String).sort());
  });

  it('empties what the engine found, with a face and when it cannot be read', () => {
    const empty = { faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] };
    const { found } = find();
    readFace(found);
    expect(found).toEqual(empty);

    const { found: mixedUp } = find([...ENGINE_ORDER].reverse());
    expect(() => readFace(mixedUp)).toThrow('eyeLookDownLeft');
    expect(mixedUp).toEqual(empty);
  });

  it('gives nothing when no face was found', () => {
    expect(
      readFace({ faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] }),
    ).toBeNull();
  });
});

describe('loadFaceReader', () => {
  it('loads the engine and the model from momus itself, and lets go of them', async () => {
    const landmarker = { detectForVideo: vi.fn(() => find().found), close: vi.fn() };
    engine.createFromOptions.mockResolvedValue(landmarker);
    expect(engine.forVisionTasks).not.toHaveBeenCalled();

    const reader = await loadFaceReader();
    const video = document.createElement('video');

    expect(engine.forVisionTasks).toHaveBeenCalledWith('/mediapipe');
    expect(engine.createFromOptions).toHaveBeenCalledWith(
      { folder: '/mediapipe' },
      expect.objectContaining({
        baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
      }),
    );
    expect(reader.read(video, 12)).toEqual({ across: 0, up: 15 });
    expect(landmarker.detectForVideo).toHaveBeenCalledWith(video, 12);
    reader.close();
    expect(landmarker.close).toHaveBeenCalledOnce();
  });

  it('leaves the code of the engine out until it is asked for', () => {
    for (const file of readdirSync('src/camera')) {
      expect(readFileSync(`src/camera/${file}`, 'utf8')).not.toMatch(
        /^import (?!type )[^;]*'@mediapipe/m,
      );
    }
  });

  it('names no host in any file of the camera', () => {
    const files = readdirSync('src/camera');
    expect(files).toContain('faceLandmarker.ts');

    for (const file of files) {
      expect(readFileSync(`src/camera/${file}`, 'utf8')).not.toMatch(
        /\/\/[a-z0-9]|\b[\w-]+\.(?:com|net|org|io|dev|co|app|cloud)\b/i,
      );
    }
  });
});

describe('the model file', () => {
  it('is the one its README describes', () => {
    const model = readFileSync('public/models/face_landmarker.task');
    const readme = readFileSync('public/models/README.md', 'utf8');

    expect(createHash('sha256').update(model).digest('hex')).toBe(
      '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
    );
    expect(readme).toContain('64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff');
    expect(readme).toContain(`${model.byteLength.toLocaleString('en-GB')} bytes`);
  });
});
