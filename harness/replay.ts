import {
  askJudge,
  type Counts,
  type JudgeOutcome,
  NudgeEngine,
  type TrialLine,
} from '../shared/nudge/engine.ts';
import { RULES } from '../shared/nudge/rules.ts';
import type { Judge, JudgeInput, Nudge, Word } from '../shared/nudge/types.ts';
import { checkedLine } from '../shared/nudge/line.ts';
import { redact } from '../shared/redact/redact.ts';
import type { LabelledAnswer } from './fixtures.ts';

/** How long after it was spoken a group of words arrives, as in a live transcript. */
const TRANSCRIPT_DELAY_MS = 300;
/** How many words arrive together, in turn. */
const GROUP_SIZES = [3, 4, 5] as const;
const SMALLEST_GROUP = Math.min(...GROUP_SIZES);
const LARGEST_GROUP = Math.max(...GROUP_SIZES);
/** How often the engine is told the time. */
const STEP_MS = 10;
/** What a call comes to when its time is up. */
const TIMED_OUT = { failure: 'timeout', reason: 'No reply in time.' } as const;

/** Times from the last word, on the simulated clock. Display is the engine event. */
export interface ReplayLine extends Pick<TrialLine, 'id' | 'draft' | 'fallback'> {
  readonly nudge: Nudge;
  readonly askMs: number;
  readonly replyMs: number;
  readonly displayMs: number;
  readonly stopMs: number | null;
}

/** What came of playing one answer to the engine. */
export interface Replay {
  readonly answer: LabelledAnswer;
  readonly nudges: readonly Nudge[];
  readonly counts: Counts;
  readonly lines?: readonly ReplayLine[];
  /** How long each call took, in milliseconds. */
  readonly callTimes: readonly number[];
  /** Why calls were lost, one entry for each. */
  readonly reasons: readonly string[];
}

/** Words that arrive together. */
export interface Delivery {
  readonly at: number;
  /** How many words of the answer are known once it has arrived. */
  readonly count: number;
}

/** A call whose time has been measured but has not yet passed on the clock of the answer. */
interface Reply {
  readonly id: number;
  readonly at: number;
  readonly outcome: JudgeOutcome;
}

/**
 * Splits a run of speech into groups of three to five words.
 *
 * @param length - How many words the run has.
 * @returns The size of each group. A run of one or two words is a group of its own.
 */
function groupSizes(length: number): number[] {
  const sizes: number[] = [];
  let left = length;
  while (left > LARGEST_GROUP) {
    const next = GROUP_SIZES[sizes.length % GROUP_SIZES.length] as number;
    // Never leave a rest that is too small to be a group.
    const size = Math.min(next, left - SMALLEST_GROUP);
    sizes.push(size);
    left -= size;
  }
  return left > 0 ? [...sizes, left] : sizes;
}

/**
 * Works out when the words of an answer arrive. When the person goes quiet, the words still held
 * back are sent, so no group reaches across a silence.
 *
 * @param words - Every word of the answer.
 * @returns The deliveries, in order.
 */
export function planDeliveries(words: readonly Word[]): Delivery[] {
  const deliveries: Delivery[] = [];
  let from = 0;
  for (const [index, word] of words.entries()) {
    const next = words[index + 1];
    if (next && next.start - word.end < TRANSCRIPT_DELAY_MS) {
      continue;
    }
    for (const size of groupSizes(index + 1 - from)) {
      from += size;
      deliveries.push({ at: (words[from - 1] as Word).end + TRANSCRIPT_DELAY_MS, count: from });
    }
  }
  return deliveries;
}

/**
 * Asks the judge and measures how long it takes.
 *
 * @param judge - Who to ask.
 * @param input - What to ask.
 * @param now - The clock to measure with, in milliseconds.
 * @returns What came of it, and the time it took.
 */
async function timeCall(
  judge: Judge,
  input: JudgeInput,
  now: () => number,
): Promise<{ outcome: JudgeOutcome; took: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RULES.giveUpMs);
  const askedAt = now();
  try {
    const outcome = await askJudge(judge, input, controller.signal);
    const took = now() - askedAt;
    return { outcome: took >= RULES.giveUpMs ? TIMED_OUT : outcome, took };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Plays a labelled answer to the nudge engine on a simulated clock. The clock stands still while
 * the judge is asked; the time that took is then added before the reply counts, so the engine sees
 * the words spoken meanwhile.
 *
 * @param answer - The answer to play.
 * @param judge - Who says what has been said.
 * @param now - The clock that times the judge, in milliseconds.
 * @returns The nudges shown, and what was counted.
 */
export async function replay(
  answer: LabelledAnswer,
  judge: Judge,
  now: () => number,
  trial: boolean | 'stops' = false,
): Promise<Replay> {
  if (trial && answer.origin !== 'written')
    throw new Error('The trial takes only written answers.');
  const lines: ReplayLine[] = [];
  const { words, answerEndsAt } = answer;
  const engine = new NudgeEngine({
    question: answer.question,
    asks: answer.asks,
    trial: trial && { checkedLine, redact, stopTopicsOnly: trial === 'stops' },
  });
  const deliveries = planDeliveries(words);
  const nudges: Nudge[] = [];
  const callTimes: number[] = [];
  const reasons: string[] = [];
  let reply = null as Reply | null;
  let step = 0;
  let speaking = 0;

  while (step <= answerEndsAt || engine.waiting) {
    const at = Math.min(step, deliveries[0]?.at ?? step, reply?.at ?? step);
    if (at === step) {
      step += STEP_MS;
    }
    while ((words[speaking]?.end ?? Number.POSITIVE_INFINITY) < at) {
      speaking++;
    }
    if (at < answerEndsAt) {
      if ((words[speaking]?.start ?? Number.POSITIVE_INFINITY) <= at) {
        engine.sound(at);
      }
    } else {
      engine.end(answerEndsAt);
    }
    if (deliveries[0]?.at === at) {
      engine.hear(words.slice(0, deliveries.shift()?.count));
    }
    if (reply?.at === at) {
      engine.reply(reply.id, reply.outcome, at);
      if ('failure' in reply.outcome) {
        reasons.push(reply.outcome.reason);
      }
      reply = null;
    }
    for (const event of engine.tick(at)) {
      if (event.type === 'nudge') {
        const { nudge, trial: detail } = event;
        nudges.push(nudge);
        if (detail) {
          const { id, askedAt, repliedAt, draft, stopOpensAt, fallback } = detail;
          const end = (words[nudge.afterWord] as Word).end;
          lines.push({
            id,
            nudge,
            draft,
            fallback,
            askMs: askedAt - end,
            replyMs: repliedAt - end,
            displayMs: nudge.shownAt - end,
            stopMs: stopOpensAt === null ? null : stopOpensAt - end,
          });
        }
      } else if (event.type === 'giveUp') {
        reasons.push(TIMED_OUT.reason);
        reply = null;
      } else {
        const { outcome, took } = await timeCall(judge, event.input, now);
        callTimes.push(took);
        reply = { id: event.id, at: at + took, outcome };
      }
    }
  }
  return { answer, nudges, counts: engine.counts, callTimes, reasons, ...(trial ? { lines } : {}) };
}
