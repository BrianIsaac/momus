import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import crons from '../../../convex/crons';
import { SESSION_LIFETIME_MS } from '../../../shared/interview/types';
import { App } from '../../../src/App';
import { Consent } from '../../../src/screens/Consent';
import { PATIENCE_MS } from '../../../src/session/ConnectionLine';
import { agreeTo, readConsent, withdrawConsent } from '../../../src/session/consent';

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

/** The connection to the backend. Nothing asked of it ever ends. */
const backend = vi.hoisted(() => ({ isConnected: true }));

vi.mock('convex/react', () => ({
  useQuery: () => undefined,
  useMutation: () => () => new Promise(() => {}),
  useAction: () => () => new Promise(() => {}),
  useConvexConnectionState: () => ({ isWebSocketConnected: backend.isConnected }),
}));

const NOTHING = { microphone: false, camera: false };

afterEach(() => {
  deployment.enabled = false;
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
  backend.isConnected = true;
  withdrawConsent();
});

/** Who may use momus. The screen states it, and nothing checks it. */
const AGE_LINE = 'You need to be 18 or over.';

/**
 * Everything else the consent screen says when it opens, block by block in reading order, as the
 * owner approved it. Changing a word here needs that approval first.
 */
const APPROVED = [
  'Before you start',
  'Here is where your voice, your words and your picture go.',
  'Your voice',
  'Your voice goes to AssemblyAI to be turned into text, names included.',
  "momus uses AssemblyAI's free account. On it, AssemblyAI may keep the sound and the text, use them to improve its products and train its AI on them. We cannot switch this off.",
  'Your words',
  'The text of what you say, and of what you type, paste or choose from a file other than your name and a link, a job post, notes or your résumé included, goes to an AI model hosted by Hedra. If you stop early, this model can suggest a topic from your answer for a question about the result. Hedra may train on what it is sent.',
  'Before that, momus removes names and contact details where it can find them. It does not catch every name, phone number or address, so leave out any that you would not want to share.',
  'The name you give in set-up stays in this tab. If you give a link to a job post, Firecrawl reads the page for momus.',
  "Your words may be kept on momus's own server, which Convex runs, until they are deleted. The page is served by Vercel.",
  'Your picture',
  'Your camera picture never leaves this device.',
  'Afterwards',
  "Your words are deleted from momus's server no later than about two and a quarter hours after you start. momus cannot delete what AssemblyAI and Hedra have received.",
  'momus gives no score and does not judge how you feel.',
  'What may momus use?',
  'Microphone',
  'Needed for the interview, to hear your answers.',
  'Camera',
  'Up to you. The interview works without it.',
  'Agree and continue',
  'See the sample instead',
];

/** What it adds after the microphone's hint when somebody agrees without the microphone. */
const NOT_TICKED = 'Tick the microphone to go on, or see the sample instead.';

/**
 * Lists what a person reads on the screen.
 *
 * @returns The text of each block that has any, in reading order.
 */
function readScreen(): string[] {
  const main = screen.getByRole('main');
  const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  const read: string[] = [];
  while (texts.nextNode()) {
    read.push(texts.currentNode.textContent ?? '');
  }
  return read;
}

/**
 * Draws the screen, without a backend above it.
 *
 * @param props.busy - Whether the session is being started.
 * @returns What it calls, its controls, and `start`, which draws it again as it is while the
 *   session is being started.
 */
function draw({ busy = false }: { busy?: boolean } = {}) {
  const onAgree = vi.fn();
  const onRefuse = vi.fn();
  const { rerender } = render(<Consent busy={busy} onAgree={onAgree} onRefuse={onRefuse} />);
  return {
    start: () => rerender(<Consent busy onAgree={onAgree} onRefuse={onRefuse} />),
    onAgree,
    onRefuse,
    microphone: screen.getByRole<HTMLInputElement>('checkbox', { name: 'Microphone' }),
    camera: screen.getByRole<HTMLInputElement>('checkbox', { name: 'Camera' }),
    agree: screen.getByRole('button', { name: 'Agree and continue' }),
    refuse: screen.getByRole('button', { name: 'See the sample instead' }),
  };
}

describe('what the consent screen says', () => {
  it.each([
    ['who hears the voice', /Your voice goes to AssemblyAI to be turned into text/],
    [
      'what the free account allows',
      /free account\. On it, AssemblyAI may keep the sound and the text, use them to improve its products and train its AI on them\. We cannot switch this off/,
    ],
    [
      'who reads the text',
      /The text of what you say, and of what you type, paste or choose from a file other than your name and a link, a job post, notes or your résumé included, goes to an AI model hosted by Hedra\. If you stop early, this model can suggest a topic from your answer for a question about the result\. Hedra may train on what it is sent/,
    ],
    [
      'what the model can suggest if you stop early',
      /If you stop early, this model can suggest a topic from your answer for a question about the result\./,
    ],
    [
      'that not everything is caught',
      /removes names and contact details where it can find them\. It does not catch every name, phone number or address, so leave out/,
    ],
    ['that the picture stays', /camera picture.*never leaves this device/i],
    [
      'who may keep the words meanwhile',
      /Your words may be kept on momus's own server, which Convex runs, until they are deleted\./,
    ],
    ['who reads a link', /If you give a link to a job post, Firecrawl reads the page for momus\./],
    ['what is never sent', /The name you give in set-up stays in this tab\./],
    ['who serves the page', /The page is served by Vercel\./],
    ['that there is no score', /momus gives no score and does not judge how you feel/],
    ['what cannot be deleted', /cannot delete what AssemblyAI and Hedra have received/],
  ])('says %s', (_what, words) => {
    draw();

    expect(screen.getByRole('main').textContent).toMatch(words);
  });
});

describe('who the consent screen says may use momus', () => {
  it('is said once, under the heading, before where things go and before anything is agreed to', () => {
    const { microphone, camera, agree } = draw();

    const said = screen.getByRole('main').textContent.split(AGE_LINE);
    expect(said).toHaveLength(2);
    expect(readScreen().slice(0, 3)).toEqual([APPROVED[0], AGE_LINE, APPROVED[1]]);
    const line = screen.getByText(AGE_LINE);
    for (const control of [microphone, camera, agree]) {
      const position = line.compareDocumentPosition(control);
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('is not asked: the only things to fill in are the microphone and the camera', () => {
    const { microphone, camera, agree, refuse } = draw();

    const controls = screen.getByRole('main').querySelectorAll('input, select, textarea, button');

    expect([...controls]).toEqual([microphone, camera, agree, refuse]);
  });
});

describe('the approved sentences of the consent screen', () => {
  it('are all there, word for word and in order, with nothing added but the age line', () => {
    draw();

    expect(readScreen().filter((text) => text !== AGE_LINE)).toEqual(APPROVED);
  });

  it('are joined by one more beside the microphone when it is needed', () => {
    const { agree } = draw();
    const hint = APPROVED.indexOf('Needed for the interview, to hear your answers.');

    fireEvent.click(agree);

    expect(readScreen().filter((text) => text !== AGE_LINE)).toEqual(
      APPROVED.toSpliced(hint + 1, 0, NOT_TICKED),
    );
  });
});

/** All that it says when it opens, the age line in its place. */
const OPENING = APPROVED.toSpliced(1, 0, AGE_LINE);

/** All that it says once somebody has agreed without the microphone and not ticked it since. */
const ASKED = OPENING.toSpliced(
  OPENING.indexOf('Needed for the interview, to hear your answers.') + 1,
  0,
  NOT_TICKED,
);

describe.each<[string, ('microphone' | 'camera')[], string[]]>([
  ['neither box ticked', [], ASKED],
  ['the microphone ticked', ['microphone'], OPENING],
  ['the camera ticked', ['camera'], ASKED],
  ['both boxes ticked', ['microphone', 'camera'], OPENING],
])('all that the consent screen says with %s', (_ticked, boxes, onceAsked) => {
  it('is what it says when it opens', () => {
    const drawn = draw();
    for (const box of boxes) fireEvent.click(drawn[box]);

    expect(boxes.filter((box) => drawn[box].checked)).toEqual(boxes);
    expect(readScreen()).toEqual(OPENING);
  });

  it('is the same while a session is starting', () => {
    const drawn = draw();
    for (const box of boxes) fireEvent.click(drawn[box]);
    if (boxes.includes('microphone')) {
      fireEvent.click(drawn.agree);
      expect(readScreen()).toEqual(OPENING);
    }
    drawn.start();

    expect(drawn.agree).toHaveProperty('disabled', true);
    expect(readScreen()).toEqual(OPENING);
  });

  it('has one sentence more only if the microphone was asked for and is not ticked', () => {
    const drawn = draw();
    fireEvent.click(drawn.agree);
    for (const box of boxes) fireEvent.click(drawn[box]);
    expect(readScreen()).toEqual(onceAsked);

    fireEvent.click(drawn.agree);
    expect(readScreen()).toEqual(onceAsked);
  });

  it('is the same while a session is starting after the microphone was asked for', () => {
    const drawn = draw();
    fireEvent.click(drawn.agree);
    for (const box of boxes) fireEvent.click(drawn[box]);
    fireEvent.click(drawn.agree);
    drawn.start();

    expect(drawn.agree).toHaveProperty('disabled', true);
    expect(readScreen()).toEqual(onceAsked);
  });
});

/** The one sentence it adds while "Agree and continue" waits for a connection, approved by itself. */
const NO_CONNECTION =
  'momus has no connection at the moment. It keeps trying, so leave this tab open.';

describe('all that the consent screen says when there is no connection', () => {
  /** Lets time pass, long enough for the page to look at the connection. */
  const wait = () => act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS));

  /**
   * Opens the screen as the page does, ticks the microphone and lets time pass.
   *
   * @returns The button that agrees.
   */
  const open = async (): Promise<HTMLElement> => {
    vi.useFakeTimers();
    render(<App problem={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start with my job post' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
    await wait();
    return screen.getByRole('button', { name: 'Agree and continue' });
  };

  it('is one sentence more at its end, while "Agree and continue" can do nothing', async () => {
    backend.isConnected = false;
    const agree = await open();
    expect(agree).toHaveProperty('disabled', false);
    expect(readScreen()).toEqual(OPENING);

    fireEvent.click(agree);
    await wait();

    expect(agree).toHaveProperty('disabled', true);
    expect(readScreen()).toEqual([...OPENING, NO_CONNECTION]);
    expect(screen.getByRole('status').textContent).toBe(NO_CONNECTION);
  });

  it('is nothing more while there is one, however long the session takes to start', async () => {
    const agree = await open();
    fireEvent.click(agree);
    await wait();

    expect(agree).toHaveProperty('disabled', true);
    expect(readScreen()).toEqual(OPENING);
  });
});

describe('when the consent screen says things are deleted', () => {
  it('gives the latest time that the backend allows, which deleting sooner keeps true', () => {
    const hours = SESSION_LIFETIME_MS / (60 * 60 * 1000);
    const { schedule } = crons.crons['delete expired sessions'] ?? {};
    draw();

    const said = screen.getByRole('main').textContent;

    expect([hours, schedule]).toEqual([2, { type: 'interval', minutes: 15 }]);
    expect(said).toContain(
      "Your words are deleted from momus's server no later than about two and a quarter hours after you start.",
    );
    expect(said).not.toMatch(/Everything momus keeps|when you finish/);
  });
});

describe('Consent', () => {
  it('asks for microphone and camera separately, with neither ticked', () => {
    const { microphone, camera } = draw();

    expect([microphone.checked, camera.checked]).toEqual([false, false]);
    fireEvent.click(camera);
    expect([microphone.checked, camera.checked]).toEqual([false, true]);
  });

  it('records nothing while the boxes are only being ticked', () => {
    const { microphone, camera } = draw();
    fireEvent.click(microphone);
    fireEvent.click(camera);

    expect(readConsent()).toEqual(NOTHING);
  });

  it('goes on without the camera', () => {
    const { microphone, agree, onAgree } = draw();
    fireEvent.click(microphone);
    onAgree.mockImplementation(() => {
      expect(readConsent()).toEqual({ microphone: true, camera: false });
    });

    fireEvent.click(agree);

    expect(onAgree).toHaveBeenCalledOnce();
  });

  it('records both when both are ticked', () => {
    const { microphone, camera, agree } = draw();
    fireEvent.click(microphone);
    fireEvent.click(camera);

    fireEvent.click(agree);

    expect(readConsent()).toEqual({ microphone: true, camera: true });
  });

  it('does not go on without the microphone, and says why beside it', () => {
    const { microphone, camera, agree, onAgree } = draw();
    fireEvent.click(camera);

    fireEvent.click(agree);

    expect(onAgree).not.toHaveBeenCalled();
    expect(readConsent()).toEqual(NOTHING);
    expect(document.activeElement).toBe(microphone);
    const problem = screen.getByRole('alert').textContent;
    expect(problem).toMatch(/^Tick the microphone to go on/);
    const described = microphone.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(problem);

    fireEvent.click(microphone);
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('leads elsewhere when refused, and records a no to both', () => {
    const { microphone, camera, refuse, onAgree, onRefuse } = draw();
    fireEvent.click(microphone);
    fireEvent.click(camera);

    fireEvent.click(refuse);

    expect(onRefuse).toHaveBeenCalledOnce();
    expect(onAgree).not.toHaveBeenCalled();
    expect(readConsent()).toEqual(NOTHING);
  });

  it('takes back an agreement that is refused while the session is being started', () => {
    agreeTo({ microphone: true, camera: true });
    const { rerender } = render(<Consent busy={false} onAgree={vi.fn()} onRefuse={vi.fn()} />);
    agreeTo({ microphone: true, camera: true });
    rerender(<Consent busy onAgree={vi.fn()} onRefuse={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'See the sample instead' }));

    expect(readConsent()).toEqual(NOTHING);
  });

  it('forgets an earlier agreement when it asks again', () => {
    agreeTo({ microphone: true, camera: true });
    draw();

    expect(readConsent()).toEqual(NOTHING);
  });

  it('starts one session at a time, and can be refused at any moment', () => {
    const { microphone, agree, refuse } = draw({ busy: true });

    expect(agree).toHaveProperty('disabled', true);
    expect(microphone.matches(':disabled')).toBe(true);
    expect(refuse).toHaveProperty('disabled', false);
  });
});

describe('optional camera reminders', () => {
  it.each([false, true])('asks separately and remembers only an explicit yes (%s)', (wanted) => {
    deployment.enabled = true;
    const { microphone, camera, agree } = draw();
    const reminder = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Remind me about the camera while I answer.',
      description: 'This can take one of your two reminders, even if no camera tip appears.',
    });
    expect(
      screen.getByText(
        'Up to you. You can use the camera for your review alone. The interview works without it.',
      ),
    ).toBeDefined();
    expect(reminder.checked).toBe(false);
    expect(reminder.disabled).toBe(true);
    fireEvent.click(microphone);
    fireEvent.click(camera);
    fireEvent.click(reminder);
    expect(reminder.checked).toBe(true);
    fireEvent.click(camera);
    fireEvent.click(camera);
    expect(reminder.checked).toBe(false);
    if (wanted) fireEvent.click(reminder);
    fireEvent.click(agree);
    expect(readConsent().cameraReminders === true).toBe(wanted);
    withdrawConsent();
    expect(readConsent().cameraReminders).toBeUndefined();
  });
});
