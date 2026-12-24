import { cleanup, render, screen } from '@testing-library/react';
import { useQuery } from 'convex/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendStatus } from '../../src/BackendStatus';

vi.mock('convex/react', () => ({ useQuery: vi.fn() }));

afterEach(cleanup);

describe('BackendStatus', () => {
  it('says it is connecting until the backend replies', () => {
    vi.mocked(useQuery).mockReturnValue(undefined);
    render(<BackendStatus />);
    expect(screen.getByText('Connecting to the backend.')).toBeDefined();
  });

  it('says the backend is ready once it has replied', () => {
    vi.mocked(useQuery).mockReturnValue({ service: 'momus', ready: true });
    render(<BackendStatus />);
    expect(screen.getByText('The backend is ready.')).toBeDefined();
  });
});
