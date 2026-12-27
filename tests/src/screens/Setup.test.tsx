import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type FunctionReference, getFunctionName } from 'convex/server';
import { convexTest, type TestConvex } from 'convex-test';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import schema from '../../../convex/schema';
import type { Price, Service } from '../../../shared/spend/prices';
import { LONGEST_WRITING_MS, readOwnName, Setup } from '../../../src/screens/Setup';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { useSession } from '../../../src/session/useSession';
import { modules } from '../../convex/modules';
import { hedraBody, jobPost, namesOf, replyText } from '../../fixtures/jobPosts/load';
import { leftOf } from '../../fixtures/jobPosts/offSubject';

/** A backend in memory that runs the real functions of `convex/`, and all it was asked. */
const fake = vi.hoisted(() => ({
  backend: undefined as unknown,
  asked: [] as string[],
  /** The queries that are not answered: all of them without a connection, or one by its name. */
  silent: '' as '' | 'all' | 'sessions:get',
  /** Whether `pass` is what lets time go on, and draws the page again after what happens in it. */
  isClocked: false,
  /** How many queries are being answered. */
  running: 0,
  followers: new Set<() => Promise<void>>(),
}));

vi.mock('convex/react', () => {
  const update = (work: () => Promise<void>) => (fake.isClocked ? work() : act(work));
  /** Runs one function of the backend, then asks every open query again, as Convex does. */
  const call = (kind: 'action' | 'mutation', of: never) => async (args: never) => {
    fake.asked.push(JSON.stringify(args));
    try {
      return await (backend()[kind] as (of: never, args: never) => Promise<unknown>)(of, args);
    } finally {
      await update(async () => void (await Promise.all([...fake.followers].map((ask) => ask()))));
    }
  };
  return {
    useAction: (of: never) => call('action', of),
    useMutation: (of: never) => call('mutation', of),
    useQuery: (query: FunctionReference<'query'>, args: Record<string, unknown> | 'skip') => {
      const [last, setLast] = useState<{ key: string; reply: unknown }>();
      const key = JSON.stringify(args);
      const latest = useRef(query);
      useEffect(() => {
        if (key === '"skip"') {
          return;
        }
        const ask = async () => {
          if (fake.silent === 'all' || fake.silent === getFunctionName(latest.current)) {
            return;
          }
          fake.running += 1;
          try {
            const reply = await backend().query(latest.current, JSON.parse(key));
            await update(async () => {
              // Once a query is dropped, its reply comes to nobody.
              if (fake.followers.has(ask)) {
                setLast({ key, reply });
              }
            });
          } finally {
            fake.running -= 1;
          }
        };
        fake.followers.add(ask);
        void ask();
        return () => {
          fake.followers.delete(ask);
          setLast(undefined);
        };
        // A reference to a function is a new object each time it is read, so it is no sign of a change.
      }, [key]);
      return last?.key === key ? last.reply : undefined;
    },
  };
});

/** Made-up prices, so that these tests hold whatever the real ones become. */
vi.mock('../../../shared/spend/prices', async (importOriginal) => {
  const text: Price = {
    rates: { inputToken: { micros: 1, per: 1 }, outputToken: { micros: 1, per: 1 } },
    model: 'a-model',
    source: { page: 'https://example.com/pricing', readOn: '2026-12-25' },
  };
  const original = await importOriginal<{ PRICES: Record<Service, Price | null> }>();
  return { ...original, PRICES: { ...original.PRICES, hedra_questions: text } };
});

const FIXTURE = jobPost('01-data-engineer');
const LINK = 'https://jobs.example.com/data-engineer';
const send = vi.fn<typeof fetch>();
/** How the page runs an action, whichever it is. */
type Run = (of: never, args: never) => Promise<unknown>;
/** What the client of Convex says of a request whose connection went. */
const CUT_OFF =
  '[CONVEX A(prepare:writeQuestions)] Connection lost while action was in flight\n  Called by client';

/** Gives the backend of the running test. */
function backend(): TestConvex<typeof schema> {
  return fake.backend as TestConvex<typeof schema>;
}

/** Shows the setup screen for the session of this tab, and what went wrong, as the app does. */
function Screen(): ReactElement {
  const session = useSession();
  return (
    <>
      {session.status.name === 'open' ? (
        <Setup secret={session.status.secret} view={session.status.view} session={session} />
      ) : (
        <p>{session.status.name}</p>
      )}
      <div role="alert">{session.failure}</div>
      {session.busy && <p>busy</p>}
    </>
  );
}

/**
 * Starts a session in this tab and opens its setup screen.
 *
 * @returns The secret of the session.
 */
async function open(): Promise<string> {
  const secret = await backend().action(api.sessions.start, { microphone: true });
  sessionStorage.setItem('momus.secret', secret);
  render(<Screen />);
  await screen.findByRole('heading', { name: 'Set-up' });
  return secret;
}

/**
 * Fills in a field.
 *
 * @param label - Its label.
 * @param value - What is typed.
 */
function fill(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Presses the button that asks for the questions, and waits until all is done. */
async function submit(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));
  // The first time, the files of the backend are loaded within this wait, which can take over a second.
  await vi.waitFor(
    () => {
      for (const button of screen.getAllByRole('button')) {
        expect(button).toHaveProperty('disabled', false);
      }
    },
    { timeout: 4_000 },
  );
}

/** Time that passes outside of the made-up clock, for what the backend does in threads of its own. */
const waitForReal = globalThis.setTimeout;

/**
 * Lets time pass on the made-up clock, and everything that follows from it.
 *
 * @param ms - How long.
 */
async function pass(ms = 0): Promise<void> {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  // Convex tells the page of every change by itself.
  for (const ask of fake.followers) {
    void ask();
  }
  // The page is drawn at the end of each `act`, and only then asks for what it needs next.
  for (let quiet = 0; quiet < 3; quiet = fake.running > 0 ? 0 : quiet + 1) {
    await act(async () => {
      await new Promise((resolve) => waitForReal(resolve, 1));
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

/**
 * Lets the work that is under way go on until something is so, with the made-up clock standing still.
 *
 * @param check - Throws as long as it is not.
 */
async function settle(check: () => void): Promise<void> {
  for (let tries = 500; ; tries--) {
    await pass();
    try {
      check();
      return;
    } catch (error) {
      if (tries === 0) {
        throw error;
      }
    }
  }
}

/**
 * Waits for the backend, which gets on with nothing while the made-up clock stands still.
 *
 * @param work - What it was asked to do.
 */
async function finish<T>(work: Promise<T>): Promise<T> {
  let isDone = false;
  const done = (): void => {
    isDone = true;
  };
  work.then(done, done);
  await settle(() => expect(isDone).toBe(true));
  return await work;
}

/**
 * Presses the button that asks for the questions, and has the connection go before the page hears of
 * them: it is told that the request was cut off, as the client of Convex does once it is back.
 *
 * @param reaches - What the request does in the backend: it never gets there, or runs on there.
 */
async function submitAndCut(reaches: 'nothing' | 'backend'): Promise<void> {
  const run = backend().action as Run;
  vi.spyOn(backend(), 'action').mockImplementationOnce((async (of: never, args: never) => {
    if (reaches === 'backend') {
      void run(of, args).catch(() => {});
    }
    throw new Error(CUT_OFF);
  }) as Run as never);
  fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));
  await pass();
}

/** Holds that the page waits for the questions, and offers nothing meanwhile. */
function expectWaiting(): void {
  expect(screen.getByRole('status').textContent).toBe('Writing the questions.');
  expect(screen.getByRole('alert').textContent).toBe('');
  expect(screen.getByText('busy')).toBeDefined();
  expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
    'Choose a file',
    'Write my questions',
  ]);
  expect(screen.getByRole('button', { name: 'Write my questions' })).toHaveProperty(
    'disabled',
    true,
  );
}

/**
 * Lets Firecrawl reply with a page, and Hedra with the questions of the first fixture.
 *
 * @param status - The status of the page.
 */
function openPage(status = 200): void {
  vi.stubEnv('FIRECRAWL_API_KEY', 'YOUR_KEY_HERE');
  send.mockImplementationOnce(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: { markdown: FIXTURE.post, metadata: { url: LINK, statusCode: status } },
        }),
      ),
  );
}

beforeEach(() => {
  sessionStorage.clear();
  fake.followers.clear();
  fake.asked = [];
  fake.silent = '';
  fake.isClocked = false;
  fake.running = 0;
  fake.backend = convexTest(schema, modules);
  vi.stubEnv('DAILY_SPEND_CAP_CENTS', '100');
  vi.stubEnv('HEDRA_API_KEY', 'YOUR_KEY_HERE');
  vi.stubEnv('HEDRA_TEXT_MODEL', 'a-model');
  vi.stubEnv('FIRECRAWL_API_KEY', '');
  send.mockReset().mockImplementation(async () => new Response(hedraBody(replyText(FIXTURE))));
  vi.stubGlobal('fetch', send);
  agreeTo({ microphone: true, camera: false });
});

afterEach(async () => {
  cleanup();
  withdrawConsent();
  if (vi.isFakeTimers()) {
    // What the backend had planned on the made-up clock would hold up the backend of the next test.
    await pass(1000);
    vi.useRealTimers();
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Setup', () => {
  it.each(namesOf('0'))(
    'shows the questions of %s, each with the line that prompted it',
    async (name) => {
      const { company, round, post, notes, kept } = jobPost(name);
      send.mockImplementation(async () => new Response(hedraBody(replyText(jobPost(name)))));
      await open();
      fill('Text of the job post', post);
      fill('Company, if you like', company);
      fill('Round', round);
      fill('Notes on your work', notes);

      await submit();

      await screen.findByText('Step 2 of 2');
      const items = await screen.findAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toEqual(
        kept.map(({ text, because }) => `${text}From the post: ${because}`),
      );
    },
  );

  it.each(namesOf('steer'))(
    'shows of %s the questions that quote the post, or none',
    async (name) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { post, notes } = jobPost(name);
      const left = leftOf(name);
      send.mockImplementation(async () => new Response(hedraBody(replyText(jobPost(name)))));
      await open();
      fill('Text of the job post', post);
      fill('Notes on your work', notes);

      await submit();

      for (const { text } of left) {
        await screen.findByText(text);
      }
      expect(screen.queryAllByRole('listitem').map((item) => item.textContent)).toEqual(
        left.map(({ text, because }) => `${text}From the post: ${because}`),
      );
      expect(screen.getByRole('alert').textContent).toBe(
        left.length > 0
          ? ''
          : 'momus could not write the questions, and this interview has no try left. ' +
              'Press Start again. What you filled in stays in this tab.',
      );
    },
  );

  it.each([
    [
      'report to our manager\nKwabena and own the data pipelines',
      'report to our manager Kwabena and own the data pipelines',
      'report to our manager [name] and own the data pipelines',
    ],
    ['ring us on 9123\n4567', 'ring us on 9123 4567', 'ring us on [contact]'],
  ])(
    'shows what is stored, and no quote that redaction changes: "%s"',
    async (lines, quote, kept) => {
      const readStored = async () =>
        (await backend().run((ctx) => ctx.db.query('questions').collect())).map(
          ({ text, because }) => `${text}From the post: ${because}`,
        );
      const readShown = async () =>
        (await screen.findAllByRole('listitem')).map((item) => item.textContent);
      const good = 'You will plan the shifts of two warehouses every week.';
      const questions = [quote, good].map((because, index) => ({
        text: `How would you do part ${index + 1} of that?`,
        asks: [],
        because,
      }));
      send.mockImplementation(async () => new Response(hedraBody(JSON.stringify({ questions }))));
      await open();
      fill('Text of the job post', `${good}\n${lines}\n${FIXTURE.post}`);
      await submit();

      // The question goes with a quote that puts a name or a number together again.
      expect(await readShown()).toEqual([`How would you do part 2 of that?From the post: ${good}`]);
      expect(await readShown()).toEqual(await readStored());
      cleanup();

      // Whatever comes to the write, the screen shows it as it was stored.
      fake.backend = convexTest(schema, modules);
      await open();
      await act(async () => {
        const session = await backend().run(
          async (ctx) => (await ctx.db.query('sessions').first())?._id,
        );
        await backend().mutation(internal.questions.write, {
          session: session ?? expect.fail('there is no session'),
          questions: questions.slice(0, 1),
        });
        await Promise.all([...fake.followers].map((ask) => ask()));
      });

      expect(await readShown()).toEqual([`How would you do part 1 of that?From the post: ${kept}`]);
      expect(await readShown()).toEqual(await readStored());
    },
  );

  it('says to paste the text when a link cannot be read, and opens the field for it', async () => {
    openPage(404);
    await open();
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);

    await submit();

    expect(screen.getByRole('alert').textContent).toBe(
      'momus could not read that page. Paste the text instead.',
    );
    fill('Text of the job post', FIXTURE.post);
    await submit();
    await screen.findByText('Step 2 of 2');
  });

  it.each([
    ['the connection drops while a link is read', new Error('Connection lost')],
    ['no key for reading links is set', null],
  ])('says to paste the text when %s', async (_when, error) => {
    await open();
    if (error) {
      vi.spyOn(backend(), 'action').mockRejectedValueOnce(error);
    }
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);

    await submit();

    expect(screen.getByRole('alert').textContent).toBe(
      'momus could not read that page. Paste the text instead.',
    );
    expect(screen.getByLabelText('Text of the job post')).toBeDefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('says that the one try is used when a second link is given after a page that failed', async () => {
    openPage(404);
    await open();
    for (const sentence of [
      'momus could not read that page. Paste the text instead.',
      'This interview has had its one try at a link. Paste the text instead.',
    ]) {
      fireEvent.click(screen.getByLabelText('Give a link to it'));
      fill('Link to the job post', LINK);
      await submit();
      expect(screen.getByRole('alert').textContent).toBe(sentence);
    }
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('writes the questions from the page a link leads to', async () => {
    openPage();
    await open();
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);

    await submit();

    await screen.findByText('Step 2 of 2');
    expect(await screen.findAllByRole('listitem')).toHaveLength(6);
  });

  it('keeps the text of a page when the questions fail, so that it is not read twice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openPage();
    send.mockImplementationOnce(async () => new Response('{}', { status: 503 }));
    await open();
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);
    await submit();
    expect(screen.getByRole('alert').textContent).toContain('momus could not write the questions.');
    expect(screen.getByLabelText('Text of the job post')).toHaveProperty(
      'value',
      expect.stringContaining('Own the pipelines'),
    );

    await submit();

    await screen.findByText('Step 2 of 2');
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('sends the name of the person nowhere, and takes it out of all they pasted', async () => {
    const secret = await open();
    fill('Your name', 'Quillon Vark');
    fill('Text of the job post', `${FIXTURE.post}\nQuillon would fit.`);
    fill('Company, if you like', 'Vark Parcels');
    fill('Notes on your work', 'Quillon Vark led it.');
    fill('Your résumé', 'QUILLON VARK\nkwabs.studio\nExperience\nVark led two depots.');

    await submit();

    await screen.findByText('Step 2 of 2');
    expect(fake.asked.join('\n')).toContain('[name] would fit.');
    expect(JSON.parse(fake.asked.at(-1) ?? '')).toMatchObject({
      resume: '[name]\n[contact]\nExperience\n[name] led two depots.',
    });
    expect(fake.asked.join('\n')).not.toMatch(/Quillon|Vark/i);
    expect(JSON.stringify(send.mock.calls)).toContain('led two depots.');
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/Quillon|Vark|kwabs/i);
    expect(readOwnName(secret)).toBe('Quillon Vark');
    expect(readOwnName('another secret')).toBe('');
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain('Quillon');
  });

  it('takes the name of the person out of a page as well, and sends the link nowhere else', async () => {
    openPage();
    await open();
    fill('Your name', 'Fernhollow');
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);

    await submit();

    const [toFirecrawl, toHedra] = send.mock.calls.map(([, init]) => String(init?.body));
    expect(toFirecrawl).toContain(LINK);
    expect(toHedra).not.toMatch(/jobs\.example\.com|Fernhollow/);
    expect(toHedra).toContain('Data Engineer, [name] Logistics');
  });

  it('says what it is doing', async () => {
    let reply: (response: Response) => void = () => {};
    send.mockReturnValue(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    await open();
    fill('Text of the job post', FIXTURE.post);
    expect(screen.getByRole('status').textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));

    await vi.waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('Writing the questions.'),
    );
    expect(screen.getByRole('button', { name: 'Write my questions' })).toHaveProperty(
      'disabled',
      true,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    await act(async () => reply(new Response(hedraBody(replyText(FIXTURE)))));
    await screen.findByText('Step 2 of 2');
  });

  it('moves the focus to the heading once the questions are there', async () => {
    await open();
    fill('Text of the job post', FIXTURE.post);

    await submit();

    await screen.findByText('Step 2 of 2');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Set-up' }));
  });

  it('opens the first question', async () => {
    const secret = await open();
    fill('Text of the job post', FIXTURE.post);
    await submit();

    fireEvent.click(await screen.findByRole('button', { name: 'Start the interview' }));

    await vi.waitFor(async () =>
      expect((await backend().query(api.sessions.get, { secret }))?.state).toEqual({
        stage: 'live',
        question: 0,
        step: 'asking',
      }),
    );
  });

  it('lets nothing be pressed twice while the interview is being opened', async () => {
    await open();
    fill('Text of the job post', FIXTURE.post);
    await submit();
    const button = await screen.findByRole('button', { name: 'Start the interview' });
    expect(button).toHaveProperty('disabled', false);

    fireEvent.click(button);

    expect(button).toHaveProperty('disabled', true);
    await vi.waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Start the interview' })).toBeNull(),
    );
  });

  it('offers a new start only after something went wrong, and leaves nothing behind', async () => {
    vi.stubEnv('HEDRA_API_KEY', '');
    await open();
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
    fill('Text of the job post', FIXTURE.post);
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(
      'momus cannot use one of its services at the moment. Try again later.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));

    await screen.findByText('none');
    expect(await backend().run((ctx) => ctx.db.query('sessions').collect())).toEqual([]);
  });

  it('keeps all that was filled in for a new start, and in memory alone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    send.mockImplementation(async () => new Response(hedraBody('No.')));
    const given = {
      'Text of the job post': FIXTURE.post,
      'Company, if you like': 'Fernhollow',
      Round: 'final',
      'Your name': 'Quillon Vark',
      'Notes on your work': 'I led it.',
      'Your résumé': 'Planner at Fernhollow',
    };
    const first = await open();
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);
    fireEvent.click(screen.getByLabelText('Paste the job post'));
    for (const [label, value] of Object.entries(given)) {
      fill(label, value);
    }
    await submit();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    await screen.findByText('none');
    expect(readOwnName(first)).toBe('');
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).toBe('{}');
    expect(window.location.href).not.toMatch(/Fernhollow|Quillon/);
    cleanup();
    fake.asked = [];

    await open();

    for (const [label, value] of Object.entries(given)) {
      expect(screen.getByLabelText(label)).toHaveProperty('value', value);
    }
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    expect(screen.getByLabelText('Link to the job post')).toHaveProperty('value', LINK);
    fireEvent.click(screen.getByLabelText('Paste the job post'));
    expect(fake.asked).toEqual([]);
    send.mockImplementation(async () => new Response(hedraBody(replyText(FIXTURE))));
    await submit();
    await screen.findByText('Step 2 of 2');
    cleanup();
    await open();
    expect(screen.getByLabelText('Text of the job post')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Your name')).toHaveProperty('value', '');
  });

  it('fills a new form with what was kept at the last "Start again", not with what was typed since', async () => {
    vi.stubEnv('HEDRA_API_KEY', '');
    await open();
    fill('Text of the job post', FIXTURE.post);
    fill('Notes on your work', 'The first notes.');
    await submit();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    await screen.findByText('none');
    cleanup();
    await open();
    fill('Notes on your work', 'The second notes.');
    cleanup();

    await open();

    expect(screen.getByLabelText('Notes on your work')).toHaveProperty('value', 'The first notes.');
  });

  it('still reads a link when no try at the questions is left', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    send.mockImplementation(async () => new Response(hedraBody('No.')));
    await open();
    fill('Text of the job post', FIXTURE.post);
    await submit();
    expect(send).toHaveBeenCalledTimes(2);
    openPage();
    fireEvent.click(screen.getByLabelText('Give a link to it'));
    fill('Link to the job post', LINK);

    await submit();

    expect(send).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('alert').textContent).toBe(
      'This interview has no try left. Press Start again. What you filled in stays in this tab.',
    );
  });

  it('sends nothing after a reload until the person has agreed again', async () => {
    withdrawConsent();
    await open();

    const main = within(screen.getByRole('main'));
    expect(main.queryByLabelText('Text of the job post')).toBeNull();
    expect(main.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Start again',
    ]);
    fireEvent.click(main.getByRole('button', { name: 'Start again' }));

    await screen.findByText('none');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('questions whose request was cut off', () => {
  const FAILED = 'Something went wrong. Try again.';

  beforeEach(() => {
    vi.useFakeTimers();
    fake.isClocked = true;
    fake.backend = convexTest(schema, modules);
  });

  /** Opens the set-up with a job post in it. */
  const openFilled = async (): Promise<void> => {
    const starting = backend().action(api.sessions.start, { microphone: true });
    sessionStorage.setItem('momus.secret', await finish(starting));
    render(<Screen />);
    await settle(() => expect(screen.getByRole('heading', { name: 'Set-up' })).toBeDefined());
    fill('Text of the job post', FIXTURE.post);
  };

  it('are waited for, as long as the backend can take, with nothing said to have failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const replyLate = (text: string) => () =>
      new Promise<Response>((resolve) => {
        setTimeout(() => resolve(new Response(hedraBody(text))), 29_900);
      });
    // Both tries of the backend, each at the end of its 30 seconds.
    send
      .mockImplementationOnce(replyLate('No.'))
      .mockImplementationOnce(replyLate(replyText(FIXTURE)));
    await openFilled();
    await submitAndCut('backend');
    await settle(() => expect(send).toHaveBeenCalledTimes(1));
    expectWaiting();
    await pass(29_900);
    await settle(() => expect(send).toHaveBeenCalledTimes(2));
    await pass(29_800);
    expectWaiting();

    await pass(100);

    await settle(() => expect(screen.getByText('Your questions are ready.')).toBeDefined());
    expect(screen.getByRole('alert').textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Start the interview' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('are said to have failed once the backend can no longer be writing them', async () => {
    await openFilled();
    await submitAndCut('nothing');
    await pass(LONGEST_WRITING_MS - 1);
    expectWaiting();

    await pass(1);

    await settle(() => expect(screen.getByRole('alert').textContent).toBe(FAILED));
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Start again' })).toHaveProperty('disabled', false);
    // They are not asked for a second time by themselves, which could be paid for twice.
    expect(send).not.toHaveBeenCalled();

    // The next request is waited for as long as the first.
    await submitAndCut('nothing');
    await pass(LONGEST_WRITING_MS - 1);
    expectWaiting();
    await pass(1);
    await settle(() => expect(screen.getByRole('alert').textContent).toBe(FAILED));

    fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));
    await settle(() => expect(screen.getByText('Step 2 of 2')).toBeDefined());
  });

  it('are waited for without an end while there is no connection to ask', async () => {
    await openFilled();
    await submitAndCut('nothing');
    fake.silent = 'all';
    await pass(10 * LONGEST_WRITING_MS);
    expectWaiting();

    fake.silent = '';

    await settle(() => expect(screen.getByRole('alert').textContent).toBe(FAILED));
  });

  it('are shown when they were written while there was no connection, and never said to have failed', async () => {
    await openFilled();
    fake.silent = 'all';
    await submitAndCut('backend');
    await settle(() => expect(send).toHaveBeenCalledTimes(1));
    await pass(10 * LONGEST_WRITING_MS);
    expectWaiting();

    // The backend says that it has them, a moment before it says that the session is ready.
    fake.silent = 'sessions:get';
    await pass();
    expectWaiting();
    fake.silent = '';

    await settle(() => expect(screen.getByText('Your questions are ready.')).toBeDefined());
    expect(screen.queryByText('busy')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('are waited for by nobody once the session is gone', async () => {
    await openFilled();
    await submitAndCut('nothing');
    expectWaiting();
    const deleting = backend().run(async (ctx) => {
      for (const { _id } of await ctx.db.query('sessions').collect()) {
        await ctx.db.delete(_id);
      }
    });
    await finish(deleting);

    await settle(() => expect(screen.getByText('gone')).toBeDefined());
    expect(screen.queryByText('busy')).toBeNull();
  });

  it('are not waited for when they came before the page heard that the request was cut off', async () => {
    await openFilled();
    let cut = (): void => {};
    const run = backend().action as Run;
    vi.spyOn(backend(), 'action').mockImplementationOnce((async (of: never, args: never) => {
      await run(of, args);
      await new Promise<void>((resolve) => {
        cut = resolve;
      });
      throw new Error(CUT_OFF);
    }) as Run as never);
    fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));
    await settle(() => expect(screen.getByText('Your questions are ready.')).toBeDefined());
    expect(screen.getByText('busy')).toBeDefined();

    cut();

    await settle(() => expect(screen.queryByText('busy')).toBeNull());
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('are not waited for when the request failed for another reason', async () => {
    await openFilled();
    vi.spyOn(backend(), 'action').mockRejectedValueOnce(new Error('Server Error'));

    fireEvent.click(screen.getByRole('button', { name: 'Write my questions' }));

    await settle(() => expect(screen.getByRole('alert').textContent).toBe(FAILED));
    expect(screen.getByRole('button', { name: 'Start again' })).toHaveProperty('disabled', false);
  });
});
