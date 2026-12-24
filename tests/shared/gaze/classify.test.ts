import { describe, expect, it } from 'vitest';
import {
  classifyGaze,
  continueLook,
  type Direction,
  EYE_PLACES,
  type EyeLook,
  FACING_DEGREES,
  isLookDone,
  type Look,
  readDirection,
} from '../../../shared/gaze/classify.ts';

const AHEAD: Direction = { across: 0, up: 0 };
const STILL: EyeLook = {
  eyeLookDownLeft: 0,
  eyeLookDownRight: 0,
  eyeLookInLeft: 0,
  eyeLookInRight: 0,
  eyeLookOutLeft: 0,
  eyeLookOutRight: 0,
  eyeLookUpLeft: 0,
  eyeLookUpRight: 0,
};

/**
 * Writes the matrix of a head whose nose points one way.
 *
 * @param x - Towards the right of the picture.
 * @param y - Up.
 * @param z - Towards the camera.
 */
function pointing(x: number, y: number, z: number): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, x, y, z, 0, 5, -2, -39, 1];
}

/**
 * Takes a look at the camera, ten readings a second.
 *
 * @param seen - Each reading in turn.
 * @param stepMs - The time between two.
 */
function lookAt(seen: readonly (Direction | null)[], stepMs = 100): Look | null {
  return seen.reduce<Look | null>(
    (look, direction, index) => continueLook(look, direction, index * stepMs),
    null,
  );
}

describe('readDirection', () => {
  it('reads the way the nose points from the third column of the matrix', () => {
    expect(readDirection(pointing(0, 0, 1), STILL)).toEqual(AHEAD);
    expect(readDirection(pointing(1, 0, 1), STILL)).toEqual({ across: 45, up: 0 });
    expect(readDirection(pointing(0, -1, 1), STILL).up).toBeCloseTo(-45);
  });

  it('adds the way the eyes point, on the same side as the head', () => {
    const toOwnLeft = { ...STILL, eyeLookOutLeft: 1, eyeLookInRight: 1 };
    const toOwnRight = { ...STILL, eyeLookInLeft: 1, eyeLookOutRight: 1 };
    const down = { ...STILL, eyeLookDownLeft: 0.5, eyeLookDownRight: 0.5 };
    const up = { ...STILL, eyeLookUpLeft: 0.5, eyeLookUpRight: 0.5 };

    expect(readDirection(pointing(0, 0, 1), toOwnLeft)).toEqual({ across: 30, up: 0 });
    expect(readDirection(pointing(0, 0, 1), toOwnRight)).toEqual({ across: -30, up: 0 });
    expect(readDirection(pointing(0, 0, 1), down)).toEqual({ across: 0, up: -15 });
    expect(readDirection(pointing(0, 0, 1), up)).toEqual({ across: 0, up: 15 });
    expect(readDirection(pointing(1, 0, 1), toOwnRight).across).toBeCloseTo(15);
  });

  it('refuses numbers that cannot be a face', () => {
    expect(() => readDirection([], STILL)).toThrow('not a face');
    expect(() => readDirection(pointing(Number.NaN, 0, 1), STILL)).toThrow('not a face');
    expect(() => readDirection(pointing(0, 0, 1).slice(0, 12), STILL)).toThrow('not a face');
    expect(() => readDirection(pointing(0, 0, 1), { ...STILL, eyeLookUpLeft: Number.NaN })).toThrow(
      'not a face',
    );
  });

  it('knows the eight places of the eyes and no other', () => {
    expect(Object.keys(EYE_PLACES).filter((name) => !name.startsWith('eyeLook'))).toEqual([]);
    expect(Object.values(EYE_PLACES)).toEqual([11, 12, 13, 14, 15, 16, 17, 18]);
  });
});

describe('classifyGaze', () => {
  it('compares with the look at the camera, and not with straight ahead', () => {
    const look = { across: 40, up: -10 };

    expect(classifyGaze(look, look)).toBe('facing');
    expect(classifyGaze(AHEAD, look)).toBe('away');
    expect(classifyGaze(null, look)).toBe('absent');
  });

  it('draws the line at the same angle on every side', () => {
    for (const [across, up] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.6, 0.8],
    ] as const) {
      const at = (degrees: number) => ({ across: across * degrees, up: up * degrees });
      expect(classifyGaze(at(FACING_DEGREES - 0.1), AHEAD)).toBe('facing');
      expect(classifyGaze(at(FACING_DEGREES + 0.1), AHEAD)).toBe('away');
    }
  });
});

describe('the three-second look', () => {
  it('is done after three seconds, and gives the average', () => {
    const readings = Array.from({ length: 31 }, (_, index) => ({ across: index % 2, up: 4 }));
    const done = lookAt(readings);
    const early = lookAt(readings.slice(0, 30));

    expect(early && isLookDone(early)).toBe(false);
    expect(done && isLookDone(done)).toBe(true);
    expect(done?.average.across).toBeCloseTo(15 / 31);
    expect(done?.average.up).toBeCloseTo(4);
  });

  it.each([
    ['no face was found', null],
    ['the face pointed somewhere else', { across: 60, up: 0 }],
  ])('starts again when %s', (_why, other) => {
    const steady = Array.from({ length: 25 }, () => AHEAD);
    const look = lookAt([...steady, other, ...steady]);

    expect(look?.readings).toBe(25);
    expect(look?.average).toEqual(AHEAD);
    expect(look && isLookDone(look)).toBe(false);
  });

  it('starts again after a gap, and needs more than a few readings', () => {
    expect(lookAt([AHEAD, AHEAD, AHEAD], 1100)?.readings).toBe(1);

    const sparse = lookAt([AHEAD, AHEAD, AHEAD, AHEAD, AHEAD], 900);
    expect(sparse?.readings).toBe(5);
    expect(sparse && isLookDone(sparse)).toBe(false);
  });
});
