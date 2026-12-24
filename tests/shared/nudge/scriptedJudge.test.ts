import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scriptedJudge } from '../../../shared/nudge/scriptedJudge.ts';

const LABELS = {
  words: ['I', 'fixed', 'it', 'and', 'it', 'held.'].map((text, index) => ({
    text,
    start: index * 400,
    end: index * 400 + 300,
  })),
  said: {
    ownPart: { fromWord: 0, toWord: 2 },
    specifics: null,
    result: { fromWord: 4, toWord: 5 },
  },
};
const ASK = { question: 'What happened?', asks: ['ownPart', 'result'] } as const;

describe('the scripted judge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('quotes a part only once all of it has been heard', async () => {
    const judge = scriptedJudge(LABELS, { wait: async () => {} });
    const { signal } = new AbortController();

    expect(await judge.judge({ ...ASK, heard: 'I fixed' }, signal)).toEqual({
      ownPart: null,
      specifics: null,
      result: null,
    });
    expect(await judge.judge({ ...ASK, heard: 'I fixed it' }, signal)).toEqual({
      ownPart: 'I fixed it',
      specifics: null,
      result: null,
    });
    expect(await judge.judge({ ...ASK, heard: 'I fixed it and it held.' }, signal)).toEqual({
      ownPart: 'I fixed it',
      specifics: null,
      result: 'it held.',
    });
  });

  it('takes 600 ms unless told otherwise', async () => {
    const waited: number[] = [];
    const wait = async (ms: number) => {
      waited.push(ms);
    };
    const { signal } = new AbortController();
    await scriptedJudge(LABELS, { wait }).judge({ ...ASK, heard: 'I' }, signal);
    await scriptedJudge(LABELS, { wait, takesMs: 50 }).judge({ ...ASK, heard: 'I' }, signal);

    expect(waited).toEqual([600, 50]);
  });

  it('waits on a real timer when it is given no other', async () => {
    let done = false;
    const reply = scriptedJudge(LABELS)
      .judge({ ...ASK, heard: 'I' }, new AbortController().signal)
      .then(() => {
        done = true;
      });
    await vi.advanceTimersByTimeAsync(599);
    const early = done;
    await vi.advanceTimersByTimeAsync(1);
    await reply;

    expect(early).toBe(false);
    expect(done).toBe(true);
  });
});
