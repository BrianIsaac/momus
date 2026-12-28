import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Direction } from '../../../shared/gaze/classify';
import { Interview } from '../../../src/screens/Interview';
import { forgetCounted, useCounted } from '../../../src/session/cameraRecord';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { forgetTab, useTabRecord } from '../../../src/session/tabRecord';
import type { SessionHandle } from '../../../src/session/useSession';
import { plugIn } from '../../fixtures/transcripts/fakeMicrophone';

const state = { stage: 'live', question: 0, step: 'asking' } as const;
const secret = 'test';
const about = { secret, question: 0 };
const session: SessionHandle = {
  status: {
    name: 'open',
    secret,
    view: { state, questionCount: 1, company: null, round: null, sample: false, expiresAt: 100000 },
  },
  busy: false,
  failure: null,
  start: vi.fn(),
  move: vi.fn(),
  forget: vi.fn(),
  async attempt(work) {
    await work();
  },
};
const words = Array.from({ length: 120 }, (_, i) => ({
  text: 'we',
  start: i * 500,
  end: (i + 1) * 500,
}));
const transcript = words.map((word) => word.text).join(' ');
const requests: unknown[] = [];
let seen: Direction | null;
let started: number;

/** Record calls as they cross the backend boundary, on the same clock as the camera. */
function request(ref: Parameters<typeof getFunctionName>[0]): (args: unknown) => Promise<unknown> {
  const name = getFunctionName(ref);
  return async (args: unknown) => {
    requests.push([performance.now(), name, args]);
    if (name === 'nudges:judge') return { ownPart: null, specifics: null, result: null };
    return null;
  };
}

vi.mock('convex/react', () => ({
  useMutation: request,
  useAction: request,
  useQuery(ref: Parameters<typeof getFunctionName>[0], args: unknown) {
    const key = JSON.stringify(args);
    const name = getFunctionName(ref);
    useEffect(() => {
      if (key !== '"skip"') requests.push([performance.now(), name, JSON.parse(key)]);
    }, [key, name]);
    return name !== 'questions:list' || args === 'skip'
      ? undefined
      : [{ order: 0, text: 'What happened?', asks: ['result'] }];
  },
}));
vi.mock('../../../src/voice/useQuestionVoice', () => ({
  useQuestionVoice: () => ({ state: { name: 'silent' } }),
}));
vi.mock('../../../src/camera/faceLandmarker', () => ({
  loadFaceReader: async () => ({ read: () => seen, close: () => {} }),
}));
vi.mock('../../../src/transcription/useTranscript', () => ({
  useTranscript() {
    const [phase, setPhase] = useState('idle');
    const [heard, setHeard] = useState(false);
    return {
      phase,
      words: heard ? words : [],
      typed: '',
      problem: null,
      start() {
        started = performance.now();
        setPhase('listening');
        setTimeout(() => setHeard(true), 60000);
      },
      finish() {
        setPhase('over');
      },
      readRedacted: () => transcript,
      readTiming() {
        const now = performance.now() - started;
        return { now, lastVoiceAt: Math.min(now, 60000), delayMs: 0, unheardMs: 0 };
      },
    };
  },
}));

afterEach(() => {
  cleanup();
  forgetCounted();
  forgetTab();
  withdrawConsent();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  requests.length = 0;
});

/** Press a control and let the page finish any resulting requests. */
async function press(name: string): Promise<void> {
  await act(async () => fireEvent.click(screen.getByRole('button', { name })));
}

it.each([
  ['facing', { across: 0, up: 0 }, 100, 0, 0],
  ['away', { across: 45, up: 0 }, 0, 1, 0],
  ['absent', null, 0, 0, 100],
] as const)(
  'keeps the same requests, times and saved answer when %s',
  async (_, direction, facedCameraPercent, lookedAwayTimes, outOfPicturePercent) => {
    vi.useFakeTimers();
    plugIn();
    agreeTo({ microphone: true, camera: true });
    seen = { across: 0, up: 0 };
    render(<Interview state={state} questionCount={1} session={session} />);
    const video = screen.getByLabelText('Your own picture');
    Object.defineProperties(video, {
      readyState: { value: 4 },
      currentTime: { get: () => performance.now() / 1000 },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    await press('Start the three seconds');
    await act(() => vi.advanceTimersByTimeAsync(4100));
    await press('Go on to the question');
    seen = direction;
    await press('Start my answer');
    await act(() => vi.advanceTimersByTimeAsync(60000));
    await act(() => vi.advanceTimersByTimeAsync(1500));
    await press('Done');

    // Prove the three feeds actually reached different local counts.
    const counted = renderHook(() => useCounted(useTabRecord().interview));
    expect(counted.result.current.get(0)).toEqual({
      facedCameraPercent,
      lookedAwayTimes,
      outOfPicturePercent,
    });
    // Same clock and payloads recorded with the original interview and camera.
    expect(requests).toStrictEqual([
      [0, 'questions:list', { secret }],
      [0, 'questions:list', { secret }],
      [4100, 'sessions:move', { secret, to: { ...state, step: 'answering' } }],
      [4125, 'nudges:open', about],
      [65000, 'nudges:judge', { ...about, heard: transcript }],
      [
        65600,
        'answers:save',
        { ...about, transcript, nudges: [{ kind: 'missing_result', shownAtMs: 61250 }] },
      ],
      [65600, 'nudges:close', about],
      [65600, 'sessions:move', { secret, to: { ...state, step: 'reviewing' } }],
    ]);
  },
);
