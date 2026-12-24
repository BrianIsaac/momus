/** Where a face points, in degrees. Straight into the lens is near zero for both. */
export interface Direction {
  /** Towards the right of the camera's picture, which is the person's own left. */
  readonly across: number;
  readonly up: number;
}

/** What one reading of the camera comes to. Nothing else of the picture is kept. */
export type Gaze = 'facing' | 'away' | 'absent';

/**
 * The only values read from the face engine's list, and their places in it. They say where the eyes
 * point. The rest of the list describes expression and is never read.
 */
export const EYE_PLACES = {
  eyeLookDownLeft: 11,
  eyeLookDownRight: 12,
  eyeLookInLeft: 13,
  eyeLookInRight: 14,
  eyeLookOutLeft: 15,
  eyeLookOutRight: 16,
  eyeLookUpLeft: 17,
  eyeLookUpRight: 18,
} as const;

/** How far each eye points each way, from 0 to 1. */
export type EyeLook = Readonly<Record<keyof typeof EYE_PLACES, number>>;

/** How many degrees an eye has turned when its value is 1. */
const EYE_DEGREES = 30;

/**
 * How far from the three-second look still counts as facing the camera, in degrees. It is wide enough
 * for somebody who reads the question on the screen below the camera.
 */
export const FACING_DEGREES = 25;

/** How long the look at the camera before the first question lasts. */
export const LOOK_MS = 3000;
/** How many readings the look needs at least. */
export const LOOK_READINGS = 10;
/** Two readings further apart than this have not seen what was between them. */
export const LONGEST_GAP_MS = 1000;

/**
 * Works out where a face points, from the way the head is turned and the way the eyes are.
 *
 * The place of the face in the picture is left out on purpose: the engine measures the head almost
 * as seen from the camera, so somebody who sits to one side and looks into the lens reads as nearly
 * straight ahead already.
 *
 * @param matrix - The 16 numbers that turn a face at rest into this one, column by column.
 * @param eyes - Where the eyes point.
 * @returns The direction.
 * @throws Error when the numbers cannot be a face.
 */
export function readDirection(matrix: readonly number[], eyes: EyeLook): Direction {
  // The third column is the way the nose points.
  const [x = Number.NaN, y = Number.NaN, z = Number.NaN] = matrix.slice(8, 11);
  const eyesAcross =
    (eyes.eyeLookOutLeft + eyes.eyeLookInRight - eyes.eyeLookInLeft - eyes.eyeLookOutRight) / 2;
  const eyesUp =
    (eyes.eyeLookUpLeft + eyes.eyeLookUpRight - eyes.eyeLookDownLeft - eyes.eyeLookDownRight) / 2;
  const across = toDegrees(Math.atan2(x, z)) + eyesAcross * EYE_DEGREES;
  const up = toDegrees(Math.atan2(y, Math.hypot(x, z))) + eyesUp * EYE_DEGREES;
  if (matrix.length !== 16 || !Number.isFinite(across) || !Number.isFinite(up)) {
    throw new Error('The face engine gave numbers that are not a face.');
  }
  return { across, up };
}

/**
 * Tells whether a face points at the camera.
 *
 * @param seen - Where the face points, or null when no face was found.
 * @param look - Where it pointed during the three-second look.
 * @returns What the reading comes to.
 */
export function classifyGaze(seen: Direction | null, look: Direction): Gaze {
  if (!seen) {
    return 'absent';
  }
  return isNear(seen, look) ? 'facing' : 'away';
}

/** The three-second look while it lasts: an average so far, never the readings themselves. */
export interface Look {
  readonly fromMs: number;
  readonly lastMs: number;
  readonly readings: number;
  readonly average: Direction;
}

/**
 * Adds a reading to the look at the camera. It starts again when no face was found, when the face
 * pointed somewhere else, or when too long has passed since the last reading.
 *
 * @param look - The look so far, or null at its start.
 * @param seen - Where the face points, or null when no face was found.
 * @param atMs - When it was read.
 * @returns The look so far, or null when it has to start again.
 */
export function continueLook(look: Look | null, seen: Direction | null, atMs: number): Look | null {
  if (!seen) {
    return null;
  }
  if (!look || atMs - look.lastMs > LONGEST_GAP_MS || !isNear(seen, look.average)) {
    return { fromMs: atMs, lastMs: atMs, readings: 1, average: seen };
  }
  const readings = look.readings + 1;
  const { across, up } = look.average;
  return {
    fromMs: look.fromMs,
    lastMs: atMs,
    readings,
    average: {
      across: across + (seen.across - across) / readings,
      up: up + (seen.up - up) / readings,
    },
  };
}

/**
 * Tells whether the look at the camera has lasted long enough.
 *
 * @param look - The look so far.
 */
export function isLookDone({ fromMs, lastMs, readings }: Look): boolean {
  return lastMs - fromMs >= LOOK_MS && readings >= LOOK_READINGS;
}

/**
 * Tells whether two directions are close enough to be the same for a person.
 *
 * @param one - A direction.
 * @param other - Another.
 */
function isNear(one: Direction, other: Direction): boolean {
  return Math.hypot(one.across - other.across, one.up - other.up) <= FACING_DEGREES;
}

/**
 * Turns radians into degrees.
 *
 * @param radians - The angle.
 */
function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
