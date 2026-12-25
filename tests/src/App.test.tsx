import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FunctionReference } from 'convex/server';
import { convexTest, type TestConvex } from 'convex-test';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { App } from '../../src/App';
import { modules } from '../convex/modules';

const LANDING =
  'Practise the interview out loud. momus tells you what is missing while you are still talking.';

/**
 * A backend in memory that runs the real functions of `convex/`, and what the page needs to follow
 * it: the list of queries to ask again after every change.
 */
const fake = vi.hoisted(() => ({
  backend: undefined as unknown,
  asked: 0,
  followers: new Set<() => void>(),
}));

/** Gives the backend of the running test. */
function backend(): TestConvex<typeof schema> {
  return fake.backend as TestConvex<typeof schema>;
}

vi.mock('convex/react', () => ({
  useQuery: (query: FunctionReference<'query'>, args: Record<string, unknown> | 'skip') => {
    const [value, setValue] = useState<{ key: string; reply: unknown }>();
    const key = JSON.stringify(args);
    useEffect(() => {
      if (key === '"skip"') {
        return;
      }
      const ask = async () => {
        fake.asked += 1;
        const reply = await backend().query(query, JSON.parse(key));
        await act(async () => setValue({ key, reply }));
      };
      fake.followers.add(ask);
      void ask();
      return () => void fake.followers.delete(ask);
    }, [query, key]);
    return value?.key === key ? value.reply : undefined;
  },
  useMutation: (mutation: FunctionReference<'mutation'>) => async (args: never) => {
    fake.asked += 1;
    const reply = await backend().mutation(mutation, args);
    await refresh();
    return reply;
  },
  useAction: (action: FunctionReference<'action'>) => async (args: never) => {
    fake.asked += 1;
    return await backend().action(action, args);
  },
}));

/** Asks every open query again, as Convex does after a change. */
async function refresh(): Promise<void> {
  await Promise.all([...fake.followers].map((follow) => follow()));
}

/**
 * Presses a button by its words, once it can be pressed. The button is looked up again each time,
 * because the one of the screen before may still be there with the same words.
 *
 * @param name - The words on the button.
 */
async function press(name: string): Promise<void> {
  const button = await vi.waitFor(() => {
    const found = screen.getByRole('button', { name });
    expect(found).toHaveProperty('disabled', false);
    return found;
  });
  await act(async () => void fireEvent.click(button));
}

/** Goes from the consent screen to the set-up, with the microphone allowed. */
async function agree(): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' })));
  await press('Agree and continue');
}

/**
 * Writes two questions for the one session, which `prepare.writeQuestions` does with a model. How the
 * set-up screen asks for them is tested with that screen.
 */
async function writeQuestions(): Promise<void> {
  await expectScreen('Set-up', 'Step 1 of 2');
  const session = await backend().run((ctx) => ctx.db.query('sessions').unique());
  await backend().mutation(internal.questions.write, {
    session: session?._id ?? expect.fail('there is no session'),
    questions: [1, 2].map((number) => ({ text: `Question ${number}?`, asks: [], because: '' })),
  });
  await act(refresh);
}

/**
 * Waits for a screen by its heading, and for the line that says how far the interview is.
 *
 * @param heading - The heading of the screen.
 * @param progress - The line below it, when the screen has one.
 */
async function expectScreen(heading: string, progress?: string): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: heading });
  if (progress) {
    await screen.findByText(progress);
  }
}

beforeEach(() => {
  sessionStorage.clear();
  fake.followers.clear();
  fake.asked = 0;
  fake.backend = convexTest(schema, modules);
});

afterEach(cleanup);

describe('App', () => {
  it('reaches all six screens and passes through every state', async () => {
    render(<App problem={null} />);

    await expectScreen(LANDING);
    await press('Start with my job post');
    await expectScreen('Before you start');
    await agree();
    await writeQuestions();
    await expectScreen('Set-up', 'Step 2 of 2');
    await press('Start the interview');
    for (const question of [1, 2]) {
      await expectScreen('Interview', `Question ${question} of 2, step 1 of 4`);
      await press('Next step');
      await expectScreen('Interview', `Question ${question} of 2, step 2 of 4`);
      await press('Next step');
      await expectScreen('Review', `Question ${question} of 2, step 3 of 4`);
      await press('Next step');
      await expectScreen('Review', `Question ${question} of 2, step 4 of 4`);
      await press(question === 1 ? 'Next question' : 'Finish');
    }
    await expectScreen('Finished');
  });

  it('says on every placeholder that the screen is not built yet', async () => {
    render(<App problem={null} />);
    const steps = ['Next step', 'Next step', 'Next step', 'Finish', 'Back to the start'];

    await press('Start with my job post');
    await agree();
    await writeQuestions();
    await press('Start the interview');
    await expectScreen('Interview');

    for (const step of steps) {
      expect((await screen.findByRole('main')).textContent).toContain(
        'This screen is not built yet.',
      );
      await press(step);
      await vi.waitFor(() => expect(screen.queryByText('Connecting to the backend.')).toBeNull());
    }
    await expectScreen(LANDING);
  });

  it('asks the backend for nothing on the landing screen and the sample', async () => {
    render(<App problem={null} />);

    await press('Watch the sample');
    await expectScreen('Sample');
    await press('Back to the start');
    await expectScreen(LANDING);

    expect(fake.asked).toBe(0);
  });

  it('leads to the sample, without a session, when consent is refused', async () => {
    render(<App problem={null} />);

    await press('Start with my job post');
    await press('See the sample instead');

    await expectScreen('Sample');
    expect(await backend().run((ctx) => ctx.db.query('sessions').collect())).toEqual([]);
  });

  it('can still refuse while the backend does not reply, and then keeps no session', async () => {
    let reply: (secret: string) => void = () => {};
    vi.spyOn(backend(), 'action').mockReturnValue(
      new Promise((resolve) => {
        reply = resolve;
      }) as never,
    );
    render(<App problem={null} />);
    await press('Start with my job post');
    await agree();

    await press('See the sample instead');
    await expectScreen('Sample');
    await act(async () => reply('0'.repeat(64)));

    expect(sessionStorage).toHaveLength(0);
  });

  it('shows what is wrong with the address instead of the consent screen', async () => {
    render(<App problem="The address is missing." />);
    expect(screen.queryByText('The address is missing.')).toBeNull();

    await press('Start with my job post');

    expect(screen.getByRole('alert').textContent).toBe('The address is missing.');
    expect(screen.queryByRole('heading', { name: 'Before you start' })).toBeNull();
    await press('Watch the sample');
    await expectScreen('Sample');
  });

  it('goes back to the same step after a reload', async () => {
    const first = render(<App problem={null} />);
    await press('Start with my job post');
    await agree();
    await writeQuestions();
    await expectScreen('Set-up', 'Step 2 of 2');
    first.unmount();

    render(<App problem={null} />);

    await expectScreen('Set-up', 'Step 2 of 2');
  });

  it('stays on the finished screen when the session is deleted, until the person leaves', async () => {
    render(<App problem={null} />);
    await press('Start with my job post');
    await agree();
    await writeQuestions();
    await press('Start the interview');
    for (let step = 0; step < 3; step += 1) {
      await press('Next step');
    }
    await press('Finish');
    await expectScreen('Finished');

    await backend().run(async (ctx) => {
      for (const session of await ctx.db.query('sessions').collect()) {
        await ctx.db.delete(session._id);
      }
    });
    await act(refresh);

    await expectScreen('Finished');
    await press('Back to the start');
    await expectScreen(LANDING);
    expect(sessionStorage).toHaveLength(0);
  });

  it('says so when the interview is gone, and offers a new one', async () => {
    sessionStorage.setItem('momus.secret', '0'.repeat(64));
    render(<App problem={null} />);

    await screen.findByText('This interview has ended or its two hours are up.');
    await press('Start again');

    await expectScreen('Before you start');
  });

  it('can leave for the landing screen while the backend does not reply', async () => {
    sessionStorage.setItem('momus.secret', '0'.repeat(64));
    vi.spyOn(backend(), 'query').mockReturnValue(new Promise(() => {}) as never);
    render(<App problem={null} />);

    await screen.findByText('Connecting to the backend.');
    await press('Back to the start');
    await press('Watch the sample');

    await expectScreen('Sample');
  });

  it('says why a step failed and stays where it was', async () => {
    render(<App problem={null} />);
    await press('Start with my job post');
    await agree();
    await writeQuestions();
    await expectScreen('Set-up', 'Step 2 of 2');
    vi.spyOn(backend(), 'mutation').mockRejectedValueOnce(new Error('Server Error'));

    await press('Start the interview');

    await screen.findByText('Something went wrong. Try again.');
    await expectScreen('Set-up', 'Step 2 of 2');
  });

  it('moves the focus to the heading of each new screen, but not of the first', async () => {
    render(<App problem={null} />);
    expect(document.activeElement).toBe(document.body);

    await press('Start with my job post');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Before you start' }));

    await agree();
    await expectScreen('Set-up', 'Step 1 of 2');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Set-up' }));
  });
});
