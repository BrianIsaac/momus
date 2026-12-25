import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NudgeEngine } from '../../../shared/nudge/engine';
import { ruleFor } from '../../../shared/nudge/rules';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer';
import { App } from '../../../src/App';
import { Consent } from '../../../src/screens/Consent';
import { Landing } from '../../../src/screens/Landing';
import fixture from '../../fixtures/nudges/06-stalls-before-the-result.json';

const SENTENCE =
  'Practise the interview out loud. momus tells you what is missing while you are still talking.';

/** The setting of the device for less motion, and who wants to know when it changes. */
const motion = { matches: false, followers: new Set<() => void>() };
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
  motion.matches = false;
  motion.followers.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-reduced-motion: reduce)' && motion.matches;
    },
    addEventListener: (_: string, follow: () => void) => void motion.followers.add(follow),
    removeEventListener: (_: string, follow: () => void) => void motion.followers.delete(follow),
  }));
  vi.stubGlobal('fetch', requests);
  for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'Audio', 'Image']) {
    vi.stubGlobal(name, Asks);
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Draws the landing screen.
 *
 * @param problem - Why the backend cannot be used, or null when it can.
 * @returns What is called for each of the two buttons, and what takes the screen down.
 */
function show(problem: string | null = null) {
  const onSample = vi.fn();
  const onStart = vi.fn();
  const { unmount } = render(<Landing problem={problem} onSample={onSample} onStart={onStart} />);
  return { onSample, onStart, unmount };
}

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

/**
 * Finds a button by its words.
 *
 * @param name - The words on it.
 * @returns The button, or null when there is none.
 */
function findButton(name: string): HTMLElement | null {
  return screen.queryByRole('button', { name });
}

/** Reads the line of the nudge. */
function readNudge(): string {
  return screen.getByRole('status').textContent ?? '';
}

/** Reads what the example shows, whether it plays or not. */
function readExample(): string {
  return document.querySelector('.landing-example')?.textContent ?? '';
}

/**
 * Takes the line breaks and repeated blanks out of a text.
 *
 * @param text - The text.
 */
function flatten(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Finds a part of the page below the fold.
 *
 * @param heading - Its heading.
 */
function findSection(heading: string): HTMLElement {
  const section = screen.getByRole('heading', { level: 2, name: heading }).closest('section');
  return section ?? expect.fail(`"${heading}" stands in no part`);
}

describe('the landing page', () => {
  it('has the one sentence, then the replay, then the two buttons, and then the rest', () => {
    show();
    const parts = [
      screen.getByRole('heading', { level: 1 }),
      screen.getByRole('status'),
      screen.getByRole('button', { name: 'Watch the sample' }),
      screen.getByRole('button', { name: 'Start with my job post' }),
      findSection('What happens'),
      findSection('What leaves your device, and what does not'),
      findSection('What momus will not do'),
    ];

    expect(parts[0]?.textContent).toBe(SENTENCE);
    expect(document.querySelector('main')?.firstElementChild).toBe(parts[0]);
    const inPage = [...document.querySelectorAll<HTMLElement>('*')];
    const places = parts.map((part) => inPage.indexOf(part));
    expect(places).toEqual([...places].sort((one, other) => one - other));
  });

  it('leads to the sample and to the interview', () => {
    const { onSample, onStart } = show();

    press('Watch the sample');
    expect(onSample).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();

    press('Start with my job post');
    expect(onStart).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('says what is wrong instead of starting, and only when asked to start', () => {
    const { onSample, onStart } = show('The address is missing.');
    expect(screen.getByRole('alert').textContent).toBe('');

    press('Start with my job post');

    expect(screen.getByRole('alert').textContent).toBe('The address is missing.');
    expect(onStart).not.toHaveBeenCalled();
    press('Watch the sample');
    expect(onSample).toHaveBeenCalledOnce();
  });

  it('asks for nothing while the replay plays, nor when it is stopped and played again', async () => {
    render(<App problem="VITE_CONVEX_URL is not set." />);

    await pass(26_000);
    press('Play the example');
    await pass(8_000);
    press('Stop the example');

    expect(requests).not.toHaveBeenCalled();
    expect(document.querySelectorAll('img, iframe, script, link, a, input')).toHaveLength(0);
  });

  it('claims nothing it should not, and takes no sign-up', () => {
    show();
    const text = flatten(document.body.textContent);

    expect(text).not.toMatch(/confiden|avatar|video|rating|personality|get the job|hired/i);
    expect(text.match(/scor\w*/gi)).toEqual(['Score']);
    expect(text).toContain('There is no sign-up.');
  });
});

describe('the small replay', () => {
  it('shows the nudge that the engine gives for fixture 06, by itself and within ten seconds', async () => {
    render(
      <StrictMode>
        <Landing problem={null} onSample={() => {}} onStart={() => {}} />
      </StrictMode>,
    );
    const [expected] = fixture.expected;
    const { kind } = expected ?? expect.fail('no nudge is expected');
    expect(readNudge()).toBe('');

    await pass(7_000);

    expect(readNudge()).toBe(ruleFor(kind as 'missing_result').sentence);
    expect(readExample()).toContain(SAMPLE_ANSWER.question);
  });

  it('shows no nudge when the engine gives none', async () => {
    vi.spyOn(NudgeEngine.prototype, 'tick').mockReturnValue([]);
    show();

    for (let seconds = 0; seconds < 24; seconds += 1) {
      await pass(1_000);
      expect(readNudge()).toBe('');
    }
    expect(screen.getByText('The answer is over. It took 64 seconds.')).toBeDefined();
  });

  it('plays once, stands still after it, and plays again when asked to', async () => {
    show();
    await pass(26_000);
    expect(screen.queryByRole('status')).toBeNull();
    const still = readExample();
    await pass(30_000);
    expect(readExample()).toBe(still);

    press('Play the example');
    expect(readNudge()).toBe('');
    await pass(7_000);

    expect(readNudge()).not.toBe('');
  });

  it('can be stopped and started with one button, which keeps the focus', async () => {
    show();
    const button = screen.getByRole('button', { name: 'Stop the example' });
    button.focus();
    await pass(2_000);

    press('Stop the example');
    expect(document.activeElement).toBe(findButton('Play the example'));
    const still = readExample();
    await pass(10_000);
    expect(readExample()).toBe(still);

    press('Play the example');
    expect(document.activeElement).toBe(findButton('Stop the example'));
  });

  it('is not cut short by time that the page was hidden', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    show();
    await pass(60_000);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));

    await pass(7_000);

    expect(readNudge()).not.toBe('');
  });

  it('stops every clock when the person leaves the page', async () => {
    const { unmount } = show();
    await pass(1_000);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
    expect(motion.followers.size).toBe(0);
  });
});

/** Reads the words of the answer that are there. */
function readWords(): string {
  return document.querySelector('.sample-words')?.textContent ?? '';
}

describe('the small replay for a person who asked for less motion', () => {
  beforeEach(() => {
    motion.matches = true;
  });

  it('stands still, and says what would come and that nobody real is answering', async () => {
    show();
    const still = document.body.innerHTML;
    await pass(30_000);

    expect(document.body.innerHTML).toBe(still);
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.body.textContent).not.toContain(ruleFor('missing_result').sentence);
    expect(screen.getByText(/^This was a new website .* by two$/)).toBeDefined();
    expect(screen.getByText('The person is about to stall.')).toBeDefined();
    expect(screen.getByText('When they do, momus shows a nudge here.')).toBeDefined();
    expect(screen.getByText('prepared example')).toBeDefined();
    expect(screen.getByText(`A made-up answer to “${SAMPLE_ANSWER.question}”`)).toBeDefined();
  });

  it('plays when they press the button, from the words that stood there up to the nudge', async () => {
    show();
    const still = readWords();

    press('Play the example');
    expect(readWords()).toBe(still);
    await pass(7_000);

    expect(readNudge()).not.toBe('');
  });

  it('stops when they ask for it while it plays', async () => {
    motion.matches = false;
    show();
    await pass(1_000);

    motion.matches = true;
    act(() => motion.followers.forEach((follow) => void follow()));

    expect(findButton('Play the example')).not.toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('what leaves the device', () => {
  /** Lists the sentences below a heading of the part, up to the next one. */
  function listBelow(heading: string): string[] {
    const part = within(findSection('What leaves your device, and what does not'));
    const found: string[] = [];
    let next = part.getByRole('heading', { level: 3, name: heading }).nextElementSibling;
    while (next?.tagName === 'P') {
      found.push(flatten(next.textContent));
      next = next.nextElementSibling;
    }
    return found;
  }

  it('is said in sentences of the consent screen, word for word', () => {
    show();
    const said = [...listBelow('Leaves your device'), ...listBelow('Stays on your device')];
    cleanup();
    render(<Consent busy={false} onAgree={() => {}} onRefuse={() => {}} />);
    const consent = Array.from(document.querySelectorAll('.consent-facts p'), ({ textContent }) =>
      flatten(textContent),
    ).join(' ');

    expect(said).toHaveLength(8);
    expect(said.filter((sentences) => !consent.includes(sentences))).toEqual([]);
  });

  it('names the voice, the words, the link and the server, and keeps the picture and the name', () => {
    show();
    const leaves = listBelow('Leaves your device').join(' ');

    for (const name of ['AssemblyAI', 'Hedra', 'Firecrawl', 'Convex']) {
      expect(leaves).toContain(name);
    }
    expect(listBelow('Stays on your device')).toEqual([
      'Your camera picture never leaves this device.',
      'The name you give in set-up stays in this tab.',
    ]);
  });
});
