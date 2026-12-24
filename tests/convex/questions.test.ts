import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { MAX_QUESTIONS } from '../../shared/interview/types';
import { modules } from './modules';

const QUESTION = {
  text: 'Tell me about a time you fixed something.',
  asks: ['ownPart' as const, 'result' as const],
  because: 'You will fix things.',
};

/**
 * Starts a session on a backend of its own.
 *
 * @returns The backend, the secret of the session and its id.
 */
async function startSession() {
  const backend = convexTest(schema, modules);
  const secret = await backend.action(api.sessions.start, { microphone: true });
  const session = await backend.run(
    async (ctx) => (await ctx.db.query('sessions').unique())?._id as Id<'sessions'>,
  );
  return { backend, secret, session };
}

describe('questions.write', () => {
  it('keeps the questions in order and makes the session ready', async () => {
    const { backend, secret, session } = await startSession();

    await backend.mutation(internal.questions.write, {
      session,
      questions: [QUESTION, { ...QUESTION, text: 'Why this role?', asks: [] }],
    });

    await expect(backend.query(api.questions.list, { secret })).resolves.toEqual([
      { ...QUESTION, order: 0, voice: 'waiting', voiceUrl: null },
      { ...QUESTION, text: 'Why this role?', asks: [], order: 1, voice: 'waiting', voiceUrl: null },
    ]);
    const view = await backend.query(api.sessions.get, { secret });
    expect(view?.state).toEqual({ stage: 'ready' });
    expect(view?.questionCount).toBe(2);
  });

  it.each([
    [
      'report to our manager Kwabena and own the data pipelines',
      'report to our manager [name] and own the data pipelines',
    ],
    ['ring us on 9123 4567', 'ring us on [contact]'],
  ])('removes names and contact details itself from "%s"', async (given, kept) => {
    const { backend, session } = await startSession();

    await backend.mutation(internal.questions.write, {
      session,
      questions: [
        { ...QUESTION, because: given },
        { ...QUESTION, text: given },
      ],
    });

    const rows = await backend.run((ctx) => ctx.db.query('questions').collect());
    expect(rows.map(({ text, asks, because }) => ({ text, asks, because }))).toEqual([
      { ...QUESTION, because: kept },
      { ...QUESTION, text: kept },
    ]);
  });

  it.each([0, MAX_QUESTIONS + 1])('refuses %i questions', async (count) => {
    const { backend, secret, session } = await startSession();

    await expect(
      backend.mutation(internal.questions.write, {
        session,
        questions: Array.from({ length: count }, () => QUESTION),
      }),
    ).rejects.toThrow('An interview has 1 to 6 questions.');
    await expect(backend.query(api.questions.list, { secret })).resolves.toEqual([]);
  });

  it('refuses to write the questions a second time', async () => {
    const { backend, secret, session } = await startSession();
    await backend.mutation(internal.questions.write, { session, questions: [QUESTION] });

    await expect(
      backend.mutation(internal.questions.write, { session, questions: [QUESTION] }),
    ).rejects.toThrow('The interview cannot take that step from here.');
    await expect(backend.query(api.questions.list, { secret })).resolves.toHaveLength(1);
  });

  it('refuses when the session has been deleted', async () => {
    const { backend, session } = await startSession();
    await backend.run((ctx) => ctx.db.delete(session));

    await expect(
      backend.mutation(internal.questions.write, { session, questions: [QUESTION] }),
    ).rejects.toThrow('This interview has ended or its two hours are up.');
  });
});

describe('questions.writePlaceholders', () => {
  it('writes two questions that say what they are', async () => {
    const { backend, secret } = await startSession();

    await backend.mutation(api.questions.writePlaceholders, { secret });

    const questions = await backend.query(api.questions.list, { secret });
    expect(questions.map(({ text }) => text)).toEqual([
      'Placeholder for question 1.',
      'Placeholder for question 2.',
    ]);
  });

  it('writes nothing for a wrong secret', async () => {
    const { backend, secret } = await startSession();

    await expect(
      backend.mutation(api.questions.writePlaceholders, { secret: 'wrong' }),
    ).rejects.toThrow('This interview has ended or its two hours are up.');
    await expect(backend.query(api.questions.list, { secret })).resolves.toEqual([]);
  });
});

describe('questions.list', () => {
  it.each(['', 'wrong', '0'.repeat(64)])(
    'reads nothing for the wrong secret "%s"',
    async (wrong) => {
      const { backend, secret } = await startSession();
      await backend.mutation(api.questions.writePlaceholders, { secret });

      await expect(backend.query(api.questions.list, { secret: wrong })).resolves.toEqual([]);
    },
  );

  it('reads nothing when the secret is missing', async () => {
    const { backend } = await startSession();

    // @ts-expect-error the secret is left out on purpose
    await expect(backend.query(api.questions.list, {})).rejects.toThrow();
  });

  it('reads only the questions of its own session', async () => {
    const { backend, secret } = await startSession();
    await backend.mutation(api.questions.writePlaceholders, { secret });
    const other = await backend.action(api.sessions.start, { microphone: true });

    await expect(backend.query(api.questions.list, { secret: other })).resolves.toEqual([]);
  });

  it('gives the address of a voice that is ready', async () => {
    const { backend, secret, session } = await startSession();
    await backend.mutation(internal.questions.write, { session, questions: [QUESTION] });
    await backend.run(async (ctx) => {
      const file = await ctx.storage.store(new Blob(['sound']));
      const question = await ctx.db.query('questions').unique();
      if (question) {
        await ctx.db.patch(question._id, { voice: { state: 'ready', file } });
      }
    });

    const [question] = await backend.query(api.questions.list, { secret });

    expect(question?.voice).toBe('ready');
    expect(question?.voiceUrl).toMatch(/^https?:/);
  });
});
