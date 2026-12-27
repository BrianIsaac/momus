import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../harness/fixtures.ts';
import { replay } from '../../harness/replay.ts';
import { scoreAnswer, scorePass } from '../../harness/score.ts';
import { RULES } from '../../shared/nudge/rules.ts';
import { scriptedJudge } from '../../shared/nudge/scriptedJudge.ts';

const { written } = loadAnswers();

/** How many calls each answer costs, in order: one at each pause where a nudge could still come. */
const CALLS = [2, 1, 1, 1, 1, 1, 1, 2, 2, 1];

/**
 * Plays an answer to the judge that knows its labels.
 *
 * @param answer - The answer.
 * @param takesMs - How long the judge takes.
 * @returns What came of it.
 */
function play(answer: (typeof written)[number], takesMs?: number) {
  let time = 0;
  const wait = async (ms: number): Promise<void> => {
    time += ms;
  };
  const script = takesMs === undefined ? { wait } : { wait, takesMs };
  return replay(answer, scriptedJudge(answer, script), () => time);
}

describe('the ten written answers with the scripted judge', () => {
  it.each(written)('$id earns exactly what a person says it does', async (answer) => {
    const result = await play(answer);
    const score = scoreAnswer(result);

    expect(result.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual(
      answer.expected.map(({ kind, earnedAfterWord }) => [kind, earnedAfterWord]),
    );
    expect(score.falseNudges).toEqual([]);
    expect(score.missed).toEqual([]);
    for (const delay of score.delays) {
      expect(delay).toBeGreaterThanOrEqual(RULES.stallMs);
      expect(delay).toBeLessThan(RULES.latestMs);
    }
  });

  it.each([50, 600, 1_090, 1_300])(
    'loses nothing with a judge that takes %i ms',
    async (takesMs) => {
      const replays = await Promise.all(written.map((answer) => play(answer, takesMs)));
      const score = scorePass(replays);

      expect(score).toMatchObject({ expected: 6, hits: 6, falseNudges: 0, lost: 0 });
      // A reply in the extra silence can still miss the two-second benchmark.
      expect(score.passed).toBe(takesMs <= 1_090);
      expect(replays.map(({ counts }) => counts.calls)).toEqual(CALLS);
      expect(score.slowestMs).toBeLessThanOrEqual(Math.max(1_200, 900 + takesMs) + 10);
    },
  );
});
