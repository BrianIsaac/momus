import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Finished } from '../../../src/screens/Finished';

afterEach(cleanup);

it('says it is not built yet and leads back to the start', () => {
  const onLeave = vi.fn();
  render(<Finished onLeave={onLeave} />);

  expect(screen.getByText('This screen is not built yet.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Back to the start' }));

  expect(onLeave).toHaveBeenCalledOnce();
});
