import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../harness/fixtures.ts';
import { replay } from '../../harness/replay.ts';
import { listStops, measureStops } from '../../harness/stops.ts';
import { scriptedJudge } from '../../shared/nudge/scriptedJudge.ts';
import type { Judge, Said } from '../../shared/nudge/types.ts';

const { written } = loadAnswers();
const STOPS = listStops(written);

/**
 * Measures the stops on a clock that a judge moves.
 *
 * @param said - What the judge says, or nothing for the judge that knows the labels.
 * @returns Whether every stop was right, and what was printed.
 */
async function measureWith(said?: Said): Promise<{ met: boolean; output: string }> {
  let time = 0;
  const wait = async (ms: number): Promise<void> => {
    time += ms;
  };
  const printed: string[] = [];
  const met = await measureStops({
    answers: written,
    judgeFor: (answer): Judge =>
      said ? { judge: async () => said } : scriptedJudge(answer, { wait }),
    now: () => time,
    print: (text) => printed.push(text),
  });
  return { met, output: printed.join('\n') };
}

describe('answers that stop before 40 seconds', () => {
  it('are broken off before 40 seconds, on the side of the result they say', () => {
    expect(STOPS.filter(({ isResultSaid }) => !isResultSaid)).toHaveLength(9);
    expect(STOPS.filter(({ isResultSaid }) => isResultSaid).length).toBeGreaterThan(0);
    for (const { answer, isResultSaid } of STOPS) {
      const { words, said } = answer;
      expect((words.at(-1)?.end ?? 0) - (words[0]?.start ?? 0)).toBeLessThan(40_000);
      expect(said.result !== null && said.result.toWord < words.length).toBe(isResultSaid);
    }
  });

  it('get the line where the result is unsaid and nowhere else', async () => {
    const { met, output } = await measureWith();

    expect(met).toBe(true);
    expect(output).toContain(`${STOPS.length} of ${STOPS.length} as they should be`);
  });

  it.each([
    ['finds a result everywhere', { ownPart: null, specifics: null, result: 'I' }, 'no line'],
    ['finds one nowhere', { ownPart: null, specifics: null, result: null }, 'the line'],
  ])('are wrong with a judge that %s', async (_, said, shows) => {
    const { met, output } = await measureWith(said);

    expect(met).toBe(false);
    expect(output).toMatch(new RegExp(`WRONG: .*${shows}`));
  });

  it('get no line when the person goes on just before five seconds have passed', async () => {
    for (const { answer } of STOPS.filter(({ isResultSaid }) => !isResultSaid)) {
      const whole = written.find(({ id }) => id === answer.id) ?? expect.fail();
      const stop = answer.words.at(-1)?.end ?? 0;
      const next = whole.words[answer.words.length]?.start ?? 0;
      const words = whole.words.map((word, index) => {
        const moved = index < answer.words.length ? 0 : stop + 4_900 - next;
        return { ...word, start: word.start + moved, end: word.end + moved };
      });
      const paused = { ...whole, words, answerEndsAt: (words.at(-1)?.end ?? 0) + 1_000 };
      let time = 0;
      const wait = async (ms: number): Promise<void> => {
        time += ms;
      };
      const { nudges } = await replay(paused, scriptedJudge(whole, { wait }), () => time);
      const atThePause = nudges.filter(({ afterWord }) => afterWord === answer.words.length - 1);

      expect(atThePause.map(({ kind }) => kind)).not.toContain('missing_result');
    }
  });
});
