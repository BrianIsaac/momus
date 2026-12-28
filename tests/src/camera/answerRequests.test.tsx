import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { useEffect, useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Direction } from '../../../shared/gaze/classify';
import { Interview } from '../../../src/screens/Interview';
import { forgetCounted, useCounted } from '../../../src/session/cameraRecord';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { forgetTab, useTabRecord } from '../../../src/session/tabRecord';
import type { SessionHandle } from '../../../src/session/useSession';
import { plugIn } from '../../fixtures/transcripts/fakeMicrophone';

const deployment = vi.hoisted(() => ({ enabled: false }));
vi.mock(import('../../../shared/nudge/prompt'), async (load) => {
  const original = await load();
  return {
    ...original,
    get CAMERA_REMINDERS() {
      return deployment.enabled || original.CAMERA_REMINDERS;
    },
  };
});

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
// A later transcript correction takes out the only evidence of a result.
const corrected = words.map((word) => ({ ...word, text: 'then' }));
const continued = [...corrected, { text: 'again', start: 74000, end: 75000 }];
const finished = [...continued, { text: 'finally', start: 99000, end: 100000 }];
const continuedText = continued.map((word) => word.text).join(' ');
const finishedText = finished.map((word) => word.text).join(' ');
let fullAnswer = false;
const requests: unknown[] = [];
let seen: Direction | null;
let started: number;

/** Record calls as they cross the backend boundary, on the same clock as the camera. */
function request(ref: Parameters<typeof getFunctionName>[0]): (args: unknown) => Promise<unknown> {
  const name = getFunctionName(ref);
  return async (args: unknown) => {
    requests.push([performance.now(), name, args]);
    if (name === 'nudges:judge')
      return {
        ownPart: null,
        specifics: null,
        result: fullAnswer && performance.now() - started < 70000 ? 'we' : null,
      };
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
    const [heard, setHeard] = useState<typeof words>([]);
    const latest = useRef(heard);
    useEffect(() => {
      latest.current = heard;
    }, [heard]);
    return {
      phase,
      words: heard,
      typed: '',
      problem: null,
      start() {
        started = performance.now();
        setPhase('listening');
        setTimeout(() => setHeard(words), 60000);
        if (fullAnswer) {
          setTimeout(() => setHeard(continued), 75000);
          setTimeout(() => setHeard(finished), 100000);
        }
      },
      finish() {
        setPhase('over');
      },
      readRedacted: () => latest.current.map((word) => word.text).join(' '),
      readTiming() {
        const now = performance.now() - started;
        return {
          now,
          lastVoiceAt: Math.min(
            now,
            !fullAnswer || now < 70000 ? 60000 : now < 90000 ? 75000 : 100000,
          ),
          delayMs: 0,
          unheardMs: 0,
        };
      },
    };
  },
}));

afterEach(async () => {
  cleanup();
  // Let an unfinished judge close before the next case starts its clock.
  await Promise.resolve();
  fullAnswer = false;
  deployment.enabled = false;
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
    await start(direction, false);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(screen.getByText('You have not said the result yet.')).toBeDefined();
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

/** Run the actual interview up to the first pause with a controlled reader and clock. */
async function start(
  direction: Direction | null,
  wanted: boolean,
  reference = true,
): Promise<void> {
  vi.useFakeTimers();
  plugIn();
  agreeTo({ microphone: true, camera: true, cameraReminders: wanted });
  seen = { across: 0, up: 0 };
  render(<Interview state={state} questionCount={1} session={session} />);
  const video = screen.getByLabelText('Your own picture');
  Object.defineProperties(video, {
    readyState: { value: 4 },
    currentTime: { get: () => performance.now() / 1000 },
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  if (reference) await press('Start the three seconds');
  await act(() => vi.advanceTimersByTimeAsync(4100));
  await press('Go on to the question');
  seen = direction;
  await press('Start my answer');
  await act(() => vi.advanceTimersByTimeAsync(60000));
}

const drift = 'Try your next sentence towards the camera.';
const absent = 'Check that your face is in the frame.';
const aside = { across: 45, up: 0 };
const normal = 'The camera is on. Your picture stays on this device.';

it.each([
  ['facing', { across: 0, up: 0 }, normal, true, true],
  ['away', aside, drift, true, true],
  ['absent', null, absent, true, true],
  ['off', aside, normal, false, true],
  ['unticked', aside, normal, true, false],
] as const)(
  'keeps the timed requests and saved text for the chosen setting (%s)',
  async (_, direction, line, enabled, wanted) => {
    deployment.enabled = enabled;
    fullAnswer = true;
    await start(direction, wanted);
    const region = within(screen.getByRole('region', { name: 'Camera' }));
    const status = region.getByRole('status');
    await act(() => vi.advanceTimersByTimeAsync(1250));
    expect(region.getByRole('status')).toBe(status);
    expect(status.textContent).toBe(line);
    expect(screen.getAllByText(line)).toHaveLength(1);
    expect(screen.queryByText(/No face is found/)).toBeNull();

    // After the correction only an answer without a reservation has room here.
    const reserved = enabled && wanted;
    await act(() => vi.advanceTimersByTimeAsync(13750));
    expect(status.textContent).toBe(
      direction
        ? normal
        : 'No face is found in the picture. More light, or moving the camera, may help.',
    );
    await act(() => vi.advanceTimersByTimeAsync(1250));
    expect(screen.queryByText('You have not said the result yet.') !== null).toBe(!reserved);
    await act(() => vi.advanceTimersByTimeAsync(23750));
    await act(() => vi.advanceTimersByTimeAsync(1250));
    expect(screen.getByText('Time to finish: land it in one sentence.')).toBeDefined();
    await press('Done');

    const wrap = { kind: 'wrap_up', shownAtMs: 101250 };
    const nudges = reserved ? [wrap] : [{ kind: 'missing_result', shownAtMs: 76250 }, wrap];
    expect(requests).toStrictEqual([
      [0, 'questions:list', { secret }],
      [0, 'questions:list', { secret }],
      [4100, 'sessions:move', { secret, to: { ...state, step: 'answering' } }],
      [4125, 'nudges:open', about],
      [65000, 'nudges:judge', { ...about, heard: transcript }],
      ...(reserved ? [] : [[80000, 'nudges:judge', { ...about, heard: continuedText }]]),
      [105000, 'nudges:judge', { ...about, heard: finishedText }],
      [105350, 'answers:save', { ...about, transcript: finishedText, nudges }],
      [105350, 'nudges:close', about],
      [105350, 'sessions:move', { secret, to: { ...state, step: 'reviewing' } }],
    ]);
  },
);

it('does not show a reminder without the reference', async () => {
  deployment.enabled = true;
  fullAnswer = true;
  await start(aside, true, false);
  await act(() => vi.advanceTimersByTimeAsync(1250));
  expect(screen.queryByText(drift)).toBeNull();
});
