import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

/** An interview on one of its questions. The page may ask for it, within the allowed moves. */
export const liveState = v.object({
  stage: v.literal('live'),
  question: v.number(),
  step: v.union(
    v.literal('asking'),
    v.literal('answering'),
    v.literal('reviewing'),
    v.literal('done'),
  ),
});

/** An interview that is over. */
export const finishedState = v.object({ stage: v.literal('finished') });

/** Where an interview has got to. The moves between states are in `shared/interview/states.ts`. */
export const interviewState = v.union(
  v.object({ stage: v.literal('preparing') }),
  v.object({ stage: v.literal('ready') }),
  liveState,
  finishedState,
);

/** The kind of interview being practised. */
export const round = v.union(
  v.literal('recruiter'),
  v.literal('manager'),
  v.literal('technical'),
  v.literal('final'),
);

/** What a question asks for, and the line of the job post that prompted it. */
export const questionFields = {
  text: v.string(),
  asks: v.array(v.union(v.literal('ownPart'), v.literal('specifics'), v.literal('result'))),
  because: v.string(),
};

/** The nudges shown during an answer, each timed from the first word. */
export const shownNudges = v.array(
  v.object({
    kind: v.union(
      v.literal('missing_own_part'),
      v.literal('missing_specifics'),
      v.literal('missing_result'),
      v.literal('wrap_up'),
    ),
    shownAtMs: v.number(),
  }),
);

/**
 * What is said about an answer. Every comment quotes it, every sentence of the better answer names
 * its source, and there is no mark. A sentence that only asks for a missing fact is a `gap`.
 */
export const feedback = v.object({
  comments: v.array(
    v.object({
      about: v.union(v.literal('worked'), v.literal('missing')),
      text: v.string(),
      quote: v.string(),
    }),
  ),
  betterAnswer: v.array(
    v.object({
      text: v.string(),
      source: v.union(
        v.literal('answer'),
        v.literal('notes'),
        v.literal('resume'),
        v.literal('gap'),
      ),
    }),
  ),
});

/** The services of `shared/spend/prices.ts`, each named by its provider and the job it does. */
export const service = v.union(
  v.literal('hedra_questions'),
  v.literal('hedra_judge'),
  v.literal('hedra_feedback'),
  v.literal('hedra_speech'),
  v.literal('assemblyai_transcription'),
  v.literal('firecrawl_scrape'),
  v.literal('nothing'),
);

/**
 * The tables momus keeps in Convex.
 *
 * Text from a person has names and contact details removed before it is kept. The secret that opens
 * a session is never kept, only its hash. Amounts of money are whole millionths of a US dollar.
 */
export default defineSchema({
  sessions: defineTable({
    secretHash: v.string(),
    state: interviewState,
    company: v.optional(v.string()),
    round: v.optional(round),
    jobPost: v.optional(v.string()),
    facts: v.optional(v.string()),
    resume: v.optional(v.string()),
    sample: v.boolean(),
    expiresAt: v.number(),
  })
    .index('by_secret_hash', ['secretHash'])
    .index('by_expires_at', ['expiresAt']),

  questions: defineTable({
    session: v.id('sessions'),
    /** The place of the question in the interview, counted from 0. */
    order: v.number(),
    ...questionFields,
    voice: v.union(
      v.object({ state: v.literal('waiting') }),
      v.object({ state: v.literal('making') }),
      v.object({ state: v.literal('ready'), file: v.id('_storage') }),
      v.object({ state: v.literal('failed') }),
    ),
  }).index('by_session', ['session', 'order']),

  answers: defineTable({
    session: v.id('sessions'),
    question: v.id('questions'),
    transcript: v.string(),
    nudges: shownNudges,
    feedback: v.optional(feedback),
    judgeCallsLeft: v.number(),
  })
    .index('by_session', ['session'])
    .index('by_question', ['question']),

  spendDays: defineTable({
    /** The day in UTC, such as `2026-12-24`. */
    day: v.string(),
    /** Every hold of the day: at its worst case until it is settled, then at its true cost. */
    committedMicros: v.number(),
    /**
     * When the last hour's sessions started. Kept here because a finished session is deleted. Only
     * the newest day has any, and every write to it drops those that are more than an hour old.
     */
    recentStarts: v.array(v.number()),
  }).index('by_day', ['day']),

  /** Room kept in a day's cap for one or more calls of one kind. `convex/spend.ts` alone writes it. */
  spendHolds: defineTable({
    /**
     * The day whose cap it counts against, even when it is settled on a later one. Calls that are
     * left when the next is made on a later day go into a new hold, of that day.
     */
    day: v.string(),
    service,
    /** How many calls it covers. */
    calls: v.number(),
    /** How many of them have been started. */
    callsMade: v.number(),
    /** The started calls whose cost is not known yet, each by its place among the calls made. */
    callsOpen: v.array(v.number()),
    /** The worst case of one call. */
    callMicros: v.number(),
    /** The worst case of all of them, which is what was held. */
    heldMicros: v.number(),
    /** What the calls with a known cost came to. */
    knownMicros: v.number(),
    /** What the hold came to, once no more calls can be started on it. */
    settledMicros: v.optional(v.number()),
    /** Whom it is for. A hold that waits for its last call after its session is deleted names nobody. */
    session: v.optional(v.id('sessions')),
    answer: v.optional(v.id('answers')),
  })
    .index('by_session', ['session', 'service'])
    .index('by_answer', ['answer', 'service']),
});
