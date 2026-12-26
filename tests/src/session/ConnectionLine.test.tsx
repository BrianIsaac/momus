import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/App';
import { ConnectionLine, NO_CONNECTION, PATIENCE_MS } from '../../../src/session/ConnectionLine';

/** The connection to the backend, and the session it last told of. Nothing asked of it ever ends. */
const backend = vi.hoisted(() => ({ isConnected: false, view: undefined as unknown }));

vi.mock('convex/react', () => ({
  useQuery: (_of: unknown, args: unknown) => (args === 'skip' ? undefined : backend.view),
  useMutation: () => () => new Promise(() => {}),
  useAction: () => () => new Promise(() => {}),
  useConvexConnectionState: () => ({ isWebSocketConnected: backend.isConnected }),
}));

/** Lets time pass. */
async function pass(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

/**
 * Presses a button.
 *
 * @param name - The words on it.
 */
async function press(name: string): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  backend.isConnected = false;
  backend.view = undefined;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ConnectionLine', () => {
  it('speaks once something has been waited for, and only while it is', async () => {
    const { container, rerender } = render(<ConnectionLine isWaiting={false} />);
    await pass(PATIENCE_MS);
    expect(container.textContent).toBe('');

    rerender(<ConnectionLine isWaiting />);
    await pass(PATIENCE_MS - 1);
    expect(container.textContent).toBe('');
    await pass(1);
    expect(screen.getByRole('status').textContent).toBe(NO_CONNECTION);

    rerender(<ConnectionLine isWaiting={false} />);
    expect(container.textContent).toBe('');
    rerender(<ConnectionLine isWaiting />);
    expect(container.textContent).toBe('');
  });

  it('is silent while there is a connection', async () => {
    backend.isConnected = true;
    const { container } = render(<ConnectionLine isWaiting />);
    await pass(PATIENCE_MS);

    expect(container.textContent).toBe('');
  });

  it('believes the browser when it says that the device is offline', async () => {
    backend.isConnected = true;
    const isOnline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { container } = render(<ConnectionLine isWaiting />);
    await pass(PATIENCE_MS);
    expect(container.textContent).toBe(NO_CONNECTION);

    isOnline.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(container.textContent).toBe('');
  });
});

describe('the page without a connection', () => {
  it('says why a press does nothing', async () => {
    sessionStorage.setItem('momus.secret', 'the secret');
    backend.view = { state: { stage: 'preparing' }, questionCount: 0 };
    render(<App problem={null} />);

    await press('Start again');
    expect(screen.getByRole('button', { name: 'Start again' })).toHaveProperty('disabled', true);
    await pass(PATIENCE_MS);

    expect(document.body.textContent).toContain(NO_CONNECTION);
  });

  it('says it once on the consent screen, and adds nothing else to its words', async () => {
    render(<App problem={null} />);
    await press('Start with my job post');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    const before = document.body.textContent;

    await press('Agree and continue');
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toHaveProperty(
      'disabled',
      true,
    );
    await pass(10 * PATIENCE_MS);

    expect(document.body.textContent).toBe(`${before}${NO_CONNECTION}`);
  });
});
