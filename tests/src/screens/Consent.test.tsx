import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Consent } from '../../../src/screens/Consent';

afterEach(cleanup);

describe('Consent', () => {
  it('tells going on from refusing', () => {
    const onAgree = vi.fn();
    const onRefuse = vi.fn();
    render(<Consent busy={false} onAgree={onAgree} onRefuse={onRefuse} />);

    fireEvent.click(screen.getByRole('button', { name: 'See the sample instead' }));
    expect(onRefuse).toHaveBeenCalledOnce();
    expect(onAgree).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(onAgree).toHaveBeenCalledOnce();
  });

  it('starts one session at a time, and can be refused at any moment', () => {
    render(<Consent busy onAgree={vi.fn()} onRefuse={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Next step' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'See the sample instead' })).toHaveProperty(
      'disabled',
      false,
    );
  });
});
