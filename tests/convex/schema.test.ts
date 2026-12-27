import type { GenericValidator, PropertyValidators } from 'convex/values';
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
 * What a stored field may be, and the type it then has in the schema. None of these is a judgement, a
 * rating or a feeling, because momus keeps facts and never a view of the person.
 *
 * The set holds what the schema needs and no more. A field that fits none of them needs a new kind
 * here, in plain sight.
 */
const KINDS = {
  /** What Convex calls a row, or a stored file. */
  id: 'id',
  /** The hash of a secret, from which the secret cannot be read. */
  hash: 'string',
  /** A moment in time, in milliseconds since 1970. */
  moment: 'float64',
  /** A day in UTC, such as `2026-12-24`. */
  day: 'string',
  /** A length of time, in milliseconds. */
  duration: 'float64',
  /** How many there are of something. */
  count: 'float64',
  /** A place in an order, counted from 0. */
  place: 'float64',
  /** An amount of money, in millionths of a US dollar. */
  money: 'float64',
  /** Words that came from the person or the job post, whole or quoted. */
  givenWords: 'string',
  /** Words the app puts on the screen or says aloud. */
  appWords: 'string',
  /** A yes or no about the session, not about the person. */
  switch: 'boolean',
  /** One of a few words the schema names. Such a field is listed with those words. */
  choice: 'literal',
  /** Nothing of its own: it holds other fields, and each of them has a kind. */
  group: 'object',
} as const;

/** The kind of a field, or the exact words of a fixed choice, in the order of the schema. */
type Fact = Exclude<keyof typeof KINDS, 'choice'> | readonly string[];

/**
 * Every field of every table, at every depth, with its kind: `[]` is each item of a list, and `|2`
 * the third form a value can take. A later unit that adds a field must add it here too, knowingly.
 */
const FIELDS: Record<string, Record<string, Fact>> = {
  sessions: {
    secretHash: 'hash',
    state: 'group',
    'state|0.stage': ['preparing'],
    'state|1.stage': ['ready'],
    'state|2.stage': ['live'],
    'state|2.question': 'place',
    'state|2.step': ['asking', 'answering', 'reviewing', 'done'],
    'state|3.stage': ['finished'],
    company: 'givenWords',
    round: ['recruiter', 'manager', 'technical', 'final'],
    jobPost: 'givenWords',
    facts: 'givenWords',
    resume: 'givenWords',
    sample: 'switch',
    expiresAt: 'moment',
  },
  questions: {
    session: 'id',
    order: 'place',
    text: 'appWords',
    asks: ['ownPart', 'specifics', 'result'],
    because: 'givenWords',
    voice: 'group',
    'voice|0.state': ['waiting'],
    'voice|1.state': ['making'],
    'voice|2.state': ['ready'],
    'voice|2.file': 'id',
    'voice|3.state': ['failed'],
  },
  answers: {
    session: 'id',
    question: 'id',
    transcript: 'givenWords',
    nudges: 'group',
    'nudges[].kind': ['missing_own_part', 'missing_specifics', 'missing_result', 'wrap_up'],
    'nudges[].shownAtMs': 'duration',
    feedback: 'group',
    'feedback.comments': 'group',
    'feedback.comments[].about': ['worked', 'missing'],
    'feedback.comments[].text': 'appWords',
    'feedback.comments[].quote': 'givenWords',
    'feedback.betterAnswer': 'group',
    'feedback.betterAnswer[].text': 'appWords',
    'feedback.betterAnswer[].source': ['answer', 'notes', 'resume', 'gap'],
    judgeCallsLeft: 'count',
  },
  spendDays: {
    day: 'day',
    committedMicros: 'money',
    recentStarts: 'moment',
  },
  spendHolds: {
    day: 'day',
    service: [
      'hedra_questions',
      'hedra_judge',
      'hedra_feedback',
      'hedra_speech',
      'assemblyai_transcription',
      'firecrawl_scrape',
      'nothing',
    ],
    calls: 'count',
    callsMade: 'count',
    callsOpen: 'place',
    callMicros: 'money',
    heldMicros: 'money',
    knownMicros: 'money',
    settledMicros: 'money',
    session: 'id',
    answer: 'id',
  },
};

/** A tripwire: these whole words catch a careless name or choice, and `KINDS` is the rule. */
const JUDGEMENTS = new Set(
  `score scores scored scoring grade grades graded grading rated rating ratings mark marks
  rank ranks ranked ranking verdict verdicts judgement judgements judgment judgments
  confidence confident composure calm calmness nerve nerves nervous nervousness
  anxiety anxious stress stresses stressed panic panicked worry worries worried
  emotion emotions emotional feeling feelings mood moods sentiment sentiments
  happy happier happiness personality temperament trait traits charisma attitude`.split(/\s+/),
);

/**
 * Lists every field a validator lets through, at every depth.
 *
 * @param validator - What to look through.
 * @param path - Where it was found, or nothing at the top of a table.
 * @returns The path of each field, in the notation of `FIELDS`, and what the field takes.
 * @throws Error when the validator takes fields it does not name, as `v.any()` and `v.record()` do.
 */
function listFields(validator: GenericValidator, path = ''): [string, GenericValidator][] {
  switch (validator.kind) {
    case 'object':
      return Object.entries<GenericValidator>(validator.fields).flatMap(([name, field]) => {
        const at = path === '' ? name : `${path}.${name}`;
        return [[at, field], ...listFields(field, at)];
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
 * Lists the single values a field can hold, taking lists and unions apart.
 *
 * @param validator - What the field takes.
 */
function listValues(validator: GenericValidator): GenericValidator[] {
  switch (validator.kind) {
    case 'array':
      return listValues(validator.element);
    case 'union':
      return (validator.members as GenericValidator[]).flatMap(listValues);
    default:
      return [validator];
  }
}

/**
 * Says what is wrong with the kind a field was given.
 *
 * @param field - What the field takes.
 * @param fact - What `FIELDS` says it is.
 * @returns What is wrong, or null when the field is what it is said to be.
 */
function findFault(field: GenericValidator, fact: Fact | undefined): string | null {
  if (fact === undefined) {
    return 'has no kind';
  }
  const kind = typeof fact === 'string' ? fact : 'choice';
  if (!Object.hasOwn(KINDS, kind)) {
    return `has the kind "${kind}", which is not in the set`;
  }
  const wrong = listValues(field).find((value) => value.kind !== KINDS[kind]);
  return wrong ? `is a ${kind}, which is never a v.${wrong.kind}()` : null;
}

/**
 * Lists the words of each fixed choice.
 *
 * @param fields - Fields, as `listFields` gives them.
 * @returns The path of each field that takes a literal, and every literal it takes.
 */
function listChoices(fields: [string, GenericValidator][]): Record<string, unknown[]> {
  const choices = fields.map(([path, field]) => [
    path,
    listValues(field).flatMap((value) => (value.kind === 'literal' ? [value.value] : [])),
  ]);
  return Object.fromEntries(choices.filter(([, words]) => words?.length));
}

/**
 * Tells whether a name holds one of the words of `JUDGEMENTS`.
 *
 * @param name - The name of a table, the path of a field, or a word of a fixed choice.
 */
function isJudgement(name: string): boolean {
  // A run of capitals leaves its last one to the word after it: `AIScore` is "AI" and "Score".
  const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
  return words.some((word) => JUDGEMENTS.has(word.toLowerCase()));
}

/**
 * Lists what the tripwire finds in a table.
 *
 * @param table - The name of the table.
 * @param fields - Its fields, as `listFields` gives them.
 * @returns The name of the table or of a field, for each that holds a judging word, and each judging
 * word a fixed choice can take, with its field.
 */
function listJudgements(table: string, fields: [string, GenericValidator][]): string[] {
  const names = [table, ...fields.map(([path]) => `${table}.${path}`)];
  const words = Object.entries(listChoices(fields)).flatMap(([path, choice]) =>
    choice
      .filter((word) => isJudgement(String(word)))
      .map((word) => `${table}.${path} takes "${word}"`),
  );
  return [...names.filter(isJudgement), ...words];
}

describe('the tables', () => {
  const tables = Object.entries(schema.tables).map(([table, definition]) => ({
    table,
    fields: listFields(definition.validator),
    facts: FIELDS[table] ?? {},
  }));

  it('hold these fields and no others, at every depth', () => {
    const names = tables.map(({ table, fields }) => [table, fields.map(([path]) => path).sort()]);
    const known = Object.entries(FIELDS).map(([table, facts]) => [
      table,
      Object.keys(facts).sort(),
    ]);

    expect(Object.fromEntries(names)).toEqual(Object.fromEntries(known));
  });

  it('hold only fields of a known kind of fact', () => {
    const faults = tables.flatMap(({ table, fields, facts }) =>
      fields.flatMap(([path, field]) => {
        const fault = findFault(field, facts[path]);
        return fault ? [`${table}.${path} ${fault}`] : [];
      }),
    );

    expect(faults).toEqual([]);
  });

  it.each(tables)('hold these fixed choices and no others, in $table', ({ fields, facts }) => {
    const known = Object.entries(facts).filter(([, fact]) => typeof fact !== 'string');

    expect(listChoices(fields)).toEqual(Object.fromEntries(known));
  });

  it('hold no judging word, in a name or in a fixed choice', () => {
    expect(tables.flatMap(({ table, fields }) => listJudgements(table, fields))).toEqual([]);
  });
});

describe('the search for fields', () => {
  it('finds a field wherever it is put', () => {
    const planted = v.object({
      top: v.number(),
      list: v.array(v.object({ inList: v.number() })),
      maybe: v.optional(v.object({ inMaybe: v.number() })),
      either: v.union(v.null(), v.object({ inEither: v.string() })),
    });

    expect(listFields(planted).map(([path]) => path)).toEqual([
      'top',
      'list',
      'list[].inList',
      'maybe',
      'maybe.inMaybe',
      'either',
      'either|1.inEither',
    ]);
  });

  it.each([
    { kind: 'any', hides: v.any() },
    { kind: 'record', hides: v.record(v.string(), v.number()) },
  ])('refuses a v.$kind(), which can hold a field of any name', ({ hides }) => {
    expect(() => listFields(v.object({ extra: v.array(hides) }))).toThrow('"extra[]"');
  });
});

describe('the kind of a field', () => {
  it.each<{ field: GenericValidator; fact: string | string[] | undefined; fault: string | null }>([
    { field: v.number(), fact: 'count', fault: null },
    { field: v.array(v.number()), fact: 'moment', fault: null },
    { field: v.union(v.literal('a'), v.literal('b')), fact: ['a', 'b'], fault: null },
    { field: v.number(), fact: undefined, fault: 'has no kind' },
    { field: v.number(), fact: 'score', fault: 'has the kind "score", which is not in the set' },
    { field: v.string(), fact: 'count', fault: 'is a count, which is never a v.string()' },
    { field: v.string(), fact: ['a'], fault: 'is a choice, which is never a v.string()' },
    {
      field: v.union(v.number(), v.literal('unsure')),
      fact: 'count',
      fault: 'is a count, which is never a v.literal()',
    },
  ])('is checked: $fact, $fault', ({ field, fact, fault }) => {
    expect(findFault(field, fact as Fact | undefined)).toBe(fault);
  });
});

describe('the tripwire', () => {
  it.each([
    'score',
    'overallScores',
    'confidence_level',
    'either|1.stressAtEnd',
    'AIScore',
    'AIRating',
    'AIGrade',
    'AIConfidence',
    'GPAScore',
    'STARScore',
    'SCOREValue',
    'happier',
  ])('takes "%s" for a judgement', (name) => {
    expect(isJudgement(name)).toBe(true);
  });

  it.each([
    'upgradedAt',
    'migratedAt',
    'bookmarkedAt',
    'generatedAt',
    'operatingSystem',
    'marketName',
    'remarks',
    'errorAtEdge',
  ])('does not take "%s" for one', (name) => {
    expect(isJudgement(name)).toBe(false);
  });

  it.each<{ what: string; planted: PropertyValidators; found: string[] }>([
    {
      what: 'a choice of two feelings',
      planted: { tone: v.optional(v.union(v.literal('nervous'), v.literal('calm'))) },
      found: ['answers.tone takes "nervous"', 'answers.tone takes "calm"'],
    },
    {
      what: 'a choice of two levels',
      planted: { delivery: v.union(v.literal('low_confidence'), v.literal('high_confidence')) },
      found: [
        'answers.delivery takes "low_confidence"',
        'answers.delivery takes "high_confidence"',
      ],
    },
    {
      what: 'one judging word among honest ones, inside a list',
      planted: {
        nudges: v.array(
          v.object({ kind: v.union(v.literal('wrap_up'), v.literal('low_confidence')) }),
        ),
      },
      found: ['answers.nudges[].kind takes "low_confidence"'],
    },
    {
      what: 'a judging name over an honest word',
      planted: { mood: v.literal('gap') },
      found: ['answers.mood'],
    },
    {
      what: 'nothing in an honest choice',
      planted: { source: v.union(v.literal('notes'), v.literal('gap')) },
      found: [],
    },
  ])('finds $what', ({ planted, found }) => {
    expect(listJudgements('answers', listFields(v.object(planted)))).toEqual(found);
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
      const hold = {
        day,
        service: 'hedra_judge' as const,
        calls: 1,
        callsMade: 0,
        callsOpen: [],
        callMicros: 10,
        heldMicros: 10,
        knownMicros: 0,
      };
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
          .withIndex('by_session', (q) => q.eq('session', session).eq('service', 'hedra_judge'))
          .collect(),
        ofAnswer: await ctx.db
          .query('spendHolds')
          .withIndex('by_answer', (q) => q.eq('answer', answer).eq('service', 'hedra_judge'))
          .collect(),
      };
    });

    expect(found.day?.committedMicros).toBe(30);
    expect(found.ofSession).toHaveLength(2);
    expect(found.ofAnswer.map((hold) => hold.settledMicros)).toEqual([5]);
  });
});
