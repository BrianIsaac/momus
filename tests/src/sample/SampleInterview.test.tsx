import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeDelivery } from '../../../shared/delivery/describe';
import { measureDelivery } from '../../../shared/delivery/measure';
import { NudgeEngine } from '../../../shared/nudge/engine';
import { ruleFor } from '../../../shared/nudge/rules';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer';
import { SAMPLE_CANDIDATE } from '../../../shared/sample/candidate';
import { SAMPLE_FEEDBACK } from '../../../shared/sample/feedback';
import { SAMPLE_JOB_POST } from '../../../shared/sample/jobPost';
import { App } from '../../../src/App';
import { SampleInterview } from '../../../src/sample/SampleInterview';
import fixture from '../../fixtures/nudges/06-stalls-before-the-result.json';

const LABEL = 'prepared example';
const WHOLE_ANSWER = SAMPLE_ANSWER.words.map(({ text }) => text).join(' ');
const NUDGE = ruleFor('missing_result').sentence;

/** Everything with which a page can ask for something, or open a device or a sound. */
const requests = vi.fn();

/** Stands for a class that asks for something when it is made. */
class Asks {
  /** Notes that it was made. */
  constructor(...given: unknown[]) {
    requests(...given);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  requests.mockClear();
  vi.stubGlobal('fetch', requests);
  for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'Audio', 'Image']) {
    vi.stubGlobal(name, Asks);
  }
  vi.stubGlobal('AudioContext', Asks);
  vi.stubGlobal('speechSynthesis', { speak: requests, getVoices: requests });
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    sendBeacon: requests,
    mediaDevices: { getUserMedia: requests, enumerateDevices: requests },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Lets time pass in small steps, as it does on a page.
 *
 * @param ms - How long.
 */
async function pass(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 50) {
    await act(() => vi.advanceTimersByTimeAsync(50));
  }
}

/**
 * Presses a button.
 *
 * @param name - The words on it.
 */
function press(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Reads the line of the nudge. */
function readNudge(): string {
  return screen.getByRole('status').textContent ?? '';
}

/**
 * Finds the label above a text, in every part of the page that holds it.
 *
 * @param text - Words that are on the page.
 * @returns The words of the label, once for each kind there is.
 */
function findLabel(text: string): string {
  const parts = Array.from(document.querySelectorAll<HTMLElement>('.prepared'));
  const holding = parts.filter((part) => part.textContent?.includes(text));
  expect(holding.length, `parts that hold "${text}"`).toBeGreaterThan(0);
  const labels = holding.map((part) => within(part).getByText(LABEL).textContent);
  return [...new Set(labels)].join();
}

describe('the sample', () => {
  it('reaches the nudge of the engine in one click from the landing page, without a backend', async () => {
    render(
      <StrictMode>
        <App problem="VITE_CONVEX_URL is not set." />
      </StrictMode>,
    );

    press('Watch the sample');
    const { earnedAfterWord, kind } = fixture.expected[0] ?? expect.fail('no nudge is expected');
    await pass((fixture.words[earnedAfterWord]?.end ?? Number.NaN) + 1_150);
    expect(readNudge()).toBe('');
    await pass(800);

    expect(readNudge()).toBe(ruleFor(kind as 'missing_result').sentence);
    expect(requests).not.toHaveBeenCalled();
  });

  it('shows no nudge when the engine gives none', async () => {
    vi.spyOn(NudgeEngine.prototype, 'tick').mockReturnValue([]);
    render(<SampleInterview onLeave={() => {}} />);

    press('Go to the nudge');
    for (let seconds = 0; seconds < 25; seconds += 1) {
      await pass(1_000);
      expect(readNudge()).toBe('');
    }
    expect(screen.getByText('The answer is over. It took 64 seconds.')).toBeDefined();
  });

  it('asks for nothing from the first word to the end of the review', async () => {
    render(<SampleInterview onLeave={() => {}} />);

    press('Go to the nudge');
    await pass(25_000);
    press('See the review');
    await pass(1_000);

    expect(requests).not.toHaveBeenCalled();
  });

  it('shows the words as they come, and how far the answer is', async () => {
    render(<SampleInterview onLeave={() => {}} />);
    expect(screen.queryByText(/This was a new website/)).toBeNull();

    await pass(8_000);

    expect(screen.getByText(/^This was a new website .* opened\.$/)).toBeDefined();
    expect(screen.getByText('Second 8 of 64')).toBeDefined();
  });

  it('goes to the nudge as often as it is asked to, and leaves the focus on the button', async () => {
    render(<SampleInterview onLeave={() => {}} />);
    const button = screen.getByRole('button', { name: 'Go to the nudge' });
    button.focus();

    for (const _ of [1, 2]) {
      press('Go to the nudge');
      expect(readNudge()).toBe('');
      await pass(7_000);
      expect(readNudge()).toBe(NUDGE);
    }

    expect(document.activeElement).toBe(button);
  });

  it('labels every prepared part of the answer', async () => {
    render(<SampleInterview onLeave={() => {}} />);
    await pass(8_000);

    const { name, about, notes } = SAMPLE_CANDIDATE;
    const { company, role, post } = SAMPLE_JOB_POST;
    const [first = ''] = post;
    const texts = [SAMPLE_ANSWER.question, 'This was a new website', name, about, notes];
    for (const text of [...texts, company, role, first]) {
      expect(findLabel(text)).toBe(LABEL);
    }
    expect(document.querySelector('.prepared .nudge')).toBeNull();
  });

  it('labels every prepared part of the review', () => {
    render(<SampleInterview onLeave={() => {}} />);
    press('See the review');

    const { comments, betterAnswer } = SAMPLE_FEEDBACK;
    const texts = [WHOLE_ANSWER, SAMPLE_CANDIDATE.notes, ...comments.map(({ text }) => text)];
    for (const text of [...texts, ...betterAnswer.map((sentence) => sentence.text)]) {
      expect(findLabel(text)).toBe(LABEL);
    }
    expect(findLabel('The first concrete point picked out starts 6.8 seconds')).toBe(LABEL);
    for (const heading of screen.getAllByRole('heading', { level: 2 })) {
      expect(heading.closest('.prepared'), heading.textContent ?? '').not.toBeNull();
    }
  });

  it('says on both screens what was prepared and what was not, word for word', () => {
    render(<SampleInterview onLeave={() => {}} />);
    const readLead = () => document.querySelector('.lead')?.textContent;
    const readAside = (summary: string) =>
      Array.from(
        screen.getByText(summary).closest('details')?.querySelectorAll('p:not(.prepared-label)') ??
          [],
        ({ textContent }) => textContent,
      );

    expect(readLead()).toBe(
      'Watch a made-up answer arrive word by word. When the person stalls, momus nudges.',
    );
    expect(readAside('Who is answering, and for which job').at(-1)).toBe(
      `The question comes from “${SAMPLE_JOB_POST.because}”`,
    );
    expect(readAside('What is prepared here, and what is not')).toEqual([
      'The person, the job post, the notes, the question, the answer, the comments and the better answer were written by hand. In a real interview a model reads the answer to find what has been said. Here a person marked that beforehand.',
      'The nudge is not prepared. The rules that choose it and its moment are those of a real interview, and they run on this page while the words arrive.',
      'The sample uses no sound, no microphone and no camera, and it sends nothing.',
    ]);

    press('See the review');
    expect(readLead()).toBe(
      'This is what follows an answer. The person is made up. The answer, the notes, the comments and the better answer were written by hand, and a person picked the first concrete point. momus counted the figures under Delivery.',
    );
  });

  it('says of the sources of the better answer what is true of a sample', () => {
    render(<SampleInterview onLeave={() => {}} />);
    press('See the review');

    expect(screen.getByText(/^Under each sentence/).textContent).toBe(
      'Under each sentence is the source it was written from, by hand. momus does not check the sources on this page.',
    );
    expect(document.body.textContent).not.toContain('momus looked');
  });

  it('shows no row under Delivery that a real review of the same answer would not show', () => {
    render(<SampleInterview onLeave={() => {}} />);
    press('See the review');

    const [, setting] =
      readFileSync('src/screens/Interview.tsx', 'utf8').match(
        /^const COUNTS_FILLERS = (true|false);$/m,
      ) ?? expect.fail('the interview does not say whether it counts them');
    const real = measureDelivery({
      words: SAMPLE_ANSWER.words,
      specifics: 'notChecked',
      countFillers: setting === 'true',
    });
    const shown = Array.from(document.querySelectorAll('.delivery dt'), (row) => row.textContent);
    expect(shown).toContain('Pace');
    expect(describeDelivery(real).map(({ label }) => label)).toEqual(expect.arrayContaining(shown));
  });

  it('moves the focus to the heading of the review, and back to that of the answer', () => {
    render(<SampleInterview onLeave={() => {}} />);

    press('See the review');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Sample review' }));
    press('Watch the answer again');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Sample' }));
  });

  it.each([[], ['See the review']])('leads back to the start %s', (...steps) => {
    const onLeave = vi.fn();
    render(<SampleInterview onLeave={onLeave} />);

    steps.forEach(press);
    press('Back to the start');

    expect(onLeave).toHaveBeenCalledOnce();
  });
});

/**
 * Lists every file that runs when a file is imported. A type is left out: nothing of it runs.
 *
 * @param path - The file to begin with.
 * @param found - What has been found so far.
 * @returns The files by their path, and the packages by their name.
 */
function listImports(path: string, found = new Set<string>()): Set<string> {
  if (found.has(path)) {
    return found;
  }
  found.add(path);
  if (!/\.tsx?$/.test(path)) {
    return found;
  }
  const code = readFileSync(path, 'utf8');
  for (const [, name = ''] of code.matchAll(
    /^(?:import|export) (?!type )(?:[^;]*? from )?'([^']+)';/gm,
  )) {
    if (!name.startsWith('.')) {
      found.add(name);
      continue;
    }
    const target = join(dirname(path), name);
    const file = readdirSync(dirname(target)).find((entry) =>
      ['', '.ts', '.tsx'].some((end) => join(dirname(target), entry) === target + end),
    );
    listImports(join(dirname(target), file ?? expect.fail(`${name} is not there`)), found);
  }
  return found;
}

it('runs no code of the backend, a device or a voice, and brings no sound file', () => {
  const files = [...listImports('src/sample/SampleInterview.tsx')];

  expect(files).toContain('shared/nudge/engine.ts');
  // The page says that it does not check the better answer against its sources.
  expect(files).not.toContain('shared/feedback/grounding.ts');
  expect(files.filter((name) => !/^(?:src|shared)\//.test(name))).toEqual(['react']);
  expect(
    files.filter((name) => /^src\/(?!sample\/|nudges\/(?:Nudge|useNudges)|review\/)/.test(name)),
  ).toEqual([]);
  expect(files.filter((name) => !/\.(?:tsx?|css)$|^react$/.test(name))).toEqual([]);
});
