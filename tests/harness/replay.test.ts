import { describe, expect, it } from 'vitest';
import type { LabelledAnswer } from '../../harness/fixtures.ts';
import { planDeliveries, type Replay, replay } from '../../harness/replay.ts';
import {
  type Judge,
  JudgeFailure,
  type JudgeInput,
  type Part,
  type Said,
  type Word,
} from '../../shared/nudge/types.ts';

const NOTHING_SAID: Said = { ownPart: null, specifics: null, result: null };

/**
 * Makes words of 300 ms, 100 ms apart.
 *
 * @param from - When the first begins.
 * @param count - How many.
 * @returns The words.
 */
function speak(from: number, count: number): Word[] {
  return Array.from({ length: count }, (_, index) => ({
    text: `word${from + index}`,
    start: from + index * 400,
    end: from + index * 400 + 300,
  }));
}

/** 120 words that end at 47,900 ms, then a stall of three seconds. */
const BEFORE = speak(0, 120);
const STALL_FROM = 47_900;

/**
 * Makes an answer out of words.
 *
 * @param words - The words.
 * @param answerEndsAt - When it ends.
 * @returns An answer that asks for a result only.
 */
function answerOf(words: readonly Word[], answerEndsAt: number): LabelledAnswer {
  return {
    id: 'made-up',
    question: 'What happened?',
    asks: ['result'],
    origin: 'written',
    answerEndsAt,
    said: { ownPart: null, specifics: null, result: null },
    expected: [],
    words,
  };
}

/**
 * Plays an answer to a judge that takes a given time on a clock of its own.
 *
 * @param answer - The answer.
 * @param took - How long the judge takes, or a function of the number of the call.
 * @param reply - What it does then.
 * @returns What came of it, and what the judge was asked.
 */
async function play(
  answer: LabelledAnswer,
  took: number | ((call: number) => number),
  reply: () => Said = () => NOTHING_SAID,
): Promise<Replay & { asked: JudgeInput[] }> {
  let time = 0;
  const asked: JudgeInput[] = [];
  const judge: Judge = {
    judge: async (input) => {
      asked.push(input);
      time += typeof took === 'number' ? took : took(asked.length);
      return reply();
    },
  };
  return { ...(await replay(answer, judge, () => time)), asked };
}

describe('how words arrive', () => {
  it.each([
    [1, [1]],
    [2, [2]],
    [5, [5]],
    [6, [3, 3]],
    [7, [3, 4]],
    [12, [3, 4, 5]],
    [13, [3, 4, 3, 3]],
  ])('sends %i words in groups of %j', (count, sizes) => {
    const known = planDeliveries(speak(0, count)).map((delivery) => delivery.count);

    expect(known.map((total, index) => total - (known[index - 1] ?? 0))).toEqual(sizes);
  });

  it('sends each group 300 ms after its last word, and never across a silence', () => {
    const words = [...speak(0, 7), ...speak(4_000, 3)];

    expect(planDeliveries(words)).toEqual([
      { at: 1_400, count: 3 },
      { at: 3_000, count: 7 },
      { at: 5_400, count: 10 },
    ]);
  });

  it('leaves no group under three or over five in a long run', () => {
    for (let length = 3; length < 80; length++) {
      const known = [0, ...planDeliveries(speak(0, length)).map(({ count }) => count)];
      const sizes = known.slice(1).map((total, index) => total - (known[index] as number));

      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(3);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(5);
      expect(known.at(-1)).toBe(length);
    }
  });
});

describe('the clock', () => {
  const stalled = answerOf(BEFORE, STALL_FROM + 3_000);

  it('adds the time the judge took before its reply counts', async () => {
    const quick = await play(stalled, 100);
    const slow = await play(stalled, 1_000);

    expect(quick.asked).toHaveLength(1);
    expect(quick.asked[0]?.heard.split(' ')).toHaveLength(120);
    expect(quick.nudges.map(({ shownAt }) => shownAt - STALL_FROM)).toEqual([1_200]);
    expect(slow.nudges.map(({ shownAt }) => shownAt - STALL_FROM)).toEqual([1_900]);
    expect(slow.callTimes).toEqual([1_000]);
  });

  it('counts part of a step in full', async () => {
    const { nudges } = await play(stalled, 1_003.5);

    expect(nudges[0]?.shownAt).toBe(STALL_FROM + 1_903.5);
  });

  it('does not take the wait for the transcript for a silence', async () => {
    const { asked } = await play(answerOf(BEFORE, STALL_FROM + 100), 100);

    expect(asked).toEqual([]);
  });

  it('lets the engine hear what is said while the judge thinks', async () => {
    const words = [...BEFORE, ...speak(STALL_FROM + 1_250, 1)];
    const few = await play(answerOf(words, STALL_FROM + 5_000), 1_050);
    const quickWords = Array.from({ length: 4 }, (_, index) => ({
      text: `quick${index}`,
      start: STALL_FROM + 1_210 + index * 90,
      end: STALL_FROM + 1_290 + index * 90,
    }));
    // The answer ends before the pause after these words can earn anything of its own.
    const many = await play(answerOf([...BEFORE, ...quickWords], STALL_FROM + 2_100), 1_080);

    expect(few.nudges).toHaveLength(1);
    expect(many.nudges).toEqual([]);
    expect(many.counts).toMatchObject({ overSpeech: 1, late: 0 });
  });
});

describe('what is lost', () => {
  const stalled = answerOf(BEFORE, STALL_FROM + 3_000);

  it('drops and counts a nudge whose reply took too long', async () => {
    const result = await play(stalled, 2_510);

    expect(result.nudges).toEqual([]);
    expect(result.counts).toMatchObject({ calls: 1, late: 1, timeout: 0 });
  });

  it('gives a call up after three seconds and waits for it past the end of the answer', async () => {
    const result = await play(answerOf(BEFORE, STALL_FROM + 1_000), 9_000);

    expect(result.counts).toMatchObject({ calls: 1, timeout: 1, late: 0 });
    expect(result.reasons).toEqual(['No reply in time.']);
  });

  it('keeps the reason of a reply that came just as the time was up', async () => {
    const result = await play(stalled, 3_000);

    expect(result.counts).toMatchObject({ calls: 1, timeout: 1, late: 0 });
    expect(result.reasons).toEqual(['No reply in time.']);
  });

  it('goes on after a call that was given up, and takes the next reply', async () => {
    const answer = answerOf([...BEFORE, ...speak(STALL_FROM + 3_500, 10)], STALL_FROM + 12_000);
    const result = await play(answer, (call) => (call === 1 ? 60_000 : 100));

    expect(result.counts).toMatchObject({ calls: 2, timeout: 1 });
    expect(result.nudges.map(({ afterWord }) => afterWord)).toEqual([129]);
  });

  it('gives one reason for a call that was given up and then failed', async () => {
    const result = await play(answerOf(BEFORE, STALL_FROM + 12_000), 9_000, () => {
      throw new JudgeFailure('error', 'It broke.');
    });

    expect(result.counts).toMatchObject({ calls: 1, timeout: 1, error: 0 });
    expect(result.reasons).toEqual(['No reply in time.']);
  });

  it('stays silent on a failed call and keeps the reason', async () => {
    const result = await play(stalled, 100, () => {
      throw new JudgeFailure('malformed', 'Not JSON.');
    });

    expect(result.nudges).toEqual([]);
    expect(result.counts).toMatchObject({ calls: 1, malformed: 1 });
    expect(result.reasons).toEqual(['Not JSON.']);
  });

  it('stays silent on a quote nobody said', async () => {
    const result = await play(stalled, 100, () => ({ ...NOTHING_SAID, result: 'made up' }));

    expect(result.nudges).toEqual([]);
    expect(result.counts.quotesNotFound).toBe(1);
  });
});

describe('somebody who takes a breath of 1100 ms every 5 seconds', () => {
  const ALL_SAID: Said = { ownPart: 'word0', specifics: 'word1', result: 'word2' };

  /**
   * Plays that many breaths, then a pause of three seconds.
   *
   * @param asks - The parts the question asks for.
   * @param said - What the judge finds each time.
   * @param breaths - How many breaths come first.
   * @returns How many calls were made, and which nudges were shown.
   */
  async function breathe(asks: readonly Part[], said: Said, breaths: number) {
    const words = Array.from({ length: breaths + 1 }, (_, index) =>
      speak(index * 5_000, 10),
    ).flat();
    const answer = { ...answerOf(words, (words.at(-1)?.end ?? 0) + 3_000), asks };
    const result = await play(answer, 600, () => said);
    return { calls: result.counts.calls, kinds: result.nudges.map(({ kind }) => kind) };
  }

  it.each<{ asks: Part[]; said: Said; breaths: number }>([
    { asks: ['ownPart', 'specifics', 'result'], said: NOTHING_SAID, breaths: 18 },
    { asks: ['specifics'], said: NOTHING_SAID, breaths: 19 },
    { asks: ['result'], said: NOTHING_SAID, breaths: 21 },
    { asks: [], said: NOTHING_SAID, breaths: 31 },
    { asks: ['ownPart', 'specifics', 'result'], said: ALL_SAID, breaths: 30 },
    { asks: ['specifics'], said: ALL_SAID, breaths: 30 },
    { asks: ['result'], said: ALL_SAID, breaths: 30 },
  ])(
    'gets $breaths breaths before the calls run out, when asked for $asks and saying $said',
    async (row) => {
      const { asks, said, breaths } = row;

      expect(await breathe(asks, said, breaths)).toEqual({ calls: 15, kinds: ['wrap_up'] });
      expect(await breathe(asks, said, breaths + 1)).toEqual({ calls: 15, kinds: [] });
    },
  );
});

describe('trial replays', () => {
  it('keeps recorded words out of the trial even for a direct caller', async () => {
    const judge = { judge: async () => NOTHING_SAID };
    await expect(
      replay({ ...answerOf(BEFORE, 55_000), origin: 'recorded' }, judge, () => 0, true),
    ).rejects.toThrow(/written/);
  });

  it('keeps the ask, reply and display apart when the judge finishes before the stall', async () => {
    let time = 0;
    const draft = 'What happened to bookings?';
    const answer = answerOf(
      BEFORE.map((w) => ({ ...w, text: 'bookings' })),
      55_000,
    );
    const played = await replay(
      answer,
      {
        judge: async () => {
          time += 100;
          return { ...NOTHING_SAID, draft };
        },
      },
      () => time,
      true,
    );
    expect(played.lines).toMatchObject([
      { draft, fallback: null, askMs: 900, replyMs: 1000, displayMs: 1200 },
    ]);
    expect(played.nudges[0]?.sentence).toBe(draft);
  });
});
