import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Finished } from '../../../src/screens/Finished';
import { agreeTo, readConsent, withdrawConsent } from '../../../src/session/consent';
import { forgetTab, keepAnswer, noteSpoken, useTabRecord } from '../../../src/session/tabRecord';

const backend = vi.hoisted(() => ({
  calls: vi.fn<(name: string, args: unknown) => Promise<unknown>>(),
}));

vi.mock('convex/react', () => {
  const call = (of: never) => (args: unknown) => backend.calls(getFunctionName(of), args);
  return { useAction: call, useMutation: call, useQuery: () => undefined };
});

const onLeave = vi.fn();

/** Opens the record of the tab for the session. */
function Opened(): null {
  useTabRecord('the secret');
  return null;
}

/** Puts one answer into the record of the tab. */
function keepOne(): void {
  render(<Opened />).unmount();
  act(() =>
    keepAnswer('the secret', {
      ...{ question: 0, text: 'What have you built?', transcript: 'I led it.' },
      ...{ delivery: null, feedback: null, isTimeUp: false, isSaved: true },
    }),
  );
}

/** Draws the screen, and lets what it asks of the backend come back. */
async function show(): Promise<void> {
  await act(
    async () =>
      void render(
        <StrictMode>
          <Finished onLeave={onLeave} />
        </StrictMode>,
      ),
  );
}

beforeEach(() => {
  sessionStorage.clear();
  onLeave.mockReset();
  backend.calls.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  forgetTab();
  withdrawConsent();
});

it('deletes the session, says so, and takes every yes back', async () => {
  agreeTo({ microphone: true, camera: true });
  keepOne();
  await show();

  expect(backend.calls).toHaveBeenCalledWith('retention:end', { secret: 'the secret' });
  expect(screen.getByText("The interview is deleted from momus's server.")).toBeDefined();
  expect(readConsent()).toEqual({ microphone: false, camera: false });
});

it('takes the note away that words were heard, which outlasts a reload', async () => {
  noteSpoken(true);
  await show();

  expect(sessionStorage).toHaveLength(0);
});

it('says that it is deleting the interview until the backend has done it', async () => {
  let answer: (value: unknown) => void = () => {};
  backend.calls.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await show();
  expect(screen.getByRole('status').textContent).toBe(
    "Deleting the interview from momus's server.",
  );

  await act(async () => answer(null));

  expect(screen.getByRole('status').textContent).toBe(
    "The interview is deleted from momus's server.",
  );
});

it('says what the summary holds beside its button, and only when there is one', async () => {
  const sentence =
    'The summary holds your questions, your answers and their reviews. It is made on this device and sent nowhere. This tab forgets it when you leave, so save it before.';
  await show();
  expect(screen.queryByText(sentence)).toBeNull();
  cleanup();

  keepOne();
  await show();

  expect(screen.getByText(sentence)).toBeDefined();
  expect(screen.getByRole('button', { name: 'Save the summary' })).toBeDefined();
});

it('deletes the session after a reload as well, and has nothing to save then', async () => {
  sessionStorage.setItem('momus.secret', 'a kept secret');
  sessionStorage.setItem('momus.finished', 'yes');
  await show();

  expect(backend.calls).toHaveBeenCalledWith('retention:end', { secret: 'a kept secret' });
  expect(
    screen.getByText('This tab holds no answers, so there is no summary to save.'),
  ).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Save the summary' })).toBeNull();
});

it('says so when the session could not be deleted, and tries again when it is asked to', async () => {
  backend.calls.mockRejectedValue(new Error('I led it.'));
  keepOne();
  await show();
  expect(screen.getAllByRole('status')[0]?.textContent).toBe(
    "momus could not delete the interview just now. Try again, or leave it: it is deleted from momus's server no later than about two and a quarter hours after you started.",
  );
  expect(document.body.textContent).not.toContain('I led it.');
  expect(screen.getByRole('button', { name: 'Save the summary' })).toBeDefined();

  backend.calls.mockResolvedValue(null);
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));

  expect(screen.getByText("The interview is deleted from momus's server.")).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('forgets the answers when the person goes back to the start', async () => {
  keepOne();
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'Back to the start' }));

  expect(onLeave).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Save the summary' })).toBeNull();
});
