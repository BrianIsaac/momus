import { describe, expect, it } from 'vitest';
import {
  classifyGaze,
  EYE_PLACES,
  type EyeLook,
  readDirection,
  type Direction,
} from '../../../shared/gaze/classify';
import { continueGazeRun, type GazeRun, gazeSituation } from '../../../shared/gaze/live';
import trace from '../../fixtures/gaze/27-live-conditions.json';

/** Read the same numeric trace as the report, without settling brief changes. */
function direction({
  matrix,
  eyes,
}: {
  matrix?: number[];
  eyes?: number[];
  ms?: number;
}): Direction | null {
  if (!matrix || !eyes) return null;
  const values = Object.fromEntries(Object.keys(EYE_PLACES).map((key, i) => [key, eyes[i]]));
  return readDirection(matrix, values as EyeLook);
}

/** Check every reading, including the first millisecond over a boundary. */
function replay(
  reference: Direction | null,
  resetAt?: number,
): Map<number, ReturnType<typeof gazeSituation>> {
  const results = new Map<number, ReturnType<typeof gazeSituation>>();
  let run: GazeRun | null = null;
  let start = 0;
  for (const stretch of trace.answer) {
    const end = start + stretch.ms;
    const gaze =
      reference && !('unread' in stretch) ? classifyGaze(direction(stretch), reference) : null;
    for (let at = start; at < end; at += 100) {
      if (at === resetAt) run = null;
      run = continueGazeRun(run, gaze, at);
      results.set(at, gazeSituation(run, at));
      if (at === start + 3000 && at + 1 < end) {
        run = continueGazeRun(run, gaze, at + 1);
        results.set(at + 1, gazeSituation(run, at + 1));
      }
    }
    start = end;
  }
  return results;
}

describe('the live camera trace', () => {
  it('gives only the current situation, with no grace for a blink, return or frozen feed', () => {
    for (const [at, actual] of replay(direction(trace.look))) {
      const expected =
        (at >= 40000 && at < 41000) || (at > 59500 && at < 60000)
          ? 'repeatedAway'
          : (at >= 60000 && at < 61000) || (at > 64100 && at < 65200)
            ? 'lateDrift'
            : (at > 68200 && at < 69200) || (at > 88000 && at < 90000)
              ? 'outOfPicture'
              : null;
      expect(actual, `at ${at} ms`).toBe(expected);
    }
  });

  it('drops the first long look on reset, so the second alone earns nothing', () => {
    const reset = replay(direction(trace.look), 36000);
    expect(reset.get(40000)).toBeNull();
    expect(reset.get(60000)).toBe('lateDrift');
  });

  it('gives nothing without a reference, even when no face is found', () => {
    expect(new Set(replay(null).values())).toEqual(new Set([null]));
  });

  it('does not count an earlier look lasting exactly three seconds or a fleeting third look', () => {
    let run: GazeRun | null = null;
    for (const at of [
      39000, 40000, 41000, 42000, 42100, 42200, 43200, 44200, 45200, 45300, 45400, 45500,
    ]) {
      run = continueGazeRun(run, at === 42100 || at === 45400 ? 'facing' : 'away', at);
      expect(gazeSituation(run, at)).toBeNull();
    }
  });

  it('breaks a run after a gap over one second even without an explicit interruption', () => {
    let run: GazeRun | null = null;
    for (const at of [60000, 61000, 62000, 63000, 63001]) {
      run = continueGazeRun(run, 'away', at);
    }
    expect(gazeSituation(run, 63001)).toBe('lateDrift');
    expect(gazeSituation(run, 64002)).toBeNull();
    expect(gazeSituation(continueGazeRun(run, 'away', 64002), 64002)).toBeNull();
  });
});
