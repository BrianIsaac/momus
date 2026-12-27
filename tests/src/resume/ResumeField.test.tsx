import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MAX_RESUME_LENGTH } from '../../../shared/resume/length';
import { ResumeField } from '../../../src/resume/ResumeField';

const submitted = vi.fn();

/** The field in a form, as in set-up. */
function Form(): ReactElement {
  const [value, setValue] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submitted(value);
      }}
    >
      <ResumeField value={value} onChange={setValue} />
      <button type="submit">Go on</button>
    </form>
  );
}

/**
 * Chooses a file.
 *
 * @param file - The file.
 */
function choose(file: File): void {
  fireEvent.change(screen.getByLabelText('File of your résumé'), { target: { files: [file] } });
}

const box = (): HTMLTextAreaElement => screen.getByLabelText('Your résumé');
const goOn = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Go on' }));

afterEach(() => {
  cleanup();
  submitted.mockReset();
  vi.unstubAllGlobals();
});

it('puts the text of a file in the box, where it can be cut, and sends the file nowhere', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  render(<Form />);

  choose(new File(['Planner\nRan two depots.'], 'cv.txt'));

  await screen.findByText(/The text of the file is in the box\./);
  expect(box().value).toBe('Planner\nRan two depots.');
  fireEvent.change(box(), { target: { value: 'Planner' } });
  goOn();
  expect(submitted).toHaveBeenCalledWith('Planner');
  expect(send).not.toHaveBeenCalled();
});

it('does not let the form go while a file is being read', async () => {
  let finish = (): void => {};
  const file = new File(['Planner'], 'cv.txt');
  const bytes = await file.arrayBuffer();
  file.arrayBuffer = () =>
    new Promise((resolve) => {
      finish = () => resolve(bytes);
    });
  render(<Form />);

  choose(file);
  await screen.findByText('Reading the file on this device.');
  fireEvent.change(box(), { target: { value: 'What the file would replace' } });
  expect(box().value).toBe('');
  goOn();
  expect(submitted).not.toHaveBeenCalled();

  finish();
  await screen.findByText(/The text of the file is in the box\./);
  goOn();
  expect(submitted).toHaveBeenCalledWith('Planner');
});

it('says why a file cannot be read, and leaves the box as it was', async () => {
  render(<Form />);
  fireEvent.change(box(), { target: { value: 'Planner' } });

  choose(new File(['?'], 'cv.pages'));

  await screen.findByText(/^momus can read a PDF, a Word file/);
  expect(box().value).toBe('Planner');
});

it('refuses a résumé that is too long, cuts nothing off, and takes it once it is shorter', () => {
  render(<Form />);
  const long = 'a'.repeat(MAX_RESUME_LENGTH + 1);

  fireEvent.change(box(), { target: { value: long } });

  expect(screen.getByText(/^That résumé is too long\. It has 15,001 characters/)).toBeDefined();
  expect(box().value).toBe(long);
  goOn();
  expect(submitted).not.toHaveBeenCalled();

  fireEvent.change(box(), { target: { value: long.slice(1) } });
  expect(screen.queryByText(/too long/)).toBeNull();
  goOn();
  expect(submitted).toHaveBeenCalledTimes(1);
});
