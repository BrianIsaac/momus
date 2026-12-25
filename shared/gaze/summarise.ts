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

/** Counts one answer while it lasts. It holds sums, the run and the look it is in, never a reading. */
export interface GazeTally {
  /** Takes in one reading, which holds until the next. */
  addGaze(gaze: Gaze, atMs: number): void;
  /** Ends the answer. */
  finishGaze(atMs: number): GazeMeasures | GazeGap;
}

/** Only a look away longer than this is counted. The sentence names the same three seconds. */
const LOOKED_AWAY_MS = 3000;
/*
 * The rule of settling: readings that differ from the settled state are held in doubt from the first
 * of them. They are all given to the state once those in doubt that differ come to less than 0.4
 * seconds and at least four times as long as they took has been spent in the state since the first of
 * them; where the readings end, or stop for more than a second, the time in the state before them
 * counts too. Otherwise they count as what they said. When those that differ come to 0.4 seconds, the
 * state is left, and the stretch then being read starts the new one.
 *
 * A look away is timed from its first reading away to its last reading away, across returns each
 * shorter than `GAZE_SETTLES_MS`, and is told only when that is more than `LOOKED_AWAY_MS`. Where
 * the state of looking away is left inside it, its parts are timed apart too: it is then told only
 * if one part is itself that long, however long the whole look is, and more than once when that
 * state, with the time away in doubt before it, lasted that long more than once.
 */
/** Readings that differ from the settled state, of either kind, end it when they add up to this. */
const GAZE_SETTLES_MS = 400;
/** How many times longer than a blink, or a slip of the engine, the state around it has to be. */
const GAZE_OUTLASTS_SLIP = 4;
/** How much of the answer has to be seen before a sentence about "this answer" is true. */
const GAZE_SEEN_SHARE = 0.9;

/**
 * Starts counting one answer.
 *
 * @param startMs - When the answer starts.
 * @returns The count.
 */
export function startGazeTally(startMs: number): GazeTally {
  const counted: Record<Gaze, number> = { facing: 0, away: 0, absent: 0 };
  let awayTimes = 0;
  let last: { readonly gaze: Gaze; readonly atMs: number } | null = null;
  /** The state that has settled, how long it has lasted, and the time away read before it settled. */
  let run: { readonly gaze: Gaze; ms: number; readonly earlierAwayMs: number } | null = null;
  /** The look being read, and where its part in the present state, or on the way to it, began. */
  let look: {
    readonly fromMs: number;
    toMs: number;
    partFromMs: number | null;
    isLong: boolean;
    longRuns: number;
  } | null = null;
  /** The readings since the first that differed from the run: what they said, and the last stretch. */
  let doubt: Record<Gaze, number> = { facing: 0, away: 0, absent: 0 };
  let stretch: { readonly gaze: Gaze; ms: number } | null = null;

  /** Adds up the time in doubt that agrees with the run, and the time that does not. */
  const weigh = (settled: Gaze): { sameMs: number; otherMs: number } => {
    let sameMs = 0;
    let otherMs = 0;
    for (const gaze of ['facing', 'away', 'absent'] as const) {
      const ms = doubt[gaze] + (stretch?.gaze === gaze ? stretch.ms : 0);
      if (gaze === settled) {
        sameMs += ms;
      } else {
        otherMs += ms;
      }
    }
    return { sameMs, otherMs };
  };

  /** Counts the run as its state, and what was in doubt before the last stretch as what it said. */
  const leaveRun = (): void => {
    if (run) {
      counted[run.gaze] += run.ms;
      if (look && run.gaze === 'away') {
        look.longRuns += run.earlierAwayMs + run.ms > LOOKED_AWAY_MS ? 1 : 0;
        look.partFromMs = null;
      }
    }
    counted.facing += doubt.facing;
    counted.away += doubt.away;
    counted.absent += doubt.absent;
    doubt = { facing: 0, away: 0, absent: 0 };
    run = null;
  };

  /** Tells the look, if it was long enough from its first reading away to its last. */
  const leaveLook = (): void => {
    if (look && look.toMs - look.fromMs > LOOKED_AWAY_MS) {
      awayTimes += Math.max(look.longRuns, look.isLong ? 1 : 0);
    }
    look = null;
  };

  const spend = (gaze: Gaze, fromMs: number, toMs: number): void => {
    const ms = toMs - fromMs;
    if (gaze === 'away') {
      if (look && fromMs - look.toMs >= GAZE_SETTLES_MS) {
        leaveLook();
      }
      look ??= { fromMs, toMs, partFromMs: null, isLong: false, longRuns: 0 };
      look.partFromMs ??= fromMs;
      look.toMs = toMs;
      look.isLong ||= toMs - look.partFromMs > LOOKED_AWAY_MS;
    }
    if (stretch && stretch.gaze !== gaze) {
      doubt[stretch.gaze] += stretch.ms;
      stretch = null;
    }
    stretch ??= { gaze, ms: 0 };
    stretch.ms += ms;
    run ??= { gaze, ms: 0, earlierAwayMs: 0 };
    const { sameMs, otherMs } = weigh(run.gaze);
    if (otherMs >= GAZE_SETTLES_MS) {
      const earlierAwayMs = gaze === 'away' ? doubt.away : 0;
      leaveRun();
      run = { ...stretch, earlierAwayMs };
      stretch = null;
    } else if (sameMs >= otherMs * GAZE_OUTLASTS_SLIP) {
      run.ms += sameMs + otherMs;
      doubt = { facing: 0, away: 0, absent: 0 };
      stretch = null;
    }
  };

  /** Ends the run where the readings end. What came before a slip has to outlast it alone. */
  const endReadings = (): void => {
    if (run) {
      const { sameMs, otherMs } = weigh(run.gaze);
      if (run.ms + sameMs >= otherMs * GAZE_OUTLASTS_SLIP) {
        run.ms += sameMs + otherMs;
        doubt = { facing: 0, away: 0, absent: 0 };
      } else if (stretch) {
        doubt[stretch.gaze] += stretch.ms;
      }
    }
    stretch = null;
    leaveRun();
    leaveLook();
  };

  /** Gives the last reading the time up to now, unless that is too long to know what happened. */
  const passTime = (atMs: number): void => {
    if (last && atMs - last.atMs <= LONGEST_GAP_MS) {
      spend(last.gaze, last.atMs, atMs);
    } else {
      endReadings();
    }
  };

  return {
    addGaze(gaze, atMs) {
      passTime(atMs);
      last = { gaze, atMs };
    },
    finishGaze(atMs) {
      passTime(atMs);
      endReadings();
      // Added up here from the same sums, so that an answer spent facing the camera is exactly 100%.
      const seenMs = counted.facing + counted.away + counted.absent;
      if (seenMs === 0 || seenMs < (atMs - startMs) * GAZE_SEEN_SHARE) {
        return 'tooLittleSeen';
      }
      const facedCameraPercent = toGazePercent(counted.facing / seenMs);
      return {
        facedCameraPercent,
        lookedAwayTimes: awayTimes,
        outOfPicturePercent: Math.min(
          toGazePercent(counted.absent / seenMs),
          100 - facedCameraPercent,
        ),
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
