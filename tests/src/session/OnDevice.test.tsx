import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactElement, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GazeGap, GazeMeasures } from '../../../shared/gaze/summarise';
import type { Camera, CameraState, CameraUse } from '../../../src/camera/useCamera';
import { download } from '../../../src/report/download';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { CameraSentences, CameraWatch, SaveSummary } from '../../../src/session/OnDevice';

/** The camera as a stand-in: what it was last wanted for, and the state it is in. */
const camera = vi.hoisted(() => ({
  use: null as CameraUse | null,
  state: 'on' as CameraState,
}));

vi.mock('../../../src/camera/useCamera', () => ({
  useCamera: (use: CameraUse): Camera => {
    camera.use = use;
    return {
      state: camera.state,
      hasFace: true,
      look: 'todo',
      isAnswering: use.answering !== null,
      showIn: () => {},
      startLook: () => {},
      tryAgain: () => {},
    };
  },
}));
vi.mock('../../../src/report/download', () => ({ download: vi.fn() }));

const COUNTED: GazeMeasures = {
  facedCameraPercent: 60,
  lookedAwayTimes: 1,
  outOfPicturePercent: 0,
};
const FACED = 'Faced the camera for 60% of this answer';

/**
 * Draws the camera at one step of a question.
 *
 * @param step - The step.
 * @param interview - The number of the interview.
 */
function watch(step: 'check' | 'asking' | 'answering' | 'after', interview = 1): ReactElement {
  return <CameraWatch interview={interview} question={0} step={step} />;
}

/**
 * Lets the camera tell what it counted in the first question.
 *
 * @param counted - What.
 */
function count(counted: GazeMeasures | GazeGap): void {
  act(() => camera.use?.onCounted(0, counted));
}

beforeEach(() => {
  vi.useFakeTimers();
  camera.use = null;
  camera.state = 'on';
  agreeTo({ microphone: true, camera: true });
});

afterEach(() => {
  cleanup();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.mocked(download).mockClear();
  withdrawConsent();
});

describe('CameraWatch', () => {
  it('wants the camera from the check to the end of the answer, and counts while the person answers', () => {
    const { rerender } = render(watch('check'));
    expect(camera.use).toMatchObject({ isWanted: true, answering: null });

    rerender(watch('asking'));
    expect(camera.use).toMatchObject({ isWanted: true, answering: null });
    rerender(watch('answering'));
    expect(camera.use).toMatchObject({ isWanted: true, answering: 0 });
    expect(screen.getByLabelText('Camera')).toBeDefined();
    rerender(watch('after'));

    expect(camera.use).toMatchObject({ isWanted: false, answering: null });
    expect(screen.queryByLabelText('Camera')).toBeNull();
  });

  it('shows nothing without a yes to the camera', () => {
    agreeTo({ microphone: true, camera: false });

    const { container } = render(watch('check'));

    expect(container.innerHTML).toBe('');
  });
});

describe('CameraSentences', () => {
  it('says what was counted, also when that comes after the screen of the answer is gone', () => {
    const interview = render(watch('answering'));
    const { onCounted } = camera.use ?? expect.fail('no camera is used');
    interview.unmount();
    render(<CameraSentences interview={1} question={0} />);
    expect(screen.queryByText(FACED)).toBeNull();

    act(() => onCounted(0, COUNTED));

    expect(screen.getByText(FACED)).toBeDefined();
  });

  it.each(['refused', 'missing', 'busy'] as const)(
    'is left out for an answer whose camera was %s',
    (state) => {
      camera.state = state;
      render(watch('answering'));
      const { container } = render(<CameraSentences interview={1} question={0} />);

      count('noLookAtCamera');

      expect(container.innerHTML).toBe('');
    },
  );

  it('is left out when the camera is refused as the question is answered again', () => {
    const { rerender } = render(watch('answering'));
    count(COUNTED);
    rerender(watch('after'));
    camera.state = 'refused';
    rerender(watch('answering'));
    const { container } = render(<CameraSentences interview={1} question={0} />);

    count('tooLittleSeen');

    expect(container.innerHTML).toBe('');
  });

  it('says why there is nothing to say of an answer that the camera saw', () => {
    render(watch('answering'));
    render(<CameraSentences interview={1} question={0} />);

    count('noLookAtCamera');

    expect(screen.getByText(/There was no three-second look at the camera/)).toBeDefined();
  });

  it('says nothing of the interview before', () => {
    render(watch('answering'));
    count(COUNTED);

    const { container } = render(<CameraSentences interview={2} question={0} />);

    expect(container.innerHTML).toBe('');
  });
});

describe('SaveSummary', () => {
  const summary = (
    <SaveSummary interview={1} title="A title" questions={[0, 1]} answers={['One.', 'Two.']} />
  );

  it('saves the words it is given with what the camera counted, and says so', () => {
    const interview = render(watch('answering'));
    count(COUNTED);
    interview.unmount();
    render(summary);
    expect(download).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save the summary' }));

    const [text, name] = vi.mocked(download).mock.calls[0] ?? [];
    expect(name).toBe('momus-summary.txt');
    expect(text).toMatch(/^A title\n/);
    expect(text).toMatch(new RegExp(`One\\.\n\nBody language\n- ${FACED}[^]*Two\\.\n$`));
    expect(text).toContain(
      '\n- Counted on this device, by comparing where your head and eyes pointed with your three-second look at the camera.\n',
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Your browser has the file. It is called momus-summary.txt.',
    );
  });

  it('forgets what the camera counted once it is left, and not while strict mode draws it twice', () => {
    render(watch('answering'));
    count(COUNTED);
    const page = render(<StrictMode>{summary}</StrictMode>);
    act(() => vi.runAllTimers());
    fireEvent.click(screen.getByRole('button', { name: 'Save the summary' }));
    expect(vi.mocked(download).mock.lastCall?.[0]).toContain(FACED);

    page.unmount();
    act(() => vi.runAllTimers());
    render(<CameraSentences interview={1} question={0} />);

    expect(screen.queryByText(FACED)).toBeNull();
  });
});
