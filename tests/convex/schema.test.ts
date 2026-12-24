import type { GenericValidator } from 'convex/values';
import { v } from 'convex/values';
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import schema from '../../convex/schema';
import { modules } from './modules';

/** The least a session holds. */
const SESSION = {
  secretHash: 'a hash',
  state: { stage: 'preparing' },
  sample: false,
  expiresAt: 100,
} as const;

/**
 * Every field of every table, at every depth: `[]` is each item of a list, and `|2` the third form a
 * value can take. A later unit that adds a field must add it here too, knowingly.
 */
const FIELDS = {
  sessions: [
    'company',
    'expiresAt',
    'facts',
    'jobPost',
    'round',
    'sample',
    'secretHash',
    'state',
    'state|0.stage',
    'state|1.stage',
    'state|2.question',
    'state|2.stage',
    'state|2.step',
    'state|3.stage',
  ],
  questions: [
    'asks',
    'because',
    'order',
    'session',
    'text',
    'voice',
    'voice|0.state',
    'voice|1.state',
    'voice|2.file',
    'voice|2.state',
    'voice|3.state',
  ],
  answers: [
    'feedback',
    'feedback.betterAnswer',
    'feedback.betterAnswer[].source',
    'feedback.betterAnswer[].text',
    'feedback.comments',
    'feedback.comments[].about',
    'feedback.comments[].quote',
    'feedback.comments[].text',
    'judgeCallsLeft',
    'nudges',
    'nudges[].kind',
    'nudges[].shownAtMs',
    'question',
    'session',
    'transcript',
  ],
  spendDays: ['committedMicros', 'day', 'recentStarts'],
  spendHolds: ['answer', 'calls', 'day', 'heldMicros', 'service', 'session', 'settledMicros'],
};

/**
 * momus reports what can be seen or counted and never judges a person, so no field may hold that.
 * Each word is looked for anywhere in a name, so `score` also finds `scored` and `overallscore`.
 */
const JUDGEMENTS = [
  'score',
  'scoring',
  'grade',
  'grading',
  'rated',
  'rating',
  'mark',
  'rank',
  'verdict',
  'judgement',
  'judgment',
  'confidence',
  'confident',
  'composure',
  'calm',
  'nerve',
  'nervous',
  'anxiety',
  'anxious',
  'stress',
  'panic',
  'worry',
  'worried',
  'emotion',
  'feeling',
  'mood',
  'sentiment',
  'happy',
  'happiness',
  'personality',
  'temperament',
  'trait',
  'charisma',
  'attitude',
];

/** Words that judge nobody and only happen to hold one that does. Add one here when it is needed. */
const HARMLESS = /remark|market|generated|generating|operating|confidential/g;

/**
 * Lists every field a validator lets through, at every depth.
 *
 * @param validator - What to look through.
 * @param path - Where it was found, or nothing at the top of a table.
 * @returns The path of each field, in the notation of `FIELDS`.
 * @throws Error when the validator takes fields it does not name, as `v.any()` and `v.record()` do.
 */
function listFields(validator: GenericValidator, path = ''): string[] {
  switch (validator.kind) {
    case 'object':
      return Object.entries<GenericValidator>(validator.fields).flatMap(([name, field]) => {
        const at = path === '' ? name : `${path}.${name}`;
        return [at, ...listFields(field, at)];
      });
    case 'array':
      return listFields(validator.element, `${path}[]`);
    case 'union':
      return (validator.members as GenericValidator[]).flatMap((member, form) =>
        listFields(member, `${path}|${form}`),
      );
    case 'id':
    case 'string':
    case 'float64':
    case 'int64':
    case 'boolean':
    case 'bytes':
    case 'null':
    case 'literal':
      return [];
    default:
      throw new Error(`"${path}" is a v.${validator.kind}(), which hides the fields it takes.`);
  }
}

/**
 * Tells whether a name holds one of the words of `JUDGEMENTS`.
 *
 * @param name - The name of a table, or the path of a field.
 */
function isJudgement(name: string): boolean {
  // Word by word, so that `errorAtEdge` does not read as "rated".
  const words = name.match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? [];
  return words
    .map((word) => word.toLowerCase().replaceAll(HARMLESS, ' '))
    .some((word) => JUDGEMENTS.some((one) => word.includes(one)));
}

describe('the tables', () => {
  it('hold these fields and no others, at every depth', () => {
    const tables = Object.entries(schema.tables).map(([table, definition]) => [
      table,
      listFields(definition.validator).sort(),
    ]);

    expect(Object.fromEntries(tables)).toEqual(FIELDS);
  });

  it('hold no judging word in a name', () => {
    const names = Object.entries(schema.tables).flatMap(([table, definition]) => [
      table,
      ...listFields(definition.validator).map((field) => `${table}.${field}`),
    ]);

    expect(names.filter(isJudgement)).toEqual([]);
  });
});

describe('the search for fields', () => {
  it('finds a judgement wherever it is put', () => {
    const planted = v.object({
      score: v.number(),
      list: v.array(v.object({ overallScores: v.number() })),
      maybe: v.optional(v.object({ confidence_level: v.number() })),
      either: v.union(v.null(), v.object({ stressAtEnd: v.string() })),
      remarks: v.string(),
    });

    expect(listFields(planted).filter(isJudgement)).toEqual([
      'score',
      'list[].overallScores',
      'maybe.confidence_level',
      'either|1.stressAtEnd',
    ]);
  });

  it.each([
    'anxious',
    'composure',
    'temperament',
    'scored',
    'grading',
    'rated',
    'verdict',
    'stresses',
    'happiness',
    'calmness',
    'trait',
    'confidencescore',
    'SCOREValue',
    'marketscore',
  ])('takes "%s" for a judgement', (name) => {
    expect(isJudgement(name)).toBe(true);
  });

  it.each([
    'remarks',
    'marketSector',
    'generatedAt',
    'operatingHours',
    'confidentialNotes',
    'errorAtEdge',
  ])('does not take "%s" for one', (name) => {
    expect(isJudgement(name)).toBe(false);
  });

  it.each([
    { kind: 'any', hides: v.any() },
    { kind: 'record', hides: v.record(v.string(), v.number()) },
  ])('refuses a v.$kind(), which can hold a field of any name', ({ hides }) => {
    expect(() => listFields(v.object({ extra: v.array(hides) }))).toThrow('"extra[]"');
  });
});

describe('the sessions table', () => {
  it('finds the sessions that have run out', async () => {
    const backend = convexTest(schema, modules);

    const expired = await backend.run(async (ctx) => {
      await ctx.db.insert('sessions', SESSION);
      await ctx.db.insert('sessions', { ...SESSION, expiresAt: 300 });
      return await ctx.db
        .query('sessions')
        .withIndex('by_expires_at', (q) => q.lt('expiresAt', 200))
        .collect();
    });

    expect(expired.map((session) => session.expiresAt)).toEqual([100]);
  });

  it.each([
    { stage: 'paused' },
    { stage: 'live' },
    { stage: 'live', question: 0, step: 'thinking' },
    { stage: 'finished', question: 0, step: 'done' },
  ])('refuses the state %o', async (state) => {
    const backend = convexTest(schema, modules);

    await expect(
      backend.run(async (ctx) => {
        // @ts-expect-error the state is wrong on purpose
        await ctx.db.insert('sessions', { ...SESSION, state });
      }),
    ).rejects.toThrow();
  });
});

describe('the spending tables', () => {
  it('find a day, and the holds of a session and of an answer', async () => {
    const backend = convexTest(schema, modules);

    const found = await backend.run(async (ctx) => {
      const session = await ctx.db.insert('sessions', SESSION);
      const question = await ctx.db.insert('questions', {
        session,
        order: 0,
        text: 'A question',
        asks: [],
        because: '',
        voice: { state: 'waiting' },
      });
      const answer = await ctx.db.insert('answers', {
        session,
        question,
        transcript: '',
        nudges: [],
        judgeCallsLeft: 15,
      });
      const day = '2026-12-24';
      await ctx.db.insert('spendDays', { day, committedMicros: 30, recentStarts: [] });
      const hold = { day, service: 'text', calls: 1, heldMicros: 10 };
      await ctx.db.insert('spendHolds', hold);
      await ctx.db.insert('spendHolds', { ...hold, session });
      await ctx.db.insert('spendHolds', { ...hold, session, answer, settledMicros: 5 });
      return {
        day: await ctx.db
          .query('spendDays')
          .withIndex('by_day', (q) => q.eq('day', day))
          .unique(),
        ofSession: await ctx.db
          .query('spendHolds')
          .withIndex('by_session', (q) => q.eq('session', session).eq('service', 'text'))
          .collect(),
        ofAnswer: await ctx.db
          .query('spendHolds')
          .withIndex('by_answer', (q) => q.eq('answer', answer).eq('service', 'text'))
          .collect(),
      };
    });

    expect(found.day?.committedMicros).toBe(30);
    expect(found.ofSession).toHaveLength(2);
    expect(found.ofAnswer.map((hold) => hold.settledMicros)).toEqual([5]);
  });
});
