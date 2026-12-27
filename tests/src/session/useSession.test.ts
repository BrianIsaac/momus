import { act, renderHook } from '@testing-library/react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InterviewState, SessionView } from '../../../shared/interview/types';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { hasStoredSession, useSession } from '../../../src/session/useSession';

vi.mock('convex/react', () => ({ useAction: vi.fn(), useMutation: vi.fn(), useQuery: vi.fn() }));

const SECRET = 'the secret';
/** A secret as the page makes one. */
const ANY_SECRET = expect.stringMatching(/^[0-9a-f]{64}$/);
/** What the client of Convex says of an action whose connection has gone. */
const CUT_OFF = '[CONVEX A(sessions:start)] Connection lost while action was in flight';
const start = vi.fn<(args: unknown) => Promise<string>>();
const move = vi.fn<(args: unknown) => Promise<null>>();

/**
 * Makes the backend show a session in some state.
 *
 * @param state - The state, `null` for no such session or `undefined` for no reply yet.
 */
function showState(state: InterviewState | null | undefined): void {
  const view: SessionView | null | undefined = state && {
    state,
    questionCount: 2,
    company: null,
    round: null,
    sample: false,
    expiresAt: 1,
  };
  vi.mocked(useQuery).mockImplementation((...[, args]) => (args === 'skip' ? undefined : view));
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  start.mockReset().mockResolvedValue(SECRET);
  move.mockReset().mockResolvedValue(null);
  vi.mocked(useAction).mockReturnValue(start as never);
  vi.mocked(useMutation).mockReturnValue(move as never);
  showState(undefined);
  agreeTo({ microphone: true, camera: false });
});

afterEach(() => {
  withdrawConsent();
  vi.restoreAllMocks();
});

describe('useSession', () => {
  it('has no session before one is started', () => {
    const { result } = renderHook(useSession);

    expect(result.current.status).toEqual({ name: 'none' });
    expect(hasStoredSession()).toBe(false);
  });

  it('keeps the secret of a new session in the storage of the tab alone', async () => {
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ name: 'connecting' });
    expect(Object.values(sessionStorage)).toEqual([SECRET]);
    expect(localStorage).toHaveLength(0);
    expect(document.cookie).toBe('');
    expect(hasStoredSession()).toBe(true);
  });

  it('states the yes to the microphone, and nothing else but a secret, when it starts a session', async () => {
    agreeTo({ microphone: true, camera: true });
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(start).toHaveBeenCalledExactlyOnceWith({ microphone: true, secret: ANY_SECRET });
  });

  it('asks the backend for no session when the yes has been taken back since', async () => {
    const { result } = renderHook(useSession);
    withdrawConsent();

    await act(() => result.current.start());

    expect(start).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ name: 'none' });
    expect(result.current.failure).toBe('Something went wrong. Try again.');
  });

  it('takes a yes that was given after the page was drawn', async () => {
    withdrawConsent();
    const { result } = renderHook(useSession);
    agreeTo({ microphone: true, camera: false });

    await act(() => result.current.start());

    expect(start).toHaveBeenCalledExactlyOnceWith({ microphone: true, secret: ANY_SECRET });
  });

  it('opens the session again after a reload', () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState({ stage: 'ready' });

    const { result } = renderHook(useSession);

    expect(result.current.status).toMatchObject({
      name: 'open',
      secret: SECRET,
      view: { state: { stage: 'ready' } },
    });
  });

  it('asks the backend for a move with the secret', async () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState({ stage: 'ready' });
    const { result } = renderHook(useSession);

    await act(() => result.current.move({ stage: 'finished' }));

    expect(move).toHaveBeenCalledExactlyOnceWith({ secret: SECRET, to: { stage: 'finished' } });
  });

  it('says so when the backend no longer has the session', () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState(null);

    const { result } = renderHook(useSession);

    expect(result.current.status).toEqual({ name: 'gone' });
  });

  it('stays finished once the session has been deleted, after a reload too', () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState({ stage: 'finished' });
    const first = renderHook(useSession);
    expect(first.result.current.status).toEqual({ name: 'finished', secret: SECRET });

    showState(null);
    first.rerender();
    expect(first.result.current.status).toEqual({ name: 'finished', secret: SECRET });

    first.unmount();
    const second = renderHook(useSession);
    expect(second.result.current.status).toEqual({ name: 'finished', secret: SECRET });
  });

  it('forgets everything it kept', () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState({ stage: 'finished' });
    const { result } = renderHook(useSession);

    act(() => result.current.forget());

    expect(result.current.status).toEqual({ name: 'none' });
    expect(sessionStorage).toHaveLength(0);
  });

  it('is busy until the backend has replied', async () => {
    let reply: (secret: string) => void = () => {};
    start.mockReturnValue(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    const { result } = renderHook(useSession);

    act(() => void result.current.start());
    expect(result.current.busy).toBe(true);

    await act(async () => reply(SECRET));
    expect(result.current.busy).toBe(false);
  });

  it('keeps nothing of a session that starts after the person has left', async () => {
    let reply: (secret: string) => void = () => {};
    start.mockReturnValue(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    const { result, unmount } = renderHook(useSession);
    act(() => void result.current.start());

    unmount();
    await act(async () => reply(SECRET));

    expect(hasStoredSession()).toBe(false);
  });

  it('asks again with the same secret each time the connection was lost', async () => {
    start.mockRejectedValueOnce(new Error(CUT_OFF)).mockRejectedValueOnce(new Error(CUT_OFF));
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(start).toHaveBeenCalledTimes(3);
    expect(start.mock.calls[0]).toEqual([{ microphone: true, secret: ANY_SECRET }]);
    expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
    expect(start.mock.calls[2]).toEqual(start.mock.calls[0]);
    expect(result.current.failure).toBeNull();
    expect(result.current.status).toEqual({ name: 'connecting' });
  });

  it('makes another secret for another press', async () => {
    start.mockRejectedValueOnce(new ConvexError('Not now.'));
    const { result } = renderHook(useSession);

    await act(() => result.current.start());
    await act(() => result.current.start());

    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1]).not.toEqual(start.mock.calls[0]);
  });

  it('does not ask again once the person has left, even if they agree anew elsewhere', async () => {
    let fail: (why: Error) => void = () => {};
    start.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const { result, unmount } = renderHook(useSession);
    act(() => void result.current.start());

    unmount();
    agreeTo({ microphone: true, camera: false });
    await act(async () => fail(new Error(CUT_OFF)));

    expect(start).toHaveBeenCalledOnce();
    expect(hasStoredSession()).toBe(false);
  });

  it('does not ask again once the yes has been taken back', async () => {
    start.mockImplementationOnce(async () => {
      withdrawConsent();
      throw new Error(CUT_OFF);
    });
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(start).toHaveBeenCalledOnce();
    expect(result.current.failure).toBe('Something went wrong. Try again.');
  });

  it("shows the backend's own sentence when it refuses, until the next attempt", async () => {
    start.mockRejectedValueOnce(new ConvexError('Not now.'));
    const { result } = renderHook(useSession);

    await act(() => result.current.start());
    expect(result.current.failure).toBe('Not now.');
    expect(result.current.busy).toBe(false);
    expect(result.current.status).toEqual({ name: 'none' });

    await act(() => result.current.start());
    expect(result.current.failure).toBeNull();
  });

  it('shows a plain sentence for any other failure', async () => {
    start.mockRejectedValueOnce(new Error('[CONVEX A(sessions:start)] Server Error'));
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(result.current.failure).toBe('Something went wrong. Try again.');
    expect(start).toHaveBeenCalledOnce();
  });

  it('keeps the name of a setting from the person', async () => {
    start.mockRejectedValueOnce(
      new ConvexError('HEDRA_API_KEY is not set, so momus cannot ask the text model.'),
    );
    const { result } = renderHook(useSession);

    await act(() => result.current.start());

    expect(result.current.failure).toBe(
      'momus cannot use one of its services at the moment. Try again later.',
    );
  });

  it('says nothing of a failure once the interview is past the stage it was in', async () => {
    sessionStorage.setItem('momus.secret', SECRET);
    showState({ stage: 'preparing' });
    const { result, rerender } = renderHook(useSession);
    let fail: (why: Error) => void = () => {};
    const work = new Promise((_resolve, reject) => {
      fail = reject;
    });
    let ended: Promise<void> | undefined;
    act(() => {
      ended = result.current.attempt(() => work);
    });

    // The connection goes, the backend finishes, and the page hears of both when it is back.
    showState({ stage: 'ready' });
    rerender();
    await act(async () => {
      fail(new Error('Connection lost while action was in flight'));
      await ended;
    });
    expect(result.current.failure).toBeNull();
    expect(result.current.busy).toBe(false);

    await act(() => result.current.attempt(() => Promise.reject(new Error('Server Error'))));
    expect(result.current.failure).toBe('Something went wrong. Try again.');
  });

  it('works in a browser that refuses to store anything', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const { result } = renderHook(useSession);

    await act(() => result.current.start());
    expect(result.current.status).toEqual({ name: 'connecting' });

    act(() => result.current.forget());
    expect(result.current.status).toEqual({ name: 'none' });
  });
});
