import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import type { QuestionStep } from '../../shared/interview/types';
import { MAX_TRANSCRIPT_LENGTH, SESSION_LIFETIME_MS } from '../../shared/interview/types';
import { redact } from '../../shared/redact/redact';
import { modules } from './modules';

const TOLD = {
  question: 0,
  transcript: 'I moved the backups and we lost nothing.',
  nudges: [{ kind: 'missing_result' as const, shownAtMs: 42_000 }],
};

/**
 * Starts an interview and takes its first question as far as a step.
 *
 * @param last - The step to stop at.
 * @returns The backend and the secret of the session.
 */
async function startAt(last: QuestionStep) {
  const backend = convexTest(schema, modules);
  const secret = await backend.action(api.sessions.start, { microphone: true });
  await backend.mutation(api.questions.writePlaceholders, { secret });
  const steps: readonly QuestionStep[] = ['asking', 'answering', 'reviewing', 'done'];
  for (const step of steps.slice(0, steps.indexOf(last) + 1)) {
    await backend.mutation(api.sessions.move, { secret, to: { stage: 'live', question: 0, step } });
  }
  return { backend, secret };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('answers.save', () => {
  it('keeps the words and the nudges of the answer being given', async () => {
    const { backend, secret } = await startAt('answering');

    await backend.mutation(api.answers.save, { secret, ...TOLD });

    await expect(backend.query(api.answers.get, { secret, question: 0 })).resolves.toEqual({
      transcript: TOLD.transcript,
      nudges: TOLD.nudges,
      feedback: null,
      judgeCallsLeft: 15,
    });
  });

  it.each([
    ['My manager Sarah agreed.', 'My manager [name] agreed.'],
    ['Write to jo.bloggs@example.com.', 'Write to [contact].'],
    ['Call me on 07700 900 123 after six.', 'Call me on [contact] after six.'],
    ['I live at 14 Acacia Avenue, Leeds LS1 4AB.', 'I live at [contact].'],
  ])('removes names and contact details itself from "%s"', async (transcript, kept) => {
    const { backend, secret } = await startAt('answering');

    await backend.mutation(api.answers.save, { secret, ...TOLD, transcript });

    const rows = await backend.run((ctx) => ctx.db.query('answers').collect());
    expect(rows).toMatchObject([{ transcript: kept, nudges: TOLD.nudges }]);
  });

  it('keeps words that the page has redacted already as they came', async () => {
    const { backend, secret } = await startAt('answering');
    const transcript = redact('Then Bronagh and Will left. Ring 07700 900 123, said Sarah.', {
      ownName: 'Bronagh Quill',
    });

    await backend.mutation(api.answers.save, { secret, ...TOLD, transcript });

    expect(transcript).toBe('Then [name] and [name] left. Ring [contact], said [name].');
    expect((await backend.query(api.answers.get, { secret, question: 0 }))?.transcript).toBe(
      transcript,
    );
  });

  it('keeps no name of a long chain of joined names', async () => {
    const { backend, secret } = await startAt('answering');
    const transcript = `We met ${'Mark Obi and '.repeat(11)}Sarah.`;

    await backend.mutation(api.answers.save, { secret, ...TOLD, transcript });

    expect((await backend.query(api.answers.get, { secret, question: 0 }))?.transcript).toBe(
      `We met ${'[name] and '.repeat(11)}[name].`,
    );
  });

  it('does not refuse words that the page has redacted to just under the limit', async () => {
    const { backend, secret } = await startAt('answering');
    const chain = redact(`We met ${'May 王 and '.repeat(12)}Sarah.`);
    const filler = ' so'.repeat(MAX_TRANSCRIPT_LENGTH).slice(0, MAX_TRANSCRIPT_LENGTH - 1);
    const transcript = redact(chain + filler.slice(chain.length));

    await backend.mutation(api.answers.save, { secret, ...TOLD, transcript });

    expect(transcript).toHaveLength(MAX_TRANSCRIPT_LENGTH - 1);
    expect((await backend.query(api.answers.get, { secret, question: 0 }))?.transcript).toBe(
      transcript,
    );
  });

  it.each([
    ['once the marks are in them', 'Tim, '.repeat(MAX_TRANSCRIPT_LENGTH / 5)],
    ['until the marks are in them', 'Write to jo.bloggs@example.com. '.repeat(400)],
  ])('refuses words that are too long to keep %s', async (_title, transcript) => {
    const { backend, secret } = await startAt('answering');

    await expect(
      backend.mutation(api.answers.save, { secret, ...TOLD, transcript }),
    ).rejects.toThrow('That answer is too long to keep.');
    expect((await backend.query(api.answers.get, { secret, question: 0 }))?.transcript).toBe('');
  });

  it('refuses once the interview is finished, deleted or two hours old', async () => {
    const { backend, secret } = await startAt('done');
    const save = () => backend.mutation(api.answers.save, { secret, ...TOLD });

    await backend.mutation(api.sessions.move, { secret, to: { stage: 'finished' } });
    await expect(save()).rejects.toThrow('That question is not being answered now.');
    await backend.mutation(api.retention.end, { secret });
    await expect(save()).rejects.toThrow('This interview has ended or its two hours are up.');

    const late = await startAt('answering');
    vi.useFakeTimers({ now: Date.now() + SESSION_LIFETIME_MS, toFake: ['Date'] });
    await expect(
      late.backend.mutation(api.answers.save, { secret: late.secret, ...TOLD }),
    ).rejects.toThrow('This interview has ended or its two hours are up.');
  });

  it.each(['asking', 'reviewing', 'done'] as const)(
    'refuses while the question is at "%s"',
    async (step) => {
      const { backend, secret } = await startAt(step);

      await expect(backend.mutation(api.answers.save, { secret, ...TOLD })).rejects.toThrow(
        'That question is not being answered now.',
      );
    },
  );

  it('refuses the answer of another question', async () => {
    const { backend, secret } = await startAt('answering');

    await expect(
      backend.mutation(api.answers.save, { secret, ...TOLD, question: 1 }),
    ).rejects.toThrow('That question is not being answered now.');
  });

  it('refuses more words or nudges than an answer can have', async () => {
    const { backend, secret } = await startAt('answering');

    await expect(
      backend.mutation(api.answers.save, {
        secret,
        ...TOLD,
        transcript: 'a'.repeat(MAX_TRANSCRIPT_LENGTH + 1),
      }),
    ).rejects.toThrow('That answer is too long to keep.');
    await expect(
      backend.mutation(api.answers.save, {
        secret,
        ...TOLD,
        nudges: Array.from({ length: 3 }, () => ({ kind: 'wrap_up' as const, shownAtMs: 1 })),
      }),
    ).rejects.toThrow('An answer is shown at most two nudges.');
  });

  it('keeps nothing for a wrong secret', async () => {
    const { backend, secret } = await startAt('answering');

    await expect(backend.mutation(api.answers.save, { secret: 'wrong', ...TOLD })).rejects.toThrow(
      'This interview has ended or its two hours are up.',
    );
    expect((await backend.query(api.answers.get, { secret, question: 0 }))?.transcript).toBe('');
  });
});

describe('answers.get', () => {
  it.each(['', 'wrong', '0'.repeat(64)])(
    'reads nothing for the wrong secret "%s"',
    async (wrong) => {
      const { backend, secret } = await startAt('answering');
      await backend.mutation(api.answers.save, { secret, ...TOLD });

      await expect(
        backend.query(api.answers.get, { secret: wrong, question: 0 }),
      ).resolves.toBeNull();
    },
  );

  it('reads nothing when the secret is missing', async () => {
    const { backend } = await startAt('answering');

    // @ts-expect-error the secret is left out on purpose
    await expect(backend.query(api.answers.get, { question: 0 })).rejects.toThrow();
  });

  it('reads nothing for a question that has no answer yet', async () => {
    const { backend, secret } = await startAt('asking');

    await expect(backend.query(api.answers.get, { secret, question: 0 })).resolves.toBeNull();
    await expect(backend.query(api.answers.get, { secret, question: 9 })).resolves.toBeNull();
  });
});
