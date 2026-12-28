import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Direction } from '../../../shared/gaze/classify';
import type { FaceReader } from '../../../src/camera/faceLandmarker';
import { type CameraUse, LEFT_AFTER_MS, useCamera } from '../../../src/camera/useCamera';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';

const AHEAD: Direction = { across: 0, up: 0 };
const ASIDE: Direction = { across: 60, up: 0 };

let seen: Direction | null;
let streams: MediaStream[];
let readers: { read: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[];
let isHidden: boolean;
const getUserMedia = vi.fn<(asked: MediaStreamConstraints) => Promise<MediaStream>>();
const load = vi.fn<() => Promise<FaceReader>>();

/** A camera that is on until its track is stopped. */
function makeStream(): MediaStream {
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() });
  track.stop.mockImplementation(() => {
    track.readyState = 'ended';
  });
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  streams.push(stream);
  return stream;
}

/** Tells how many cameras have their light on. */
function countLit(): number {
  return streams.filter((stream) => stream.getTracks()[0]?.readyState === 'live').length;
}

/** A video that shows a new picture each time it is asked, unless it stands still. */
function makeVideo() {
  let isStill = false;
  const video = document.createElement('video');
  Object.defineProperties(video, {
    srcObject: { value: null, writable: true },
    readyState: { get: () => (video.srcObject ? 4 : 0) },
    currentTime: { get: () => (isStill ? 1 : performance.now() / 1000) },
  });
  return { video, standStill: () => (isStill = true) };
}

/**
 * Lets time pass, with every timer and promise in it.
 *
 * @param ms - How long.
 */
async function pass(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

/**
 * Hides the tab or brings it back.
 *
 * @param hidden - Whether it is out of sight now.
 */
function hide(hidden: boolean): void {
  isHidden = hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

/**
 * Uses the camera as a screen does, with a preview.
 *
 * @param first - What it is wanted for at first.
 */
function start(first: Partial<CameraUse> = {}) {
  const onCounted = vi.fn<CameraUse['onCounted']>();
  const { video, standStill } = makeVideo();
  const base: CameraUse = { isWanted: true, answering: null, onCounted, load };
  const hook = renderHook((use: CameraUse) => useCamera(use), {
    initialProps: { ...base, ...first },
  });
  act(() => hook.result.current.showIn(video));
  return {
    onCounted,
    video,
    standStill,
    camera: () => hook.result.current,
    use: (next: Partial<CameraUse>) => hook.rerender({ ...base, ...next }),
    unmount: hook.unmount,
  };
}

/** Uses the camera and takes the three-second look straight ahead. */
async function startWithLook() {
  const started = start();
  await pass(200);
  act(() => started.camera().startLook());
  await pass(4300);
  expect(started.camera().look).toBe('done');
  return started;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'],
  });
  seen = AHEAD;
  streams = [];
  readers = [];
  isHidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  getUserMedia.mockImplementation(async () => makeStream());
  load.mockImplementation(async () => {
    const reader = { read: vi.fn(() => seen), close: vi.fn() };
    readers.push(reader);
    return reader;
  });
  agreeTo({ microphone: true, camera: true });
});

afterEach(() => {
  cleanup();
  withdrawConsent();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('opening the camera', () => {
  it('waits until the consent record says yes, and loads nothing before', async () => {
    withdrawConsent();
    const { use, camera } = start();
    await pass(1000);
    use({ answering: 1 });
    await pass(1000);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(camera().state).toBe('off');

    agreeTo({ microphone: true, camera: false });
    use({ answering: 2 });
    await pass(1000);
    expect(getUserMedia).not.toHaveBeenCalled();

    agreeTo({ microphone: true, camera: true });
    use({ answering: 3 });
    await pass(1000);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(camera().state).toBe('on');
  });

  it('waits until it is wanted, and asks for a picture without sound', async () => {
    const { use } = start({ isWanted: false });
    await pass(1000);
    expect(getUserMedia).not.toHaveBeenCalled();

    use({});
    await pass(0);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(getUserMedia.mock.calls[0]?.[0].audio).toBe(false);
  });

  it('loads the engine only after the browser has given the camera', async () => {
    let give = (_stream: MediaStream): void => {};
    getUserMedia.mockReturnValue(new Promise((resolve) => (give = resolve)));
    const { camera, video } = start();
    await pass(500);
    expect(camera().state).toBe('opening');
    expect(load).not.toHaveBeenCalled();

    give(makeStream());
    await pass(0);
    expect(load).toHaveBeenCalledOnce();
    expect(video.srcObject).toBe(streams[0]);
  });

  it('turns off a camera that arrives after consent was withdrawn, or once it is not wanted', async () => {
    for (const change of ['withdrawn', 'unwanted'] as const) {
      agreeTo({ microphone: true, camera: true });
      let give = (_stream: MediaStream): void => {};
      getUserMedia.mockReturnValue(new Promise((resolve) => (give = resolve)));
      const { use, unmount } = start();
      if (change === 'withdrawn') {
        withdrawConsent();
      } else {
        use({ isWanted: false });
      }
      give(makeStream());
      await pass(0);
      expect(countLit()).toBe(0);
      expect(load).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('closes an engine that arrives after the camera is off', async () => {
    let give = (_reader: FaceReader): void => {};
    load.mockReturnValue(new Promise((resolve) => (give = resolve)));
    const { use } = start();
    await pass(0);
    use({ isWanted: false });
    const late = { read: vi.fn(), close: vi.fn() };
    give(late);
    await pass(0);

    expect(late.close).toHaveBeenCalledOnce();
    expect(countLit()).toBe(0);
  });

  it('leaves one camera on in strict mode, and none after', async () => {
    const { result, unmount } = renderHook(
      () => useCamera({ isWanted: true, answering: 1, onCounted: vi.fn(), load }),
      { wrapper: StrictMode },
    );
    await pass(500);
    expect(result.current.state).toBe('on');
    expect(countLit()).toBe(1);

    unmount();
    expect(countLit()).toBe(0);
  });

  it.each([
    ['NotAllowedError', 'refused'],
    ['NotFoundError', 'missing'],
    ['NotReadableError', 'busy'],
    ['TypeError', 'failed'],
  ])('tells the problem after %s, and tries again when asked', async (name, state) => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name }));
    const { camera } = start();
    await pass(0);
    expect(camera().state).toBe(state);

    act(() => camera().tryAgain());
    await pass(0);
    expect(camera().state).toBe('on');
  });

  it('is not asked for again after a refusal, by an answer or by the next question', async () => {
    const refusal = Object.assign(new Error('no'), { name: 'NotAllowedError' });
    getUserMedia.mockRejectedValueOnce(refusal);
    const first = start();
    await pass(0);
    first.use({ answering: 1 });
    await pass(0);
    expect(first.camera()).toMatchObject({ state: 'refused', isAnswering: true });
    first.use({ isWanted: false });
    first.unmount();

    const next = start();
    await pass(0);
    next.use({ answering: 2 });
    await pass(0);
    expect(next.camera().state).toBe('refused');
    expect(getUserMedia).toHaveBeenCalledOnce();

    act(() => next.camera().tryAgain());
    await pass(0);
    expect(next.camera().state).toBe('on');
    next.use({ isWanted: false });
    next.use({ answering: 3 });
    await pass(0);
    expect(next.camera().state).toBe('on');
  });

  it('is asked for again after a refusal once the person has agreed again', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const { unmount } = start();
    await pass(0);
    unmount();
    agreeTo({ microphone: true, camera: true });

    const { camera } = start();
    await pass(0);

    expect(camera().state).toBe('on');
  });

  it('turns the camera off when the engine does not load or fails', async () => {
    load.mockRejectedValueOnce(new Error('no engine'));
    const { camera } = start();
    await pass(0);
    expect(camera().state).toBe('failed');
    expect(countLit()).toBe(0);

    act(() => camera().tryAgain());
    await pass(0);
    readers.at(-1)?.read.mockImplementation(() => {
      throw new Error('broken');
    });
    await pass(200);
    expect(camera().state).toBe('failed');
    expect(countLit()).toBe(0);
  });
});

describe("the camera's light goes off", () => {
  it('when the answer ends, and comes on for the next', async () => {
    const { use } = await startWithLook();
    use({ answering: 1 });
    await pass(1000);
    expect(countLit()).toBe(1);

    use({ answering: null });
    expect(countLit()).toBe(0);
    await pass(5000);
    expect(countLit()).toBe(0);
    expect(readers.every(({ close }) => close.mock.calls.length === 1)).toBe(true);

    use({ answering: 2 });
    await pass(200);
    expect(countLit()).toBe(1);
  });

  it('when one answer turns into the next, and the first is counted alone', async () => {
    const { use, onCounted } = await startWithLook();
    use({ answering: 1 });
    await pass(1000);
    const [first] = streams;
    use({ answering: 2 });
    expect(first?.getTracks()[0]?.readyState).toBe('ended');
    await pass(1000);

    expect(onCounted.mock.calls.map(([question]) => question)).toEqual([1]);
    expect(countLit()).toBe(1);
  });

  it('when the tab is closed or left', async () => {
    const { camera } = start();
    await pass(500);
    window.dispatchEvent(new Event('pagehide'));
    await pass(0);
    expect(countLit()).toBe(0);

    act(() => camera().tryAgain());
    await pass(500);
    hide(true);
    await pass(LEFT_AFTER_MS - 100);
    expect(countLit()).toBe(1);
    await pass(100);
    expect(countLit()).toBe(0);
    expect(camera().state).toBe('left');
  });

  it('and stays off when the next answer starts in a tab that is out of sight', async () => {
    const { use, camera } = start();
    await pass(500);
    hide(true);
    await pass(LEFT_AFTER_MS);
    use({ answering: 1 });
    await pass(500);
    expect(countLit()).toBe(0);
    expect(camera().state).toBe('left');

    hide(false);
    act(() => camera().tryAgain());
    await pass(500);
    expect(countLit()).toBe(1);
  });

  it('not when the tab is out of sight for a moment, though nothing is read meanwhile', async () => {
    start();
    await pass(500);
    hide(true);
    readers[0]?.read.mockClear();
    await pass(LEFT_AFTER_MS / 2);
    expect(readers[0]?.read).not.toHaveBeenCalled();
    hide(false);
    await pass(LEFT_AFTER_MS);

    expect(readers[0]?.read).toHaveBeenCalled();
    expect(countLit()).toBe(1);
  });

  it('when consent is withdrawn, and the answer and the look are forgotten', async () => {
    const { use, camera, onCounted } = await startWithLook();
    use({ answering: 1 });
    await pass(1000);
    withdrawConsent();
    await pass(100);
    expect(countLit()).toBe(0);
    expect(camera()).toMatchObject({ state: 'off', look: 'todo' });
    use({ answering: null });
    expect(onCounted).not.toHaveBeenCalled();

    agreeTo({ microphone: true, camera: true });
    use({ answering: 2 });
    await pass(1000);
    use({ answering: null });
    expect(onCounted).toHaveBeenCalledExactlyOnceWith(2, 'noLookAtCamera');
  });

  it('when it is no longer wanted, and when the page takes it down', async () => {
    const { use, unmount } = start();
    await pass(500);
    use({ isWanted: false });
    expect(countLit()).toBe(0);

    use({});
    await pass(500);
    expect(countLit()).toBe(1);
    unmount();
    expect(countLit()).toBe(0);
  });

  it('when the browser takes the camera away', async () => {
    const { camera } = start();
    await pass(500);
    act(() => void streams[0]?.getTracks()[0]?.dispatchEvent(new Event('ended')));

    expect(camera().state).toBe('stopped');
    expect(readers[0]?.close).toHaveBeenCalledOnce();
  });
});

describe('the three-second look', () => {
  it('starts a second after it is asked for, and takes three', async () => {
    const { camera } = start();
    await pass(200);
    act(() => camera().startLook());
    await pass(3900);
    expect(camera().look).toBe('looking');
    await pass(300);
    expect(camera().look).toBe('done');
  });

  it('does not end without a face', async () => {
    seen = null;
    const { camera } = start();
    await pass(200);
    act(() => camera().startLook());
    await pass(10_000);

    expect(camera()).toMatchObject({ look: 'looking', hasFace: false });
  });

  it('is what an answer is compared with', async () => {
    seen = ASIDE;
    const { use, onCounted } = await startWithLook();
    use({ answering: 1 });
    await pass(10_000);
    seen = AHEAD;
    await pass(10_000);
    use({ answering: null });

    expect(onCounted).toHaveBeenCalledExactlyOnceWith(1, {
      facedCameraPercent: 50,
      lookedAwayTimes: 1,
      outOfPicturePercent: 0,
    });
  });

  it('is not taken during an answer', async () => {
    const { use, camera } = await startWithLook();
    use({ answering: 1 });
    await pass(500);
    act(() => camera().startLook());

    expect(camera().look).toBe('done');
  });
});

describe('a screen that is left', () => {
  it('in the middle of an answer still gives its count, and turns the camera off', async () => {
    const { use, unmount, onCounted } = await startWithLook();
    use({ answering: 1 });
    await pass(5000);
    unmount();
    expect(countLit()).toBe(0);
    await pass(0);

    expect(onCounted).toHaveBeenCalledExactlyOnceWith(1, {
      facedCameraPercent: 100,
      lookedAwayTimes: 0,
      outOfPicturePercent: 0,
    });
  });

  it('gives no count when consent was withdrawn before', async () => {
    const { use, unmount, onCounted } = await startWithLook();
    use({ answering: 1 });
    await pass(5000);
    withdrawConsent();
    unmount();
    await pass(0);

    expect(onCounted).not.toHaveBeenCalled();
  });

  it('leaves the three-second look to the next one, under the same consent only', async () => {
    (await startWithLook()).unmount();
    const next = start();
    await pass(200);
    expect(next.camera().look).toBe('done');
    next.unmount();

    agreeTo({ microphone: true, camera: true });
    const later = start();
    await pass(200);
    expect(later.camera().look).toBe('todo');
  });

  it('is not what strict mode does when it mounts twice', async () => {
    const onCounted = vi.fn();
    renderHook(() => useCamera({ isWanted: true, answering: 1, onCounted, load }), {
      wrapper: StrictMode,
    });
    await pass(1000);

    expect(onCounted).not.toHaveBeenCalled();
  });
});

describe('an answer', () => {
  it('is read ten times a second', async () => {
    const { use } = await startWithLook();
    use({ answering: 1 });
    readers.at(-1)?.read.mockClear();
    await pass(10_000);

    expect(readers.at(-1)?.read).toHaveBeenCalledTimes(100);
  });

  it('without the three-second look has nothing to say', async () => {
    const { use, onCounted } = start();
    await pass(200);
    use({ answering: 1 });
    await pass(5000);
    use({ answering: null });

    expect(onCounted).toHaveBeenCalledExactlyOnceWith(1, 'noLookAtCamera');
  });

  it('whose picture stands still has nothing to say', async () => {
    const { use, onCounted, standStill } = await startWithLook();
    use({ answering: 1 });
    await pass(1000);
    standStill();
    await pass(9000);
    use({ answering: null });

    expect(onCounted).toHaveBeenCalledExactlyOnceWith(1, 'tooLittleSeen');
  });

  it('leaves nothing in the storage of the browser', async () => {
    const { use } = await startWithLook();
    use({ answering: 1 });
    await pass(1000);
    use({ answering: null });

    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
  });
});

describe('a single live camera opportunity', () => {
  it('uses the current run once, clears on recovery and starts the next answer empty', async () => {
    const { use, camera } = await startWithLook();
    const answering = { answering: 1, reminders: true };
    use(answering);
    seen = ASIDE;
    await pass(4000);
    seen = AHEAD;
    await pass(100);
    seen = ASIDE;
    await pass(40000);
    const opportunity = { ...answering, opportunityAt: performance.now(), answerAgeMs: 44100 };
    use(opportunity);
    expect(camera().gazeReminder).toBe('repeatedAway');
    seen = AHEAD;
    await pass(100);
    expect(camera().gazeReminder).toBeNull();
    seen = ASIDE;
    await pass(4000);
    use(opportunity);
    expect(camera().gazeReminder).toBeNull();
    use({});
    use(answering);
    await pass(45000);
    use({ ...opportunity, opportunityAt: performance.now() });
    expect(camera().gazeReminder).toBeFalsy();
  });

  it.each(['hidden', 'disabled', 'stalled', 'withdrawn', 'ended'] as const)(
    'retires the line when %s',
    async (reason) => {
      const { use, camera, standStill } = await startWithLook();
      const answering = { answering: 1, reminders: true };
      use(answering);
      seen = ASIDE;
      await pass(61000);
      const opportunity = { ...answering, opportunityAt: performance.now(), answerAgeMs: 61000 };
      use(opportunity);
      expect(camera().gazeReminder).toBe('lateDrift');
      if (reason === 'hidden') act(() => hide(true));
      if (reason === 'disabled') use({ ...answering, reminders: false });
      if (reason === 'stalled') standStill();
      if (reason === 'withdrawn') withdrawConsent();
      if (reason === 'ended') use({});
      await pass(200);
      expect(camera().gazeReminder).toBeFalsy();
    },
  );

  it('does not queue a missed cue when the tab returns', async () => {
    const { use, camera } = await startWithLook();
    const answering = { answering: 1, reminders: true };
    use(answering);
    seen = ASIDE;
    await pass(61000);
    act(() => hide(true));
    use({ ...answering, opportunityAt: performance.now(), answerAgeMs: 61000 });
    expect(camera().gazeReminder).toBeFalsy();
    act(() => hide(false));
    await pass(4000);
    expect(camera().gazeReminder).toBeFalsy();
  });
});
