import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { forgetCounted, keepCounted, useCounted } from '../../../src/session/cameraRecord';

const COUNTED = { facedCameraPercent: 60, lookedAwayTimes: 1, outOfPicturePercent: 0 };

afterEach(() => act(forgetCounted));

describe('the record of the camera', () => {
  it('tells what was counted as soon as it is kept, by question', () => {
    const { result } = renderHook(() => useCounted(1));
    expect(result.current.get(0)).toBeUndefined();

    act(() => {
      keepCounted(1, 0, COUNTED);
      keepCounted(1, 1, 'tooLittleSeen');
    });

    expect(result.current.get(0)).toEqual(COUNTED);
    expect(result.current.get(1)).toBe('tooLittleSeen');
  });

  it('drops the count of a question that is answered again without one', () => {
    const { result } = renderHook(() => useCounted(1));

    act(() => keepCounted(1, 0, COUNTED));
    act(() => keepCounted(1, 0, null));

    expect(result.current.size).toBe(0);
  });

  it('gives another interview nothing, and keeps the last one no longer than that', () => {
    const { result, rerender } = renderHook((interview: number) => useCounted(interview), {
      initialProps: 1,
    });
    act(() => keepCounted(1, 0, COUNTED));

    rerender(2);
    expect(result.current.size).toBe(0);
    act(() => keepCounted(2, 1, COUNTED));
    rerender(1);

    expect(result.current.size).toBe(0);
  });

  it('forgets everything when it is asked to', () => {
    const { result } = renderHook(() => useCounted(1));
    act(() => keepCounted(1, 0, COUNTED));

    act(forgetCounted);

    expect(result.current.size).toBe(0);
  });
});
