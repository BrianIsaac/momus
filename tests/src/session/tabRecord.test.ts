import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forgetTab,
  type KeptAnswer,
  keepAnswer,
  keepFeedback,
  noteInTab,
  noteSpoken,
  readSpoken,
  useTabRecord,
} from '../../../src/session/tabRecord';

const FEEDBACK = {
  comments: [{ about: 'worked' as const, text: 'It is concrete.', quote: 'I led it' }],
  betterAnswer: [{ text: 'I led it.', source: 'answer' as const }],
};

/**
 * Makes an answer.
 *
 * @param question - The place of its question.
 */
function answerTo(question: number): KeptAnswer {
  return {
    question,
    text: `Question ${question}?`,
    transcript: 'I led it.',
    delivery: null,
    feedback: null,
    isTimeUp: false,
    isSaved: true,
  };
}

/** Reads the record as a screen that holds no secret does. */
function read() {
  return renderHook(() => useTabRecord()).result.current;
}

afterEach(() => act(forgetTab));

describe('the record of the tab', () => {
  it('keeps the answers of one interview in the order of the questions, each once', () => {
    const { result } = renderHook(() => useTabRecord('one'));

    act(() => {
      keepAnswer('one', answerTo(1));
      keepAnswer('one', answerTo(0));
      keepAnswer('one', { ...answerTo(1), transcript: 'I built it.' });
    });

    expect(result.current.answers.map(({ transcript }) => transcript)).toEqual([
      'I led it.',
      'I built it.',
    ]);
  });

  it('puts a review with its answer, and passes over one without an answer', () => {
    const { result } = renderHook(() => useTabRecord('one'));

    act(() => {
      keepAnswer('one', answerTo(0));
      keepFeedback('one', 0, FEEDBACK);
      keepFeedback('one', 1, FEEDBACK);
    });

    expect(result.current.answers).toEqual([{ ...answerTo(0), feedback: FEEDBACK }]);
  });

  it('starts empty for another interview, which has another number', () => {
    const first = renderHook(() => useTabRecord('one'));
    act(() => {
      keepAnswer('one', answerTo(0));
      noteInTab('one', { ownName: 'Kwabena Tan', wantsNudges: false });
    });
    const { interview } = first.result.current;
    first.unmount();

    const { result } = renderHook(() => useTabRecord('two'));

    expect(result.current).toMatchObject({ answers: [], ownName: '', wantsNudges: true });
    expect(result.current.interview).not.toBe(interview);
  });

  it('takes nothing that comes late from an interview that is gone', () => {
    renderHook(() => useTabRecord('one')).unmount();
    const { result } = renderHook(() => useTabRecord('two'));

    act(() => {
      keepAnswer('one', answerTo(0));
      noteInTab('one', { ownName: 'Kwabena Tan' });
    });

    expect(result.current).toMatchObject({ secret: 'two', answers: [], ownName: '' });
  });

  it('holds nothing once it is forgotten, and gives no number twice', () => {
    const { result } = renderHook(() => useTabRecord('one'));
    const { interview } = result.current;
    act(() => keepAnswer('one', answerTo(0)));

    act(forgetTab);
    expect(read()).toMatchObject({ secret: '', answers: [] });
    act(() => keepAnswer('', answerTo(0)));
    expect(read().answers).toEqual([]);

    expect(renderHook(() => useTabRecord('one')).result.current.interview).toBeGreaterThan(
      interview,
    );
  });
});

describe('the note that words were heard', () => {
  beforeEach(() => sessionStorage.clear());

  it('outlasts what is in memory, holds no word and goes when it is taken back', () => {
    expect(readSpoken()).toBe(false);
    noteSpoken(true);
    act(forgetTab);
    expect(readSpoken()).toBe(true);
    expect({ ...sessionStorage }).toEqual({ 'momus.spoken': 'yes' });

    noteSpoken(false);

    expect(readSpoken()).toBe(false);
    expect(sessionStorage).toHaveLength(0);
  });

  it('is left out where the browser gives no storage', () => {
    vi.stubGlobal('sessionStorage', undefined);
    noteSpoken(true);

    expect(readSpoken()).toBe(false);
    vi.unstubAllGlobals();
  });
});
