import { ConvexError, type Infer, v } from 'convex/values';
import { JUDGE_CALLS_PER_ANSWER, MAX_QUESTIONS } from '../shared/interview/types';
import { costOf, worstCaseOf } from '../shared/spend/estimate';
import { PRICES, type Price, type Service } from '../shared/spend/prices';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx, query } from './_generated/server';
import { service } from './schema';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const MICROS_PER_CENT = 10_000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * How long the holds of a deleted session wait for calls still under way. A call is settled by the
 * action that made it, and Convex stops an action after ten minutes, so none is settled later.
 */
const LAST_SETTLEMENT_MS = HOUR_MS;

/** How often a service may be called for one answer or one session. */
interface Limit {
  readonly per: 'answer' | 'session';
  readonly calls: number;
  /** The longest one call may last. */
  readonly seconds?: number;
}

/**
 * The limits for one session. They are counted from its holds, so a call that failed counts too.
 *
 * Transcription has a second call for the one time a dropped connection may be opened again, and
 * writing the questions has one for a reply that could not be read.
 */
export const LIMITS: Readonly<Record<Service, Limit | null>> = {
  hedra_questions: { per: 'session', calls: 2 },
  hedra_judge: { per: 'answer', calls: JUDGE_CALLS_PER_ANSWER },
  hedra_feedback: { per: 'answer', calls: 1 },
  hedra_speech: { per: 'session', calls: MAX_QUESTIONS },
  assemblyai_transcription: { per: 'answer', calls: 2, seconds: 180 },
  firecrawl_scrape: { per: 'session', calls: 1 },
  nothing: null,
};

const amounts = v.object({
  inputToken: v.optional(v.number()),
  outputToken: v.optional(v.number()),
  character: v.optional(v.number()),
  second: v.optional(v.number()),
  credit: v.optional(v.number()),
  call: v.optional(v.number()),
});

/** What a caller has to say before a call. */
const orderFields = {
  service,
  /** The most one call can use of every unit its price has a rate for. */
  worst: amounts,
  /** The model, for a service whose price is for one model. */
  model: v.optional(v.string()),
  /** The answer it is for, where the limit is for one answer. The session is then looked up. */
  answer: v.optional(v.id('answers')),
  /** The session it is for, where the limit is for one session. */
  session: v.optional(v.id('sessions')),
};
const order = v.object(orderFields);

/** What the caller of a service says before a call. */
export type Order = Infer<typeof order>;

/** The hold for several calls of one answer. */
const heldFields = { service, answer: v.id('answers') };
const held = v.object(heldFields);

/** What finds the hold for several calls again. */
export type Held = Infer<typeof held>;

/** A call that may be made now: its hold, and its place among the calls of that hold. */
const ticket = v.object({ hold: v.id('spendHolds'), call: v.number() });

/** Leave to make one call. */
export type Ticket = Infer<typeof ticket>;

/**
 * Says whether anything may still be spent on a day. It never says how much.
 *
 * The page names the day in UTC, such as `2026-12-24`, because a query is not run again when time
 * passes: an answer about "today" could outlive the day. True does not promise that the next call
 * fits. That is settled when the call is started.
 */
export const hasRoom = query({
  args: { day: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { day }) => {
    const cap = readCap(process.env.DAILY_SPEND_CAP_CENTS);
    return cap !== null && ((await findDay(ctx, day))?.committedMicros ?? 0) < cap;
  },
});

/** Holds the worst case of several calls for one answer, before the first of them is made. */
export const reserve = internalMutation({
  args: { ...orderFields, calls: v.number() },
  returns: v.id('spendHolds'),
  handler: async (ctx, { calls, ...wanted }) => (await openHold(ctx, wanted, calls))._id,
});

/** Holds the worst case of one call and starts it. */
export const startCall = internalMutation({
  args: orderFields,
  returns: ticket,
  handler: async (ctx, wanted) => await takeCall(ctx, await openHold(ctx, wanted, 1)),
});

/**
 * Starts one of the calls that `reserve` made room for.
 *
 * The hold is a promise of room and no more: the cap, the day and the session are looked at again.
 */
export const startHeldCall = internalMutation({
  args: heldFields,
  returns: ticket,
  handler: async (ctx, wanted) => {
    const holds = await listOpenHolds(ctx, wanted);
    const hold = holds.find(({ calls, callsMade }) => callsMade < calls);
    if (!hold) {
      throw new ConvexError('This interview has used all it may of one of its services.');
    }
    await requireLiveSession(ctx, hold.session);
    return await takeCall(ctx, await bringToToday(ctx, hold));
  },
});

/**
 * Writes down what a call used. The hold is settled when that was the last call it covers.
 *
 * It counts on the day of the hold, also when the session is gone and `removeHolds` has left the hold
 * for this alone. Such a hold is deleted with its last call. A call written down before changes
 * nothing.
 */
export const finishCall = internalMutation({
  args: { hold: v.id('spendHolds'), call: v.number(), used: amounts },
  returns: v.null(),
  handler: async (ctx, { hold: id, call, used }) => {
    const hold = await ctx.db.get(id);
    const price = hold && PRICES[hold.service];
    if (!price || !hold.callsOpen.includes(call)) {
      return null;
    }
    const callsOpen = hold.callsOpen.filter((other) => other !== call);
    const known = { callsOpen, knownMicros: hold.knownMicros + costOf(price, used) };
    const isLast = callsOpen.length === 0 && hold.callsMade === hold.calls;
    await changeHold(ctx, hold, known, isLast);
    if (!hold.session && callsOpen.length === 0) {
      await ctx.db.delete(id);
    }
    return null;
  },
});

/**
 * Settles the hold for several calls when no more will be made, which gives the rest of it back.
 *
 * A call still under way keeps its worst case until what it used is written down.
 */
export const close = internalMutation({
  args: heldFields,
  returns: v.null(),
  handler: async (ctx, wanted) => {
    for (const hold of await listOpenHolds(ctx, wanted)) {
      await changeHold(ctx, hold, {}, true);
    }
    return null;
  },
});

/**
 * Deletes what `removeHolds` left for calls that were under way and never said what they cost. They
 * stay in the total of their day at their worst case.
 */
export const clearHolds = internalMutation({
  args: { holds: v.array(v.id('spendHolds')) },
  returns: v.null(),
  handler: async (ctx, { holds }) => {
    for (const id of holds) {
      if (await ctx.db.get(id)) {
        await ctx.db.delete(id);
      }
    }
    return null;
  },
});

/**
 * Reads the cap.
 *
 * @param cents - The setting `DAILY_SPEND_CAP_CENTS`.
 * @returns The cap in millionths of a US dollar, or null when it allows no paid call.
 */
export function readCap(cents: string | undefined): number | null {
  const text = cents?.trim() ?? '';
  const cap = /^\d+(\.\d+)?$/.test(text) ? Math.floor(Number(text) * MICROS_PER_CENT) : 0;
  return cap > 0 && Number.isSafeInteger(cap) ? cap : null;
}

/**
 * Names the day of a moment, in UTC.
 *
 * @param moment - Milliseconds since 1970.
 * @returns The day, such as `2026-12-24`.
 */
export function dayOf(moment: number): string {
  return new Date(moment).toISOString().slice(0, 10);
}

/**
 * Finds what is kept about one day.
 *
 * @param ctx - The query or mutation that is running.
 * @param day - The day in UTC.
 */
export async function findDay(
  ctx: Pick<QueryCtx, 'db'>,
  day: string,
): Promise<Doc<'spendDays'> | null> {
  return await ctx.db
    .query('spendDays')
    .withIndex('by_day', (q) => q.eq('day', day))
    .unique();
}

/**
 * Finds the last day anything is kept about.
 *
 * @param ctx - The query or mutation that is running.
 */
async function findNewestDay(ctx: Pick<QueryCtx, 'db'>): Promise<Doc<'spendDays'> | null> {
  return await ctx.db.query('spendDays').withIndex('by_day').order('desc').first();
}

/**
 * Lists when the sessions of the last hour were started. The newest day alone keeps these times.
 *
 * @param ctx - The query or mutation that is running.
 */
export async function listRecentStarts(ctx: Pick<QueryCtx, 'db'>): Promise<number[]> {
  return keepRecent((await findNewestDay(ctx))?.recentStarts ?? []);
}

/**
 * Changes what is kept about one day, which starts empty.
 *
 * Every write drops the times of starting that are more than an hour old. A new day takes the rest
 * over from the day before, so that no older day keeps any.
 *
 * @param ctx - The mutation that is running.
 * @param day - Today in UTC, or an earlier day that is kept already.
 * @param change - The fields to change.
 */
export async function writeDay(
  ctx: MutationCtx,
  day: string,
  change: Partial<Pick<Doc<'spendDays'>, 'committedMicros' | 'recentStarts'>>,
): Promise<void> {
  const row = await findDay(ctx, day);
  if (row) {
    await ctx.db.patch(row._id, { recentStarts: keepRecent(row.recentStarts), ...change });
    return;
  }
  const newest = await findNewestDay(ctx);
  const recentStarts = keepRecent(newest?.recentStarts ?? []);
  if (newest) {
    await ctx.db.patch(newest._id, { recentStarts: [] });
  }
  await ctx.db.insert('spendDays', { day, committedMicros: 0, recentStarts, ...change });
}

/**
 * Drops the times that are an hour old or more.
 *
 * @param starts - When sessions were started.
 */
function keepRecent(starts: readonly number[]): number[] {
  const hourAgo = Date.now() - HOUR_MS;
  return starts.filter((start) => start > hourAgo);
}

/**
 * Settles and removes every hold of a session, for the mutation that deletes the session.
 *
 * Only what was held for calls that were never started is given back to its day. A hold with a call
 * still under way is closed and no longer names the session or the answer. It stays until
 * `finishCall` has written down its last call, or until `clearHolds` deletes it an hour from now.
 *
 * @param ctx - The mutation that is running.
 * @param session - The session.
 */
export async function removeHolds(ctx: MutationCtx, session: Id<'sessions'>): Promise<void> {
  const holds = await ctx.db
    .query('spendHolds')
    .withIndex('by_session', (q) => q.eq('session', session))
    .collect();
  const underWay: Id<'spendHolds'>[] = [];
  for (const hold of holds) {
    if (hold.settledMicros === undefined) {
      await changeHold(ctx, hold, {}, true);
    }
    if (hold.callsOpen.length === 0) {
      await ctx.db.delete(hold._id);
    } else {
      await ctx.db.patch(hold._id, { session: undefined, answer: undefined });
      underWay.push(hold._id);
    }
  }
  if (underWay.length > 0) {
    await ctx.scheduler.runAfter(LAST_SETTLEMENT_MS, internal.spend.clearHolds, {
      holds: underWay,
    });
  }
}

/**
 * Holds calls in the cap of today, or refuses them.
 *
 * @param ctx - The mutation that is running.
 * @param wanted - What is to be called, for whom, and the worst case of one call.
 * @param calls - How many calls to make room for.
 * @returns The hold.
 * @throws ConvexError when there is no cap, no price, no room, or no call left for the session.
 */
async function openHold(
  ctx: MutationCtx,
  wanted: Order,
  calls: number,
): Promise<Doc<'spendHolds'>> {
  if (!Number.isInteger(calls) || calls < 1) {
    throw new RangeError('A hold covers one call or more.');
  }
  const callMicros = worstCaseOf(findPrice(wanted), wanted.worst);
  const owner = await admit(ctx, wanted, calls);
  return await keepHold(ctx, { service: wanted.service, calls, callMicros, ...owner });
}

/**
 * Makes room in the cap of today and writes down the hold that takes it.
 *
 * @param ctx - The mutation that is running.
 * @param wanted - The service, how many calls, the worst case of one, and whom they are for.
 * @returns The hold.
 * @throws ConvexError when there is no cap or no room.
 */
async function keepHold(
  ctx: MutationCtx,
  wanted: Pick<Doc<'spendHolds'>, 'service' | 'calls' | 'callMicros' | 'session' | 'answer'>,
): Promise<Doc<'spendHolds'>> {
  const heldMicros = wanted.calls * wanted.callMicros;
  const day = await takeRoom(ctx, heldMicros);
  const id = await ctx.db.insert('spendHolds', {
    ...wanted,
    day,
    callsMade: 0,
    callsOpen: [],
    heldMicros,
    knownMicros: 0,
  });
  const hold = await ctx.db.get(id);
  if (!hold) {
    throw new Error('A hold was written and cannot be read.');
  }
  return hold;
}

/**
 * Looks at the cap as it is set now and at the total of today, and adds to that total.
 *
 * Every call passes here in the mutation that starts it, whichever way it takes to a provider.
 *
 * @param ctx - The mutation that is running.
 * @param micros - What to add, or 0 for a call that the total of today holds already.
 * @returns Today, in UTC.
 * @throws ConvexError when there is no cap, or when the total would be over it.
 */
async function takeRoom(ctx: MutationCtx, micros: number): Promise<string> {
  const cap = readCap(process.env.DAILY_SPEND_CAP_CENTS);
  if (cap === null) {
    // The person reads a sentence without the name of a setting. Whoever can set it reads the log.
    console.error('DAILY_SPEND_CAP_CENTS is not set to an amount, so nothing is paid for.');
    throw new ConvexError(
      'momus cannot use its paid services, because the most it may spend in a day has not been set.',
    );
  }
  const today = dayOf(Date.now());
  const committedMicros = ((await findDay(ctx, today))?.committedMicros ?? 0) + micros;
  if (committedMicros > cap) {
    throw new ConvexError(
      'momus has reached what it may spend today. Try again after 00:00 UTC, which is 08:00 in Singapore.',
    );
  }
  if (micros > 0) {
    await writeDay(ctx, today, { committedMicros });
  }
  return today;
}

/**
 * Makes sure that today has room for what is left of a hold.
 *
 * A hold of today is in the total already. What an earlier day kept for calls that were not made
 * counts against today instead, in a hold of its own. The calls that were made stay where they are.
 *
 * @param ctx - The mutation that is running.
 * @param hold - A hold with a call left.
 * @returns The hold of today to take the call from.
 * @throws ConvexError when there is no cap or no room. Nothing is moved then.
 */
async function bringToToday(ctx: MutationCtx, hold: Doc<'spendHolds'>): Promise<Doc<'spendHolds'>> {
  if (hold.day === dayOf(Date.now())) {
    await takeRoom(ctx, 0);
    return hold;
  }
  const { service: name, calls, callsMade, callMicros, session, answer } = hold;
  await changeHold(ctx, hold, { calls: callsMade, heldMicros: callsMade * callMicros }, true);
  return await keepHold(ctx, {
    service: name,
    calls: calls - callsMade,
    callMicros,
    ...(session && { session }),
    ...(answer && { answer }),
  });
}

/**
 * Finds the price of a service, for the model it will be called with.
 *
 * @param wanted - What is to be called.
 * @throws ConvexError when the price is not known.
 */
function findPrice({ service: name, model }: Order): Price {
  const price = PRICES[name];
  if (!price || price.model !== model) {
    console.error(`${name} has no price, so it cannot be called.`);
    throw new ConvexError('momus cannot use one of its services, because it has no price for it.');
  }
  return price;
}

/**
 * Checks the limits for one session.
 *
 * @param ctx - The mutation that is running.
 * @param wanted - What is to be called, and for whom.
 * @param calls - How many calls are asked for.
 * @returns The session and the answer the hold belongs to, if any.
 * @throws ConvexError when the session is over or has no such call left.
 */
async function admit(
  ctx: MutationCtx,
  wanted: Order,
  calls: number,
): Promise<{ session?: Id<'sessions'>; answer?: Id<'answers'> }> {
  const limit = LIMITS[wanted.service];
  if (!limit) {
    if (wanted.session || wanted.answer) {
      throw new Error(`${wanted.service} is for no session.`);
    }
    return {};
  }
  const id = wanted[limit.per];
  if (!id) {
    throw new Error(`${wanted.service} needs its ${limit.per}.`);
  }
  if (limit.seconds !== undefined && (wanted.worst.second ?? 0) > limit.seconds) {
    throw new Error(`${wanted.service} may last ${limit.seconds} seconds at most.`);
  }
  const answer = limit.per === 'answer' && wanted.answer ? await ctx.db.get(wanted.answer) : null;
  const session = await requireLiveSession(
    ctx,
    limit.per === 'answer' ? answer?.session : wanted.session,
  );
  const holds = answer
    ? await listHolds(ctx, { service: wanted.service, answer: answer._id })
    : await ctx.db
        .query('spendHolds')
        .withIndex('by_session', (q) => q.eq('session', session._id).eq('service', wanted.service))
        .collect();
  const covered = holds.reduce((total, hold) => total + hold.calls, 0);
  if (covered + calls > limit.calls) {
    throw new ConvexError('This interview has used all it may of one of its services.');
  }
  return { session: session._id, ...(answer && { answer: answer._id }) };
}

/**
 * Reads a session that calls may still be made for.
 *
 * @param ctx - The mutation that is running.
 * @param id - The session, or nothing when the answer that names it is gone.
 * @throws ConvexError when the session is finished, has run out or has been deleted.
 */
async function requireLiveSession(
  ctx: MutationCtx,
  id: Id<'sessions'> | undefined,
): Promise<Doc<'sessions'>> {
  const session = id ? await ctx.db.get(id) : null;
  if (!session || session.state.stage === 'finished' || session.expiresAt <= Date.now()) {
    throw new ConvexError('This interview has ended or its two hours are up.');
  }
  return session;
}

/**
 * Starts the next call of a hold.
 *
 * @param ctx - The mutation that is running.
 * @param hold - A hold with a call left.
 */
async function takeCall(ctx: MutationCtx, hold: Doc<'spendHolds'>): Promise<Ticket> {
  const call = hold.callsMade;
  await ctx.db.patch(hold._id, { callsMade: call + 1, callsOpen: [...hold.callsOpen, call] });
  return { hold: hold._id, call };
}

/**
 * Lists the holds of an answer for one service.
 *
 * @param ctx - The mutation that is running.
 * @param wanted - The answer and the service.
 */
async function listHolds(ctx: MutationCtx, wanted: Held): Promise<Doc<'spendHolds'>[]> {
  return await ctx.db
    .query('spendHolds')
    .withIndex('by_answer', (q) => q.eq('answer', wanted.answer).eq('service', wanted.service))
    .collect();
}

/**
 * Lists those holds of an answer for one service that are not settled.
 *
 * @param ctx - The mutation that is running.
 * @param wanted - The answer and the service.
 */
async function listOpenHolds(ctx: MutationCtx, wanted: Held): Promise<Doc<'spendHolds'>[]> {
  const holds = await listHolds(ctx, wanted);
  return holds.filter((hold) => hold.settledMicros === undefined);
}

/**
 * Changes a hold, and the total of its day by the same amount. Nothing else gives room back.
 *
 * @param ctx - The mutation that is running.
 * @param hold - The hold as it is kept now.
 * @param known - What has become known about its calls, or how many it still covers.
 * @param settles - Whether no more calls will be started on it.
 */
async function changeHold(
  ctx: MutationCtx,
  hold: Doc<'spendHolds'>,
  known: Partial<Pick<Doc<'spendHolds'>, 'calls' | 'callsOpen' | 'heldMicros' | 'knownMicros'>>,
  settles: boolean,
): Promise<void> {
  const next = { ...hold, ...known };
  const isSettled = settles || hold.settledMicros !== undefined;
  const settledMicros = isSettled
    ? next.knownMicros + next.callsOpen.length * next.callMicros
    : undefined;
  await ctx.db.patch(hold._id, { ...known, settledMicros });
  const day = await findDay(ctx, hold.day);
  const difference = countHold({ ...next, settledMicros }) - countHold(hold);
  if (day && difference !== 0) {
    await writeDay(ctx, hold.day, { committedMicros: day.committedMicros + difference });
  }
}

/**
 * Says what a hold counts for in the total of its day.
 *
 * @param hold - The hold.
 * @returns What it was settled at. Before that, all that was held, or more if its calls cost more.
 */
function countHold(hold: Omit<Doc<'spendHolds'>, '_id' | '_creationTime'>): number {
  const unknown = hold.calls - hold.callsMade + hold.callsOpen.length;
  return (
    hold.settledMicros ?? Math.max(hold.heldMicros, hold.knownMicros + unknown * hold.callMicros)
  );
}
