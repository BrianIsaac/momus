import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SampleInterview } from '../../../src/sample/SampleInterview';

afterEach(cleanup);

it('says it is not built yet and leads back to the start', () => {
  const onLeave = vi.fn();
  render(<SampleInterview onLeave={onLeave} />);

  expect(screen.getByText('This screen is not built yet.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Back to the start' }));

  expect(onLeave).toHaveBeenCalledOnce();
});
