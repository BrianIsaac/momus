import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import type { QuestionStep } from '../../shared/interview/types';
import { MAX_TRANSCRIPT_LENGTH } from '../../shared/interview/types';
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
