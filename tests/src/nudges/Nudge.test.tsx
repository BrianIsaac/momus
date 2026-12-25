import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NUDGES } from '../../../shared/nudge/rules';
import { Nudge, NudgeSwitch } from '../../../src/nudges/Nudge';

afterEach(cleanup);

describe('the line of a nudge', () => {
  it.each(NUDGES.map(({ sentence }) => sentence))('shows "%s" and nothing else', (sentence) => {
    const { container } = render(<Nudge nudge={{ sentence }} />);

    expect(container.textContent).toBe(sentence);
  });

  it('is there before the first nudge and between two, so that a screen reader says each politely', () => {
    const { rerender } = render(<Nudge nudge={null} />);
    const line = screen.getByRole('status');
    expect(line.textContent).toBe('');

    rerender(<Nudge nudge={{ sentence: 'Give one concrete example.' }} />);
    expect(screen.getByRole('status')).toBe(line);
    expect(line.textContent).toBe('Give one concrete example.');
    rerender(<Nudge nudge={null} />);

    expect(screen.getByRole('status')).toBe(line);
    expect(line.textContent).toBe('');
    expect(line.hasAttribute('aria-live')).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not take the focus from where it is', () => {
    const { rerender } = render(<Nudge nudge={null} />);
    const before = document.activeElement;

    rerender(<Nudge nudge={{ sentence: 'Give one concrete example.' }} />);

    expect(document.activeElement).toBe(before);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps its height while it is empty, and does not move for somebody who asked for less motion', () => {
    const css = readFileSync('src/nudges/Nudge.css', 'utf8');

    expect(css).toMatch(/\.nudge \{[^}]*min-height: 5rem;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.nudge-line \{\s*animation: none;/);
  });
});

describe('the switch of the nudges', () => {
  it('says whether they are on, and tells what the person wants', () => {
    const onChange = vi.fn();
    const { rerender } = render(<NudgeSwitch isOn={true} onChange={onChange} />);
    const box = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Show nudges while I answer',
    });
    expect(box.checked).toBe(true);

    fireEvent.click(box);
    expect(onChange.mock.calls).toEqual([[false]]);
    rerender(<NudgeSwitch isOn={false} onChange={onChange} />);
    expect(box.checked).toBe(false);
    fireEvent.click(box);

    expect(onChange.mock.calls).toEqual([[false], [true]]);
  });
});

describe('the code of the nudges in the page', () => {
  it.each(['Nudge.tsx', 'useNudges.ts', 'backendJudge.ts'])('makes no sound: %s', (name) => {
    const code = readFileSync(`src/nudges/${name}`, 'utf8');

    expect(code).not.toMatch(/Audio|speechSynthesis|Oscillator|vibrate|\.play\(/);
  });

  it.each(['Nudge.tsx', 'useNudges.ts'])(
    'reaches no backend, so the sample can use it: %s',
    (name) => {
      const code = readFileSync(`src/nudges/${name}`, 'utf8');
      const imported = [
        ...code.matchAll(/^(?:import|export) (?!type )[^;]*? from '([^']+)';/gm),
      ].map(([, from]) => from);

      expect(
        imported.filter((from) => /convex|transcription|backendJudge/.test(from ?? '')),
      ).toEqual([]);
    },
  );
});
