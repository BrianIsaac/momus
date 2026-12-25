import { readFileSync } from 'node:fs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabelledAnswer } from '../../../harness/fixtures';
import { replay } from '../../../harness/replay';
import { NudgeEngine } from '../../../shared/nudge/engine';
import { RULES } from '../../../shared/nudge/rules';
import { scriptedJudge } from '../../../shared/nudge/scriptedJudge';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer';
import { findNudgeStart, type PlayedAnswer, usePlayedAnswer } from '../../../src/sample/playWords';
import fixture from '../../fixtures/nudges/06-stalls-before-the-result.json';

const LAST_WORD_BEFORE = 122;

beforeEach(() => void vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Lets time pass, a little at a time, and notes every nudge that comes on the screen.
 *
 * @param read - Reads what is played.
 * @param ms - How long.
 * @returns Each nudge, with the time in the answer when it was first there.
 */
async function pass(read: () => PlayedAnswer, ms: number) {
  const seen: { kind: string; afterWord: number; sentence: string; after: number }[] = [];
  let before = read().nudge;
  for (let passed = 0; passed < ms; passed += 25) {
    await act(() => vi.advanceTimersByTimeAsync(25));
    const { nudge } = read();
    if (nudge && nudge !== before) {
      const { kind, afterWord, sentence } = nudge;
      seen.push({ kind, afterWord, sentence, after: passed + 25 });
    }
    before = nudge;
  }
  return seen;
}

/** Hides the page behind another tab, or shows it again. */
function setHidden(hidden: boolean): void {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

describe('usePlayedAnswer', () => {
  it('shows the nudge that the engine gives for fixture 06 in the harness, and no other', async () => {
    const answer = fixture as LabelledAnswer;
    let time = 0;
    const wait = async (ms: number): Promise<void> => {
      time += ms;
    };
    const { nudges } = await replay(answer, scriptedJudge(answer, { wait }), () => time);
    const { result } = renderHook(() => usePlayedAnswer());

    const seen = await pass(() => result.current, SAMPLE_ANSWER.answerEndsAt + 1_000);

    expect(seen.map(({ after, ...nudge }) => nudge)).toEqual(
      nudges.map(({ kind, afterWord, sentence }) => ({ kind, afterWord, sentence })),
    );
    expect(seen.map(({ kind, afterWord }) => ({ kind, earnedAfterWord: afterWord }))).toEqual(
      answer.expected,
    );
    expect(seen[0]?.sentence).toBe('You have not said the result yet.');
    const lastWordEnds = SAMPLE_ANSWER.words[LAST_WORD_BEFORE]?.end ?? Number.NaN;
    expect((seen[0]?.after ?? Number.NaN) - lastWordEnds).toBeGreaterThanOrEqual(RULES.stallMs);
    expect((seen[0]?.after ?? Number.NaN) - lastWordEnds).toBeLessThan(RULES.latestMs);
  });

  it('shows no nudge when the engine gives none', async () => {
    vi.spyOn(NudgeEngine.prototype, 'tick').mockReturnValue([]);
    const { result } = renderHook(() => usePlayedAnswer());

    expect(await pass(() => result.current, SAMPLE_ANSWER.answerEndsAt + 1_000)).toEqual([]);
    expect(result.current.isOver).toBe(true);
  });

  it('gives each word 300 ms after it was said, and all of them by the end', async () => {
    const { result } = renderHook(() => usePlayedAnswer());
    const first = SAMPLE_ANSWER.words[0]?.end ?? Number.NaN;

    expect(result.current).toMatchObject({ words: [], seconds: 0, isOver: false });
    await act(() => vi.advanceTimersByTimeAsync(first + 299));
    expect(result.current.words).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(51));
    expect(result.current.words).toEqual(SAMPLE_ANSWER.words.slice(0, 1));
    await act(() => vi.advanceTimersByTimeAsync(SAMPLE_ANSWER.answerEndsAt));
    expect(result.current).toMatchObject({
      words: SAMPLE_ANSWER.words,
      seconds: Math.floor(SAMPLE_ANSWER.answerEndsAt / 1_000),
      isOver: true,
    });
  });

  it('gives the same nudge when it starts shortly before the pause that earns it', async () => {
    const from = findNudgeStart(SAMPLE_ANSWER);
    const { result } = renderHook(() => usePlayedAnswer(from));

    expect(result.current.words.length).toBeGreaterThan(100);
    const seen = await pass(() => result.current, 8_000);

    expect(seen).toMatchObject([{ kind: 'missing_result', afterWord: LAST_WORD_BEFORE }]);
  });

  it('stands still while the page is hidden, so that the nudge is not missed', async () => {
    const from = findNudgeStart(SAMPLE_ANSWER);
    const { result } = renderHook(() => usePlayedAnswer(from));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    setHidden(true);
    const held = result.current;

    expect(await pass(() => result.current, 60_000)).toEqual([]);
    expect(result.current.words).toEqual(held.words);
    setHidden(false);

    const seen = await pass(() => result.current, 8_000);
    expect(seen).toMatchObject([{ kind: 'missing_result', afterWord: LAST_WORD_BEFORE }]);
  });

  it('stops every clock when it leaves the page', async () => {
    const { unmount } = renderHook(() => usePlayedAnswer());
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('findNudgeStart', () => {
  it('is five seconds before the longest silence between two words', () => {
    expect(findNudgeStart(SAMPLE_ANSWER)).toBe(47_122 - 5_000);
  });
});

it('writes no nudge out: the sentences are in the table of the engine alone', () => {
  const files = ['src/sample/playWords.ts', 'src/sample/SampleInterview.tsx'];
  const texts = files.map((path) => readFileSync(path, 'utf8')).join('\n');

  expect(texts).not.toMatch(/not said the result|missing_result|earnedAfterWord|expected/);
});
