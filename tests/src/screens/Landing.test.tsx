import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groundSentence, readSources } from '../../../shared/feedback/grounding';
import { NudgeEngine } from '../../../shared/nudge/engine';
import { ruleFor } from '../../../shared/nudge/rules';
import { SAMPLE_ANSWER } from '../../../shared/sample/answer';
import { App } from '../../../src/App';
import { BodyLanguage } from '../../../src/review/BodyLanguage';
import { Consent } from '../../../src/screens/Consent';
import { Landing } from '../../../src/screens/Landing';
import fixture from '../../fixtures/nudges/06-stalls-before-the-result.json';

const deployment = vi.hoisted(() => ({ enabled: false }));
vi.mock(import('../../../shared/nudge/prompt'), async (load) => {
  const original = await load();
  return {
    ...original,
    get CAMERA_REMINDERS() {
      return deployment.enabled || original.CAMERA_REMINDERS;
    },
  };
});

const SENTENCE =
  'Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language.';

const LANDING_SHEET = 'src/screens/Landing.css';
/** The sheet of every screen, with the colours, the type and the sizes that this page shares. */
const SHARED_SHEET = 'src/styles.css';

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
  deployment.enabled = false;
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

  it.each([
    ['What happens', 'If you stop early, momus may use your own words to ask how it turned out.'],
    [
      'What leaves your device, and what does not',
      'If you stop early, this model can suggest a topic from your answer for a question about the result.',
    ],
  ])('explains an early stop once under "%s" when the page opens', (heading, sentence) => {
    show();

    const paragraph = screen.getByText(sentence, { exact: false });
    expect(findSection(heading).contains(paragraph)).toBe(true);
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

describe('what is said of the camera', () => {
  /**
   * Reads the words under a step of "What happens".
   *
   * @param heading - The heading of the step.
   */
  function readStep(heading: string): string {
    const step = within(findSection('What happens')).getByRole('heading', {
      level: 3,
      name: heading,
    });
    return flatten(step.nextElementSibling?.textContent ?? '');
  }

  it('keeps the heading and explains the optional reminder on both pages when enabled', () => {
    deployment.enabled = true;
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(SENTENCE);
    expect(readStep('Answer out loud')).toBe(
      'When you stall and something is missing, a short line on the screen can tell you what. ' +
        'If you stop early, momus may use your own words to ask how it turned out. ' +
        'If you turn your camera on and first look into it for three seconds, momus counts how much you face it. You can also choose a reminder while you answer.',
    );
    const picture =
      'Your camera picture never leaves this device. This device checks which way your head and eyes point. It can show a reminder if you look away or it loses sight of your face.';
    expect(screen.getByText(picture)).toBeDefined();
    cleanup();
    render(<Consent busy={false} onAgree={() => {}} onRefuse={() => {}} />);
    expect(screen.getByText(picture)).toBeDefined();
  });

  it('stands in the main heading, and in the two steps in which the camera has a part', () => {
    show();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(
      /, and can tell you about your body language\.$/,
    );
    expect(readStep('Answer out loud')).toBe(
      'When you stall and something is missing, a short line on the screen can tell you what. ' +
        'If you stop early, momus may use your own words to ask how it turned out. ' +
        'If you turn your camera on and first look into it for three seconds, momus also counts ' +
        'how much you face it.',
    );
    expect(readStep('Read what to change')).toBe(
      'After each answer you see what worked, what was missing, and a better answer made from what ' +
        'you said and noted. If you looked into the camera for three seconds first, and it saw ' +
        'enough of your answer, you can also read about your body language: how much you faced the ' +
        'camera, how often you looked away for more than three seconds, and how long you were out ' +
        'of the picture.',
    );
    expect(readStep('Give momus a job post')).not.toMatch(/camera/);
  });

  // The sentences above rest on these. When a review says less of the camera, they have to as well.
  it('is what a review says of it, under the heading that the page names', () => {
    render(
      <BodyLanguage
        counted={{ facedCameraPercent: 60, lookedAwayTimes: 4, outOfPicturePercent: 10 }}
      />,
    );
    const review = within(screen.getByRole('region', { name: 'Body language' }));

    expect(review.getByText('Faced the camera for 60% of this answer')).toBeDefined();
    expect(review.getByText('Looked away for more than three seconds, 4 times')).toBeDefined();
    expect(review.getByText('Out of the picture for 10% of this answer')).toBeDefined();
  });

  // Without the look, or with too little seen, a review counts nothing. So the page has to say both.
  it('names the three-second look, without which a review has nothing of it to say', () => {
    show();
    expect(readStep('Answer out loud')).toContain('first look into it for three seconds, momus');
    expect(readStep('Read what to change')).toContain(
      'If you looked into the camera for three seconds first, and it saw enough of your answer, you',
    );
    cleanup();

    for (const gap of ['noLookAtCamera', 'tooLittleSeen'] as const) {
      render(<BodyLanguage counted={gap} />);
      const review = screen.getByRole('region', { name: 'Body language' });
      expect(review.textContent).toMatch(/, so there is nothing to say\.$/);
      expect(review.textContent).not.toMatch(/Faced the camera|Looked away|Out of the picture/);
      cleanup();
    }
  });

  it('leaves the camera up to the person, as the consent screen does', () => {
    render(<Consent busy={false} onAgree={() => {}} onRefuse={() => {}} />);
    const camera = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Camera' });

    expect(camera.checked).toBe(false);
    expect(screen.getByText('Up to you. The interview works without it.')).toBeDefined();
  });

  it('claims to read nothing of the person from it', () => {
    show();

    expect(flatten(document.body.textContent)).not.toMatch(
      /emotion|mood|nerv|calm|honest|truthful|expression|attent|engag|smil|judg|eye contact/i,
    );
  });
});

describe('what is said of invented facts', () => {
  it('says that a number, a date and a name can become a gap, and that more can be wrong', () => {
    show();
    const heading = screen.getByRole('heading', {
      level: 3,
      name: 'Promise that every fact is yours',
    });

    expect(flatten(heading.nextElementSibling?.textContent ?? '')).toBe(
      'It leaves a gap in your better answer for a number, a date or a capitalised name that it ' +
        'does not find in what you said or noted, or in your résumé. It can miss some, and it can ' +
        'get other things wrong, so read the answer before you use it.',
    );
  });

  // The sentence above rests on these. When the check learns more, it can say more.
  it.each([
    ['a number', 'I closed 38 tickets.', 'I closed [how many?] tickets.'],
    ['a date', 'We finished in June 2020.', 'We finished in [when?].'],
    ['a capitalised name', 'I moved it to Hartwell.', 'I moved it to [who or what?].'],
    ['a number that is missed', 'I trained one engineer.', 'I trained one engineer.'],
    ['a name that is missed', 'I moved it to hartwell.', 'I moved it to hartwell.'],
    ['another thing', 'Everybody loved it.', 'Everybody loved it.'],
  ])('is what the check does with %s', (_, written, shown) => {
    const sources = readSources({
      answer: 'We sorted the calls.',
      notes: 'I look after the depot.',
    });

    expect(groundSentence(written, 'answer', sources)?.text).toBe(shown);
    expect(groundSentence(written, 'notes', sources)?.text).toBe(shown);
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

  it('says that the answer is over, for a moment before it stands still', async () => {
    show();
    const over = 'The answer is over. It took 64 seconds.';
    await pass(20_000);
    expect(readExample()).not.toContain(over);

    await pass(2_000);
    expect(readExample()).toContain(over);
    expect(findButton('Stop the example')).not.toBeNull();

    await pass(4_000);
    expect(readExample()).not.toContain(over);
    expect(findButton('Play the example')).not.toBeNull();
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

describe('a new line of the answer', () => {
  /** Tells the page that the words of the answer have a new size, as a browser does. */
  let resize: (width: number, height: number) => void = () => {};
  const watched = { count: 0 };
  const animate = vi.fn();

  beforeEach(() => {
    watched.count = 0;
    animate.mockClear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        /** Keeps what is to be told of a new size. */
        constructor(tell: (entries: { contentRect: { width: number; height: number } }[]) => void) {
          resize = (width, height) => tell([{ contentRect: { width, height } }]);
        }
        /** Counts what is watched. */
        observe(): void {
          watched.count += 1;
        }
        /** Counts what is no longer watched. */
        disconnect(): void {
          watched.count -= 1;
        }
      },
    );
    HTMLElement.prototype.animate = animate;
  });

  afterEach(() => {
    deployment.enabled = false;
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  });

  it('moves the lines above it up slowly, from where they stood', () => {
    show();
    resize(500, 160);
    resize(500, 192);

    expect(animate).toHaveBeenCalledOnce();
    const [frames, timing] = animate.mock.calls[0] ?? [];
    expect(frames).toEqual([{ transform: 'translateY(32px)' }, { transform: 'none' }]);
    expect(timing.duration).toBeGreaterThanOrEqual(500);
  });

  it('moves nothing at the start, when the window changes, or for less motion', () => {
    show();
    resize(500, 160);
    resize(400, 224);
    motion.matches = true;
    resize(400, 256);

    expect(animate).not.toHaveBeenCalled();
  });

  it('is no longer watched when the example stops or the person leaves', () => {
    const { unmount } = show();
    expect(watched.count).toBe(1);
    press('Stop the example');
    expect(watched.count).toBe(0);
    press('Play the example');
    expect(watched.count).toBe(1);
    unmount();
    expect(watched.count).toBe(0);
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

describe('the landing page with a keyboard', () => {
  beforeEach(() => {
    for (const path of [SHARED_SHEET, 'src/sample/SampleInterview.css', LANDING_SHEET]) {
      const sheet = document.createElement('style');
      sheet.textContent = readFileSync(path, 'utf8');
      document.head.append(sheet);
    }
  });

  afterEach(() => document.head.replaceChildren());

  /**
   * Lists what Tab stops at, in its order: what takes the focus by itself, and every box that a
   * person can scroll, which some browsers make a stop. No element here sets an order of its own.
   */
  function listStops(): HTMLElement[] {
    return Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter((element) => {
      const { overflowX, overflowY } = getComputedStyle(element);
      return element.tabIndex >= 0 || /auto|scroll/.test(`${overflowX} ${overflowY}`);
    });
  }

  /** Names the stops. One that is no button is given by its tag, for it has no name. */
  function nameStops(): (string | null)[] {
    return listStops().map(({ tagName, textContent }) =>
      tagName === 'BUTTON' ? textContent : tagName,
    );
  }

  it('stops at the three buttons and nowhere else, from the top of the page down', async () => {
    show();
    expect(nameStops()).toEqual(['Stop the example', 'Watch the sample', 'Start with my job post']);

    await pass(26_000);

    expect(nameStops()).toEqual(['Play the example', 'Watch the sample', 'Start with my job post']);
  });

  it('keeps every stop in the page, and the focus on it, when the replay ends', async () => {
    show();
    const stops = listStops();
    for (const stop of stops) {
      stop.focus();
      expect(document.activeElement).toBe(stop);
      await pass(26_000);
      expect(document.activeElement).toBe(stop);
      press('Play the example');
    }
    expect(stops.every(({ isConnected }) => isConnected)).toBe(true);
  });

  it('keeps every stop in the page when less motion is asked for while it plays', () => {
    show();
    const stops = listStops();

    motion.matches = true;
    act(() => motion.followers.forEach((follow) => void follow()));

    expect(findButton('Play the example')).not.toBeNull();
    expect(stops.filter(({ isConnected }) => !isConnected)).toEqual([]);
  });

  it('keeps the newest words at the foot of a box that nobody scrolls', () => {
    show();
    const box = document.querySelector('.sample-words') ?? expect.fail('there is no box');
    const { flexDirection, overflowX, overflowY } = getComputedStyle(box);

    expect([flexDirection, overflowX, overflowY]).toEqual(['column-reverse', 'hidden', 'hidden']);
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

describe('the look of the landing page', () => {
  const css = readFileSync(LANDING_SHEET, 'utf8');
  const shared = readFileSync(SHARED_SHEET, 'utf8');

  /** Lists the rules of the sheet that style something, at every depth, with the condition around each. */
  function listRules(): { rule: CSSStyleRule; condition: string }[] {
    const sheet = document.createElement('style');
    sheet.textContent = css;
    document.head.append(sheet);
    const list = (rules: CSSRuleList, condition: string): ReturnType<typeof listRules> =>
      Array.from(rules).flatMap((rule) => {
        const { cssRules, selectorText, conditionText } = rule as Partial<
          CSSStyleRule & CSSMediaRule
        >;
        if (selectorText) {
          return [{ rule: rule as CSSStyleRule, condition }];
        }
        return conditionText && cssRules ? list(cssRules, conditionText) : [];
      });
    const found = list(sheet.sheet?.cssRules ?? expect.fail('no sheet'), '');
    sheet.remove();
    return found;
  }

  /**
   * Reads a colour that every screen shares, for light and for dark.
   *
   * @param name - Its name.
   * @returns The two colours. They are the same when the sheet gives one.
   */
  function readColour(name: string): [light: string, dark: string] {
    const value =
      new RegExp(`--${name}: ([^;]+);`).exec(shared)?.[1] ?? expect.fail(`no --${name}`);
    const [light, dark = light] = value.match(/#[0-9a-f]{6}/g) ?? [];
    return [light ?? expect.fail(value), dark ?? expect.fail(value)];
  }

  /**
   * Measures how bright a colour is, as WCAG 2.2 defines relative luminance.
   *
   * @param colour - The colour, as `#rrggbb`.
   */
  function measureLight(colour: string): number {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
      const part = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  /** Measures the contrast between two colours, as WCAG 2.2 defines it. */
  function measureContrast(one: string, other: string): number {
    const [dark = 0, light = 0] = [measureLight(one), measureLight(other)].sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  }

  it.each([
    ['ink', 'paper', 4.5],
    ['muted', 'paper', 4.5],
    ['on-wall', 'wall', 4.5],
    ['on-card', 'card', 4.5],
    ['ink', 'card-back', 4.5],
    ['rule', 'paper', 3],
    ['focus', 'paper', 3],
    ['card', 'wall', 3],
    ['on-wall-muted', 'wall', 4.5],
    ['on-wall-rule', 'wall', 3],
  ])('has enough contrast between %s and %s, in light and in dark', (one, other, least) => {
    const [front, back] = [readColour(one), readColour(other)];

    expect(measureContrast(front[0], back[0])).toBeGreaterThanOrEqual(least);
    expect(measureContrast(front[1], back[1])).toBeGreaterThanOrEqual(least);
  });

  it('changes no other screen: every rule names this page', () => {
    const selectors = listRules().flatMap(({ rule }) => rule.selectorText.split(/,\s*/));

    expect(selectors.length).toBeGreaterThan(40);
    expect(selectors.filter((selector) => !/\.landing\b/.test(selector))).toEqual([]);
  });

  it('gives every button a height of 44 pixels or more, and no smaller text than 16', () => {
    const sizes = [...shared.matchAll(/:root \{[^}]*?font-size: ([\d.]+)%/g)].map(
      ([, percent]) => Number(percent) * 0.16,
    );
    const height = /\.landing button \{\s*min-height: ([\d.]+)rem/.exec(css)?.[1];
    const inRem = [...css.matchAll(/font-size: (?:clamp\()?([\d.]+)rem/g)].map(([, rem]) => rem);

    expect(css.match(/font-size: (?!clamp\([\d.]+rem|[\d.]+(?:rem|%))[^;]+;/g)).toBeNull();
    expect(sizes).toHaveLength(3);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
    expect(Number(height) * Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    expect(inRem.length).toBeGreaterThan(5);
    expect(Math.min(...inRem.map(Number))).toBeGreaterThanOrEqual(1);
  });

  it('draws the ring around the heading clear of its words, at every width', () => {
    const headings = listRules().filter(({ rule }) =>
      rule.selectorText.startsWith('.page.landing h1'),
    );
    const readRem = (value = ''): number => Number(/^(-?[\d.]+)(?:rem)?$/.exec(value)?.[1]);
    const ring = headings.find(({ rule }) => rule.selectorText.endsWith(':focus-visible'));
    const inwards = -readRem(ring?.rule.style.outlineOffset);
    const below = headings.flatMap(({ rule }) => {
      const [, value] =
        /padding(?:-block|: \S+ var\(--gap\)):? ([\d.]+(?:rem)?)\b/.exec(rule.cssText) ?? [];
      return value ? [readRem(value)] : [];
    });

    expect(inwards).toBeGreaterThan(0);
    expect(below).toHaveLength(2);
    // The ring is 3 pixels wide, which is less than 0.2rem here, and needs some room to the words.
    expect(Math.min(...below)).toBeGreaterThanOrEqual(inwards + 0.2 + 0.4);
  });

  it('gives the card its colour with a nudge on it, and a quiet one without', () => {
    const cards = listRules().filter(({ rule }) => rule.selectorText.endsWith('::before'));
    const readBack = (selector: string) =>
      cards
        .filter(({ rule }) => rule.selectorText === selector)
        .map(({ rule }) => rule.style.getPropertyValue('background'));

    expect(readBack('.landing-replay::before')).toContain('var(--card-back)');
    expect(readBack('.landing-replay:has(.nudge-line)::before')).toEqual(['var(--card)']);
  });

  it('stands still for a person who asked for less motion', () => {
    const rules = listRules();
    const moving = rules.filter(
      ({ rule, condition }) =>
        condition === '' && /(?:animation|transition):(?! none)/.test(rule.cssText),
    );
    const still = rules
      .filter(({ condition }) => condition === '(prefers-reduced-motion: reduce)')
      .filter(({ rule }) => /(?:animation|transition): none/.test(rule.cssText))
      .flatMap(({ rule }) => rule.selectorText.split(/,\s*/));

    expect(moving.length).toBeGreaterThan(1);
    expect(
      moving.map(({ rule }) => rule.selectorText).filter((one) => !still.includes(one)),
    ).toEqual([]);
  });

  it('brings one small font of its own, and three of the system stretched to its size', () => {
    const faces = shared.match(/@font-face \{[^}]+\}/g) ?? [];
    const own = faces.filter((face) => face.includes('url('));
    const file = readFileSync('src/screens/fonts/vollkorn-latin.woff2');

    expect(own).toHaveLength(1);
    expect(own[0]).toContain('url("./screens/fonts/vollkorn-latin.woff2") format("woff2")');
    expect(own[0]).toContain('font-display: swap');
    expect(file.subarray(0, 4).toString()).toBe('wOF2');
    expect(file.length).toBeLessThan(30_000);
    expect(readFileSync('src/screens/fonts/OFL.txt', 'utf8')).toContain('SIL OPEN FONT LICENSE');
    const standIns = faces.filter((face) => face.includes('local('));
    expect(standIns).toHaveLength(6);
    for (const face of standIns) {
      expect(face).toMatch(/size-adjust: .*ascent-override: .*descent-override: /s);
    }
  });
});
