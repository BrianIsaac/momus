import { type Gaze, LONGEST_GAP_MS } from './classify.ts';

/*
 * Every name declared in this file is the name of a measure of the camera. They are used for nothing
 * else: `tests/cameraSends.test.ts` refuses them in a file that does not keep the camera rule.
 */

/** What was counted in one answer. It never leaves the tab. */
export interface GazeMeasures {
  readonly facedCameraPercent: number;
  readonly lookedAwayTimes: number;
  readonly outOfPicturePercent: number;
}

/** Why there is nothing to say: no three-second look, or too little of the answer was seen. */
export type GazeGap = 'noLookAtCamera' | 'tooLittleSeen';

/** Counts one answer while it lasts. It holds sums and the run it is in, never a reading. */
export interface GazeTally {
  /** Takes in one reading, which holds until the next. */
  addGaze(gaze: Gaze, atMs: number): void;
  /** Ends the answer. */
  finishGaze(atMs: number): GazeMeasures | GazeGap;
}

/** Only a look away longer than this is counted. The sentence names the same three seconds. */
const LOOKED_AWAY_MS = 3000;
/** What lasts less than this is a blink or a slip of the engine, and belongs to what was before it. */
const GAZE_SETTLES_MS = 400;
/** How much of the answer has to be seen before a sentence about "this answer" is true. */
const GAZE_SEEN_SHARE = 0.9;

/**
 * Starts counting one answer.
 *
 * @param startMs - When the answer starts.
 * @returns The count.
 */
export function startGazeTally(startMs: number): GazeTally {
  // Whole milliseconds, so that sums taken in another order still come to the same.
  const fromMs = Math.round(startMs);
  let seenMs = 0;
  let facedMs = 0;
  let absentMs = 0;
  let awayTimes = 0;
  let last: { readonly gaze: Gaze; readonly atMs: number } | null = null;
  /** The run that has settled, and what came after it but has not lasted long enough yet. */
  let run: { readonly gaze: Gaze; ms: number } | null = null;
  let next: { readonly gaze: Gaze; ms: number } | null = null;

  const endRun = (): void => {
    if (run?.gaze === 'facing') {
      facedMs += run.ms;
    } else if (run?.gaze === 'absent') {
      absentMs += run.ms;
    } else if (run && run.ms > LOOKED_AWAY_MS) {
      awayTimes += 1;
    }
    run = null;
  };

  const takeBack = (): void => {
    if (run && next) {
      run.ms += next.ms;
    }
    next = null;
  };

  const spend = (gaze: Gaze, ms: number): void => {
    seenMs += ms;
    run ??= { gaze, ms: 0 };
    if (gaze === run.gaze) {
      takeBack();
      run.ms += ms;
      return;
    }
    if (next?.gaze !== gaze) {
      takeBack();
      next = { gaze, ms: 0 };
    }
    next.ms += ms;
    if (next.ms >= GAZE_SETTLES_MS) {
      const settled = next;
      endRun();
      run = settled;
      next = null;
    }
  };

  /** Gives the last reading the time up to now, unless that is too long to know what happened. */
  const passTime = (atMs: number): void => {
    if (last && atMs - last.atMs <= LONGEST_GAP_MS) {
      spend(last.gaze, atMs - last.atMs);
    } else {
      takeBack();
      endRun();
    }
  };

  return {
    addGaze(gaze, readMs) {
      const atMs = Math.round(readMs);
      passTime(atMs);
      last = { gaze, atMs };
    },
    finishGaze(endMs) {
      const atMs = Math.round(endMs);
      passTime(atMs);
      takeBack();
      endRun();
      if (seenMs === 0 || seenMs < (atMs - fromMs) * GAZE_SEEN_SHARE) {
        return 'tooLittleSeen';
      }
      const facedCameraPercent = toGazePercent(facedMs / seenMs);
      return {
        facedCameraPercent,
        lookedAwayTimes: awayTimes,
        outOfPicturePercent: Math.min(toGazePercent(absentMs / seenMs), 100 - facedCameraPercent),
      };
    },
  };
}

/**
 * Writes a share as a whole percentage. Only nothing is 0% and only everything is 100%, so that
 * "100%" never stands beside a look away.
 *
 * @param share - The share, from 0 to 1.
 */
function toGazePercent(share: number): number {
  if (share === 0 || share === 1) {
    return share * 100;
  }
  return Math.min(99, Math.max(1, Math.round(share * 100)));
}

/** What is said when there is nothing to count from. */
const GAZE_GAP_SENTENCES: Readonly<Record<GazeGap, string>> = {
  noLookAtCamera:
    'There was no three-second look at the camera to compare this answer with, so there is nothing to say.',
  tooLittleSeen: 'The camera did not see enough of this answer, so there is nothing to say.',
};

/**
 * Puts what was counted into words. There is no score, and nothing is said about expression, mood or
 * nerves.
 *
 * @param counted - What was counted, or why nothing was.
 * @returns The sentences, in the order they are shown.
 */
export function describeGaze(counted: GazeMeasures | GazeGap): string[] {
  if (typeof counted === 'string') {
    return [GAZE_GAP_SENTENCES[counted]];
  }
  const { facedCameraPercent, lookedAwayTimes, outOfPicturePercent } = counted;
  return [
    `Faced the camera for ${facedCameraPercent}% of this answer`,
    `Looked away for more than three seconds, ${lookedAwayTimes} ${lookedAwayTimes === 1 ? 'time' : 'times'}`,
    `Out of the picture for ${outOfPicturePercent}% of this answer`,
  ];
}
