import { type Gaze, LONGEST_GAP_MS } from './classify.ts';

/** Observations only. The camera cannot tell why somebody turned away. */
export type GazeSituation = 'repeatedAway' | 'lateDrift' | 'outOfPicture';

/** Only the current stretch and whether an earlier look away qualified, for one answer. */
export interface GazeRun {
  readonly gazeReading: Gaze | null;
  readonly gazeSinceMs: number;
  readonly gazeAtMs: number;
  readonly earlierLongAway: boolean;
}

const LIVE_GAZE_MS = 3000;

/** Time between actual readings, without giving the last one any time it has not seen. */
function longGazeRun(run: GazeRun): boolean {
  return run.gazeAtMs - run.gazeSinceMs > LIVE_GAZE_MS;
}

/**
 * Start with null for each answer. Ages are milliseconds since that answer began.
 * A missing feed or reference gives null, distinct from a picture with no face.
 * Unlike the report, a single different reading breaks the stretch.
 */
export function continueGazeRun(
  previous: GazeRun | null,
  reading: Gaze | null,
  ageMs: number,
): GazeRun {
  if (previous && ageMs >= previous.gazeAtMs) {
    if (reading === previous.gazeReading && ageMs - previous.gazeAtMs <= LONGEST_GAP_MS) {
      return { ...previous, gazeAtMs: ageMs };
    }
    return {
      gazeReading: reading,
      gazeSinceMs: ageMs,
      gazeAtMs: ageMs,
      earlierLongAway:
        previous.earlierLongAway || (previous.gazeReading === 'away' && longGazeRun(previous)),
    };
  }
  return { gazeReading: reading, gazeSinceMs: ageMs, gazeAtMs: ageMs, earlierLongAway: false };
}

/** The bench starts its clock at the button. The interview supplies age from the first word. */
export function gazeSituation(
  run: GazeRun | null,
  nowMs: number,
  ageMs = nowMs,
): GazeSituation | null {
  if (
    !run ||
    !(ageMs >= 40_000 && ageMs < 90_000) ||
    nowMs < run.gazeAtMs ||
    nowMs - run.gazeAtMs > LONGEST_GAP_MS ||
    !longGazeRun(run)
  )
    return null;

  if (run.gazeReading === 'absent') return 'outOfPicture';
  if (run.gazeReading !== 'away') return null;
  if (ageMs >= 60_000) return 'lateDrift';
  return run.earlierLongAway ? 'repeatedAway' : null;
}

/** An invitation for the current reading, shown only at the reserved pause. */
export const GAZE_REMINDER: Readonly<Record<GazeSituation, string>> = {
  repeatedAway: 'If you’re using notes, look up for your next point.',
  lateDrift: 'Try your next sentence towards the camera.',
  outOfPicture: 'Check that your face is in the frame.',
};
