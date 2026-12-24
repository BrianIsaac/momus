import { describe, expect, it } from 'vitest';
import { askJudge, type JudgeOutcome, NudgeEngine } from '../../../shared/nudge/engine.ts';
import {
  type Judge,
  JudgeFailure,
  type Nudge,
  type Part,
  type Said,
  type Word,
} from '../../../shared/nudge/types.ts';

const NOTHING_SAID: Said = { ownPart: null, specifics: null, result: null };
const ALL_PARTS: readonly Part[] = ['ownPart', 'specifics', 'result'];
const INPUT = { question: 'What happened?', asks: ALL_PARTS, heard: 'Well.' };

/**
 * Makes an answer of numbered words, spoken evenly, that ends at a given time.
 *
 * @param from - When the first word begins.
 * @param until - When the last word ends.
 * @param count - How many words.
 * @param name - What each word starts with.
 * @returns The words, with a tenth of each slot left silent.
 */
function speak(from: number, until: number, count = 60, name = 'word'): Word[] {
  const slot = (until - from) / (count - 0.1);
  return Array.from({ length: count }, (_, index) => ({
    text: `${name}${index}`,
    start: from + index * slot,
    end: index === count - 1 ? until : from + (index + 0.9) * slot,
  }));
}

/**
 * Puts a plain marker of a result into an answer.
 *
 * @param words - The answer.
 * @param last - The index of the last word of the marker.
 * @returns The answer with three of its words changed.
 */
function markResult(words: readonly Word[], last: number): Word[] {
  const marker = ['in', 'the', 'end'];
  return words.map((word, index) => ({ ...word, text: marker[index - last + 2] ?? word.text }));
}

/** Drives an engine on a clock of its own and answers its questions as a test says. */
class Driver {
  readonly engine: NudgeEngine;
  readonly nudges: Nudge[] = [];
  readonly asked: { id: number; at: number; heard: string }[] = [];
  readonly givenUp: number[] = [];
  readonly #answer: (call: number) => { outcome: JudgeOutcome; after: number };
  #replies: { id: number; outcome: JudgeOutcome; at: number }[] = [];
  #now = 0;

  /**
   * @param said - What the judge replies, or a function of the number of the call.
   * @param after - How long the judge takes.
   * @param asks - The parts the question asks for.
   */
  constructor(
    said: Said | JudgeOutcome | ((call: number) => { outcome: JudgeOutcome; after: number }),
    after = 400,
    asks = ALL_PARTS,
  ) {
    this.engine = new NudgeEngine({ question: 'What happened?', asks });
    this.#answer =
      typeof said === 'function'
        ? said
        : () => ({ outcome: 'ownPart' in said ? { said } : said, after });
  }

  /**
   * Lets time pass.
   *
   * @param until - When to stop, included.
   */
  run(until: number): void {
    for (; this.#now <= until; this.#now += 10) {
      const now = this.#now;
      for (const reply of this.#replies.filter(({ at }) => at <= now)) {
        this.engine.reply(reply.id, reply.outcome, reply.at);
      }
      this.#replies = this.#replies.filter(({ at }) => at > now);
      for (const event of this.engine.tick(now)) {
        if (event.type === 'nudge') {
          this.nudges.push(event.nudge);
        } else if (event.type === 'giveUp') {
          this.givenUp.push(event.id);
        } else {
          this.asked.push({ id: event.id, at: now, heard: event.input.heard });
          const { outcome, after } = this.#answer(this.asked.length);
          this.#replies.push({ id: event.id, outcome, at: now + after });
        }
      }
    }
  }

  /**
   * Hands over words that all ended before a pause, then lets the pause run.
   *
   * @param words - The whole answer so far.
   * @param until - When to stop.
   */
  pause(words: Word[], until: number): void {
    this.#now = Math.ceil((words.at(-1)?.end ?? 0) / 10) * 10;
    this.engine.hear(words);
    this.run(until);
  }
}

describe('a stall with a part missing', () => {
  it('shows the nudge once the silence is long enough, whichever is slower', () => {
    const quick = new Driver(NOTHING_SAID, 100);
    quick.pause(speak(0, 26_000), 30_000);
    const slow = new Driver(NOTHING_SAID, 900);
    slow.pause(speak(0, 26_000), 30_000);

    expect(quick.nudges).toEqual([
      {
        kind: 'missing_own_part',
        sentence: 'Say what you did yourself.',
        afterWord: 59,
        shownAt: 27_200,
      },
    ]);
    expect(slow.nudges.map(({ shownAt }) => shownAt)).toEqual([27_500]);
  });

  it('asks the judge at 600 ms, once in a pause, with the words so far', () => {
    const driver = new Driver(NOTHING_SAID);
    const words = speak(0, 26_000);
    driver.pause(words, 40_000);

    expect(driver.asked).toEqual([
      { id: 1, at: 26_600, heard: words.map(({ text }) => text).join(' ') },
    ]);
    expect(driver.engine.counts.calls).toBe(1);
  });

  it('counts time from the first word, not from the start of the clock', () => {
    const driver = new Driver(NOTHING_SAID);
    driver.pause(speak(5_000, 26_000), 30_000);

    expect(driver.nudges).toEqual([]);
  });

  it('says nothing before 50 words', () => {
    const few = new Driver(NOTHING_SAID);
    few.pause(speak(0, 45_000, 49), 50_000);
    const enough = new Driver(NOTHING_SAID);
    enough.pause(speak(0, 45_000, 50), 50_000);

    expect(few.nudges).toEqual([]);
    expect(enough.nudges).toHaveLength(1);
  });

  it('says nothing at a breath', () => {
    const driver = new Driver(NOTHING_SAID, 100);
    const before = speak(0, 26_000);
    driver.pause(before, 27_150);
    driver.engine.hear([...before, ...speak(27_100, 27_150, 1)]);
    driver.run(27_700);

    expect(driver.nudges).toEqual([]);
  });
});

describe('which nudge it is', () => {
  const words = speak(0, 45_000);

  it.each([
    ['the first missing part in the order of the table', {}, 'missing_own_part'],
    ['the next one when the first is said', { ownPart: 'word3 word4' }, 'missing_specifics'],
    [
      'the result when all else is said',
      { ownPart: 'word3', specifics: 'word7' },
      'missing_result',
    ],
  ])('is %s', (_, said, kind) => {
    const driver = new Driver({ ...NOTHING_SAID, ...said });
    driver.pause(words, 48_000);

    expect(driver.nudges.map((nudge) => nudge.kind)).toEqual([kind]);
  });

  it('is none when everything is said', () => {
    const driver = new Driver({ ownPart: 'word1', specifics: 'word2', result: 'word3' });
    driver.pause(words, 48_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts.late).toBe(0);
  });

  it('is none for a part the question does not ask for', () => {
    const driver = new Driver({ ...NOTHING_SAID, specifics: 'word2' }, 400, ['specifics']);
    driver.pause(words, 48_000);
    driver.pause([...words, ...speak(48_100, 85_000, 60, 'more')], 88_000);

    expect(driver.nudges).toEqual([]);
  });

  it('is none for a part whose time has not come', () => {
    const driver = new Driver({ ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' });
    driver.pause(speak(0, 37_000), 42_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts.late).toBe(0);
  });

  it('is none when the answer has a plain marker of a result, whatever the judge says', () => {
    const driver = new Driver({ ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' });
    driver.pause([...speak(0, 44_000), ...speak(44_100, 45_000, 3, 'x')], 45_010);
    const marked = new Driver({ ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' });
    const marker = ['As', 'a', 'result,'].map((text, index) => ({
      text,
      start: 44_100 + index * 300,
      end: 44_380 + index * 300,
    }));
    marked.pause([...speak(0, 44_000), ...marker], 48_000);
    driver.run(48_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['missing_result']);
    expect(marked.nudges).toEqual([]);
  });
});

describe('from 90 seconds', () => {
  it('asks only for an end, when the result is unsaid', () => {
    const driver = new Driver(NOTHING_SAID);
    driver.pause(speak(0, 91_000), 94_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['wrap_up']);
  });

  it.each([
    [39, []],
    [40, ['wrap_up']],
  ])('with %i words since the result, shows %j', (since, kinds) => {
    const driver = new Driver({ ...NOTHING_SAID, result: `word${99 - since}` });
    driver.pause(speak(0, 91_000, 100), 94_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(kinds);
  });
});

describe('from 90 seconds, on a question that asks for no result', () => {
  const asks: readonly Part[] = ['ownPart', 'specifics'];
  const first = speak(0, 91_000, 100);
  const second = [...first, ...speak(94_000, 120_000, 60, 'more')];

  it.each([
    { asks, said: NOTHING_SAID },
    { asks, said: { ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' } },
    { asks: ['specifics'] as const, said: NOTHING_SAID },
  ])('asks for an end when $asks are asked for and $said is said', ({ asks, said }) => {
    const driver = new Driver(said, 400, asks);
    driver.pause(first, 93_900);

    expect(driver.nudges).toEqual([
      {
        kind: 'wrap_up',
        sentence: 'Time to finish: land it in one sentence.',
        afterWord: 99,
        shownAt: 92_200,
      },
    ]);
  });

  it('asks for it once', () => {
    const driver = new Driver(NOTHING_SAID, 400, asks);
    driver.pause(first, 93_900);
    driver.pause(second, 123_000);

    expect(driver.nudges.map(({ afterWord }) => afterWord)).toEqual([99]);
  });

  it.each([
    [39, []],
    [40, ['wrap_up']],
  ])('with %i words since a plain marker of a result, shows %j', (since, kinds) => {
    const driver = new Driver(NOTHING_SAID, 400, asks);
    driver.pause(markResult(first, 99 - since), 94_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(kinds);
  });

  it('holds it back after such a marker also when the pause began before 90 seconds', () => {
    const words = speak(0, 88_500, 100);
    const said = { ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' };
    const plain = new Driver(said, 400, asks);
    plain.pause(words, 93_000);
    const marked = new Driver(said, 400, asks);
    marked.pause(markResult(words, 80), 93_000);

    expect(plain.nudges.map(({ shownAt }) => shownAt)).toEqual([90_000]);
    expect(marked.asked).toHaveLength(1);
    expect(marked.nudges).toEqual([]);
  });

  it.each([
    ['fails', { failure: 'error', reason: 'It broke.' }, 400],
    ['is slow', { said: NOTHING_SAID }, 1_500],
    ['is unsure', { said: { ...NOTHING_SAID, ownPart: 'made up' } }, 400],
  ] as const)('puts it off to a later pause when the call %s', (_, outcome, after) => {
    const driver = new Driver(
      (call) => (call === 1 ? { outcome, after } : { outcome: { said: NOTHING_SAID }, after: 400 }),
      400,
      asks,
    );
    driver.pause(first, 93_900);
    driver.pause(second, 123_000);

    expect(driver.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual([
      ['wrap_up', 159],
    ]);
  });

  it('puts it off while another nudge is less than 20 seconds old', () => {
    const early = speak(0, 75_000, 80);
    const soon = [...early, ...speak(78_000, 91_000, 20, 'soon')];
    const driver = new Driver(NOTHING_SAID, 400, asks);
    driver.pause(early, 77_900);
    driver.pause(soon, 93_900);
    driver.pause([...soon, ...speak(94_000, 100_000, 20, 'later')], 103_000);

    expect(driver.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual([
      ['missing_own_part', 79],
      ['wrap_up', 119],
    ]);
  });

  it('never asks for it after two nudges, or at a breath', () => {
    const early = speak(0, 45_000);
    const next = [...early, ...speak(48_000, 69_000, 60, 'next')];
    const twice = new Driver(
      (call) => ({
        outcome: { said: { ...NOTHING_SAID, ownPart: call > 1 ? 'word1' : null } },
        after: 400,
      }),
      400,
      asks,
    );
    twice.pause(early, 47_900);
    twice.pause(next, 71_900);
    twice.pause([...next, ...speak(72_000, 95_000, 60, 'last')], 98_000);
    const breath = new Driver(NOTHING_SAID, 400, asks);
    breath.pause(first, 91_900);
    breath.engine.hear([...first, ...speak(91_900, 100_000, 20, 'more')]);
    breath.run(100_500);

    expect(twice.nudges.map(({ kind }) => kind)).toEqual(['missing_own_part', 'missing_specifics']);
    expect(breath.nudges).toEqual([]);
  });
});

describe('how often it speaks', () => {
  /**
   * Plays an answer that stalls after each of some times.
   *
   * @param driver - The driver to play it on.
   * @param stalls - When each stretch of speech ends. Three seconds of silence follow.
   */
  function stallAt(driver: Driver, stalls: number[]): void {
    let words: Word[] = [];
    let from = 0;
    for (const [index, until] of stalls.entries()) {
      words = [...words, ...speak(from, until, 60, `part${index}x`)];
      driver.pause(words, until + 2_900);
      from = until + 3_000;
    }
  }

  it('shows each kind once and does not move down the list', () => {
    const driver = new Driver(NOTHING_SAID);
    stallAt(driver, [26_000, 50_000, 75_000]);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['missing_own_part']);
  });

  it('leaves 20 seconds between two', () => {
    const said = (call: number) => ({
      outcome: { said: call === 1 ? NOTHING_SAID : { ...NOTHING_SAID, ownPart: 'part0x1' } },
      after: 400,
    });
    const soon = new Driver(said);
    stallAt(soon, [26_000, 45_100]);
    const later = new Driver(said);
    stallAt(later, [26_000, 45_900]);

    expect(soon.nudges).toHaveLength(1);
    expect(soon.engine.counts.late).toBe(0);
    expect(later.nudges.map(({ kind }) => kind)).toEqual(['missing_own_part', 'missing_specifics']);
    expect(later.nudges.map(({ shownAt }) => shownAt)).toEqual([27_200, 47_200]);
  });

  it('stops at two', () => {
    const driver = new Driver((call) => ({
      outcome: {
        said: {
          ownPart: call > 1 ? 'part0x1' : null,
          specifics: call > 2 ? 'part0x2' : null,
          result: null,
        },
      },
      after: 400,
    }));
    stallAt(driver, [26_000, 50_000, 75_000, 95_000]);

    expect(driver.nudges).toHaveLength(2);
  });

  it('asks the judge no more than 15 times', () => {
    const driver = new Driver({ ownPart: 'part0x1', specifics: 'part0x2', result: 'part0x3' });
    stallAt(
      driver,
      Array.from({ length: 23 }, (_, index) => 2_000 + index * 4_000),
    );

    // The six stalls before 23 seconds could earn nothing, so they cost none of the fifteen.
    expect(driver.asked.map(({ at }) => at)).toEqual(
      Array.from({ length: 15 }, (_, index) => 26_600 + index * 4_000),
    );
    expect(driver.engine.counts.calls).toBe(15);
  });

  it('has one question open at a time', () => {
    const driver = new Driver(NOTHING_SAID, 2_500);
    const first = speak(0, 45_000);
    driver.pause(first, 45_900);
    driver.pause([...first, ...speak(46_000, 46_500, 2, 'next')], 47_600);

    expect(driver.asked).toHaveLength(1);
  });
});

describe('speech that goes on', () => {
  const before = speak(0, 26_000);

  /**
   * Replies at 27,800 after some words that began once the stall was reached.
   *
   * @param count - How many words were spoken meanwhile.
   * @returns The driver, after the reply.
   */
  function resumeWith(count: number): Driver {
    const driver = new Driver(NOTHING_SAID, 1_200);
    driver.pause(before, 27_250);
    driver.engine.hear([...before, ...speak(27_250, 27_700, count, 'more')]);
    driver.run(28_400);
    return driver;
  }

  it('still allows a nudge over three words', () => {
    expect(resumeWith(3).nudges.map(({ afterWord }) => afterWord)).toEqual([59]);
  });

  it('drops it over four, and counts it apart from what is lost', () => {
    const driver = resumeWith(4);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts).toMatchObject({ overSpeech: 1, late: 0 });
  });

  it('counts one that is late as well as over speech as late', () => {
    const driver = new Driver(NOTHING_SAID, 1_600);
    driver.pause(before, 27_250);
    driver.engine.hear([...before, ...speak(27_250, 28_000, 5, 'more')]);
    driver.run(28_400);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts).toMatchObject({ overSpeech: 0, late: 1 });
  });

  it('is believed when only the microphone has noticed it', () => {
    const driver = new Driver(NOTHING_SAID, 100);
    driver.engine.hear(before);
    for (let at = 26_010; at < 40_000; at += 10) {
      driver.engine.sound(at);
      expect(driver.engine.tick(at)).toEqual([]);
    }
  });

  it('starts the silence again after a sound, and never makes a nudge late', () => {
    const early = new Driver(NOTHING_SAID, 100);
    early.pause(before, 26_300);
    early.engine.sound(26_310);
    early.run(30_000);
    const late = new Driver(NOTHING_SAID, 100);
    late.pause(before, 26_900);
    late.engine.sound(26_910);
    late.run(30_000);

    expect(early.nudges.map(({ shownAt }) => shownAt)).toEqual([27_510]);
    expect(late.nudges).toEqual([]);
    expect(late.engine.counts.late).toBe(0);
  });
});

describe('a call is made only where a nudge could come', () => {
  /**
   * Plays one pause.
   *
   * @param words - The words before it.
   * @param asks - The parts the question asks for. None of them has been said.
   * @returns How many calls were made, and when each nudge was shown.
   */
  function pauseAfter(words: Word[], asks = ALL_PARTS): { calls: number; shownAt: number[] } {
    const driver = new Driver(NOTHING_SAID, 400, asks);
    driver.pause(words, (words.at(-1)?.end ?? 0) + 3_000);
    return {
      calls: driver.engine.counts.calls,
      shownAt: driver.nudges.map(({ shownAt }) => shownAt),
    };
  }

  it.each([
    { part: 'ownPart', from: 25_000 },
    { part: 'specifics', from: 30_000 },
    { part: 'result', from: 40_000 },
  ] as const)('not before $part may be asked for, at $from ms', ({ part, from }) => {
    expect(pauseAfter(speak(0, from - 2_010), [part])).toEqual({ calls: 0, shownAt: [] });
    expect(pauseAfter(speak(0, from - 2_000), [part])).toEqual({ calls: 1, shownAt: [from] });
  });

  it('not before 50 words', () => {
    expect(pauseAfter(speak(0, 45_000, 49)).calls).toBe(0);
    expect(pauseAfter(speak(0, 45_000, 50)).calls).toBe(1);
  });

  it('not when the only nudge it could earn has been shown, until an end may be asked for', () => {
    const first = speak(0, 26_000);
    const second = [...first, ...speak(30_000, 87_990, 60, 'next')];
    const third = [...first, ...speak(30_000, 88_000, 60, 'next')];
    const early = new Driver(NOTHING_SAID, 400, ['ownPart']);
    early.pause(first, 29_000);
    early.pause(second, 91_000);
    const later = new Driver(NOTHING_SAID, 400, ['ownPart']);
    later.pause(first, 29_000);
    later.pause(third, 91_000);
    later.pause([...third, ...speak(92_000, 120_000, 60, 'last')], 123_000);

    expect(early.asked.map(({ at }) => at)).toEqual([26_600]);
    expect(later.asked.map(({ at }) => at)).toEqual([26_600, 88_600]);
    expect(later.nudges.map(({ kind, shownAt }) => [kind, shownAt])).toEqual([
      ['missing_own_part', 27_200],
      ['wrap_up', 90_000],
    ]);
  });

  it('but still when another nudge could be the one, whatever was shown before', () => {
    const driver = new Driver(NOTHING_SAID);
    const first = speak(0, 26_000);
    driver.pause(first, 29_000);
    driver.pause([...first, ...speak(30_000, 50_000, 60, 'next')], 53_000);

    expect(driver.asked).toHaveLength(2);
    expect(driver.nudges).toHaveLength(1);
  });

  it('not when 20 seconds since the last nudge cannot pass in time', () => {
    const first = speak(0, 26_000);
    const [soon, later] = [45_190, 45_200].map((until) => {
      const driver = new Driver((call) => ({
        outcome: { said: call === 1 ? NOTHING_SAID : { ...NOTHING_SAID, ownPart: 'word1' } },
        after: 400,
      }));
      driver.pause(first, 29_000);
      driver.pause([...first, ...speak(30_000, until, 60, 'next')], 48_500);
      return driver;
    }) as [Driver, Driver];

    expect(soon.asked).toHaveLength(1);
    expect(later.asked).toHaveLength(2);
    expect(later.nudges.map(({ shownAt }) => shownAt)).toEqual([27_200, 47_200]);
  });

  it('not when those 20 seconds end after 90, and an end is not due', () => {
    const first = speak(0, 69_000);
    const driver = new Driver(NOTHING_SAID);
    driver.pause(first, 72_000);
    driver.pause(markResult([...first, ...speak(73_000, 88_500, 20, 'next')], 70), 92_000);

    expect(driver.nudges.map(({ shownAt }) => shownAt)).toEqual([70_200]);
    expect(driver.asked).toHaveLength(1);
  });

  it('not after two nudges', () => {
    const driver = new Driver((call) => ({
      outcome: { said: { ...NOTHING_SAID, ownPart: call > 1 ? 'word1' : null } },
      after: 400,
    }));
    const first = speak(0, 26_000);
    const second = [...first, ...speak(30_000, 50_000, 60, 'next')];
    driver.pause(first, 29_000);
    driver.pause(second, 53_000);
    driver.pause([...second, ...speak(54_000, 95_000, 60, 'last')], 98_000);

    expect(driver.nudges).toHaveLength(2);
    expect(driver.asked).toHaveLength(2);
  });

  it('not for a result that a plain marker says has been told', () => {
    const marked = markResult(speak(0, 45_000), 50);

    expect(pauseAfter(marked, ['result']).calls).toBe(0);
    expect(pauseAfter(marked).calls).toBe(1);
  });

  it('not for an end until 40 words have passed since such a marker', () => {
    const words = speak(0, 91_000, 100);

    expect(pauseAfter(markResult(words, 60)).calls).toBe(0);
    expect(pauseAfter(markResult(words, 59))).toEqual({ calls: 1, shownAt: [92_200] });
  });

  it('not when a sound came too late for a stall in time', () => {
    const [inTime, tooLate] = [26_800, 26_810].map((at) => {
      const driver = new Driver(NOTHING_SAID);
      driver.engine.hear(speak(0, 26_000));
      driver.run(at - 300);
      driver.engine.sound(at);
      driver.run(30_000);
      return driver;
    }) as [Driver, Driver];

    expect(inTime.nudges.map(({ shownAt }) => shownAt)).toEqual([28_000]);
    expect(tooLate.asked).toEqual([]);
  });

  it.each([
    { waited: 2_000, calls: 1 },
    { waited: 2_010, calls: 0 },
  ])('with $calls calls when nudges are switched on after $waited ms', ({ waited, calls }) => {
    const driver = new Driver(NOTHING_SAID);
    driver.engine.setEnabled(false);
    driver.pause(speak(0, 45_000), 45_000 + waited - 10);
    driver.engine.setEnabled(true);
    driver.run(50_000);

    expect(driver.engine.counts.calls).toBe(calls);
  });

  it('once a corrected last word leaves the time for one', () => {
    const words = speak(0, 22_900);
    const driver = new Driver(NOTHING_SAID, 400);
    driver.pause(words, 23_600);
    const before = driver.asked.length;
    const last = words.at(-1) as Word;
    driver.engine.hear([...words.slice(0, -1), { ...last, end: 23_050 }]);
    driver.run(26_000);

    expect(before).toBe(0);
    expect(driver.nudges.map(({ shownAt }) => shownAt)).toEqual([25_000]);
  });

  it.each([
    { every: 6_000, breaths: 16, calls: 14 },
    { every: 7_000, breaths: 13, calls: 11 },
  ])('so a breath every $every ms leaves a call for the real pause', (speaker) => {
    const { every, breaths, calls } = speaker;
    const driver = new Driver(NOTHING_SAID);
    let words: Word[] = [];
    for (let index = 0; index <= breaths; index++) {
      const until = (index + 1) * every - 800;
      words = [...words, ...speak(index * every, until, 15, `part${index}x`)];
      driver.pause(words, until + (index < breaths ? 790 : 3_000));
    }

    expect(driver.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual([
      ['wrap_up', words.length - 1],
    ]);
    expect(driver.engine.counts.calls).toBe(calls);
  });
});

describe('a transcript that changes', () => {
  it('does not ask again when the last word is only corrected', () => {
    const driver = new Driver(NOTHING_SAID, 100);
    const words = speak(0, 26_000);
    driver.pause(words, 26_700);
    const last = words.at(-1) as Word;
    driver.engine.hear([...words.slice(0, -1), { ...last, text: 'better', end: 26_020 }]);
    driver.run(29_000);

    expect(driver.asked).toHaveLength(1);
    expect(driver.nudges).toHaveLength(1);
  });

  it('asks again when words from before the pause arrive late', () => {
    const words = speak(0, 26_000);
    const driver = new Driver(NOTHING_SAID, 100);
    driver.engine.hear(words.slice(0, -2));
    driver.engine.sound(25_900);
    driver.run(26_700);
    driver.engine.hear(words);
    driver.run(29_000);

    expect(driver.asked.map(({ heard }) => heard.split(' ').length)).toEqual([58, 60]);
    expect(driver.nudges.map(({ afterWord }) => afterWord)).toEqual([59]);
  });
});

describe('silence when unsure', () => {
  const words = speak(0, 45_000);

  it.each(['error', 'timeout', 'malformed'] as const)('says nothing on %s', (failure) => {
    const driver = new Driver({ failure, reason: 'It broke.' });
    driver.pause(words, 50_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts).toEqual({
      calls: 1,
      error: 0,
      timeout: 0,
      malformed: 0,
      late: 0,
      overSpeech: 0,
      quotesNotFound: 0,
      [failure]: 1,
    });
  });

  it('says nothing for the whole pause on a quote nobody said, though another part is missing', () => {
    const driver = new Driver({ ...NOTHING_SAID, specifics: 'I saved a million' });
    driver.pause(words, 50_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts).toMatchObject({ quotesNotFound: 1, calls: 1, late: 0 });
  });

  it('takes no notice of a quote for a part that was not asked for', () => {
    const driver = new Driver({ ...NOTHING_SAID, ownPart: 'made up' }, 400, ['result']);
    driver.pause(words, 50_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['missing_result']);
    expect(driver.engine.counts.quotesNotFound).toBe(0);
  });

  it('drops a nudge that would come after two seconds, and counts it', () => {
    const inTime = new Driver(NOTHING_SAID, 1_400);
    inTime.pause(words, 50_000);
    const late = new Driver(NOTHING_SAID, 1_410);
    late.pause(words, 50_000);

    expect(inTime.nudges.map(({ shownAt }) => shownAt)).toEqual([47_000]);
    expect(late.nudges).toEqual([]);
    expect(late.engine.counts).toMatchObject({ late: 1, timeout: 0 });
  });

  it('gives a question up after three seconds, once, and ignores its reply', () => {
    const driver = new Driver(NOTHING_SAID, 3_200);
    driver.pause(words, 50_000);

    expect(driver.givenUp).toEqual([1]);
    expect(driver.engine.counts).toMatchObject({ calls: 1, timeout: 1, late: 0 });
    expect(driver.engine.waiting).toBe(false);
  });

  it('counts a reply that took too long as a timeout even if nobody looked meanwhile', () => {
    const engine = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    engine.hear(words);
    engine.tick(45_600);
    engine.reply(1, { said: NOTHING_SAID }, 48_700);

    expect(engine.tick(48_700)).toEqual([]);
    expect(engine.counts).toMatchObject({ timeout: 1, late: 0 });
  });

  it.each([
    { after: 2_999, timeout: 0 },
    { after: 3_000, timeout: 1 },
  ])('counts $timeout timeouts for a reply after $after ms, whoever looks first', (expected) => {
    const { after, timeout } = expected;
    const askedAt = 45_600;
    const replied = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    const looked = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    for (const engine of [replied, looked]) {
      engine.hear(words);
      engine.tick(askedAt);
    }
    looked.tick(askedAt + after);
    for (const engine of [replied, looked]) {
      engine.reply(1, { said: NOTHING_SAID }, askedAt + after);
    }

    expect(replied.counts.timeout).toBe(timeout);
    expect(looked.counts.timeout).toBe(timeout);
  });

  it('drops a nudge when the clock itself was stopped past two seconds', () => {
    const engine = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    engine.hear(words);
    engine.tick(45_600);
    engine.reply(1, { said: NOTHING_SAID }, 45_900);

    expect(engine.tick(47_500)).toEqual([]);
    expect(engine.counts.late).toBe(1);
  });
});

describe('the end of the answer', () => {
  const words = speak(0, 45_000);

  it('asks and shows nothing more', () => {
    const early = new Driver(NOTHING_SAID, 100);
    early.pause(words, 45_300);
    early.engine.end(45_310);
    early.run(50_000);
    const between = new Driver(NOTHING_SAID, 100);
    between.pause(words, 45_800);
    between.engine.end(45_810);
    between.run(50_000);

    expect(early.asked).toEqual([]);
    expect(between.asked).toHaveLength(1);
    expect(between.nudges).toEqual([]);
    expect(between.engine.counts.late).toBe(0);
  });

  it('still counts a call that was open', () => {
    const failed = new Driver({ failure: 'error', reason: 'It broke.' }, 1_000);
    failed.pause(words, 45_800);
    failed.engine.end(45_810);
    const waiting = failed.engine.waiting;
    failed.run(50_000);
    const late = new Driver(NOTHING_SAID, 2_000);
    late.pause(words, 46_500);
    late.engine.end(46_510);
    late.run(50_000);

    expect(waiting).toBe(true);
    expect(failed.engine.counts.error).toBe(1);
    expect(late.engine.counts.late).toBe(1);
  });
});

describe('the switch', () => {
  const words = speak(0, 45_000);

  it('stops questions and nudges, before or during an answer', () => {
    const before = new Driver(NOTHING_SAID);
    before.engine.setEnabled(false);
    before.pause(words, 50_000);
    const during = new Driver(NOTHING_SAID);
    during.pause(words, 45_800);
    during.engine.setEnabled(false);
    during.run(50_000);

    expect(before.asked).toEqual([]);
    expect(during.asked).toHaveLength(1);
    expect(during.nudges).toEqual([]);
    expect(during.engine.counts.late).toBe(0);
  });

  it('can be turned on again', () => {
    const driver = new Driver(NOTHING_SAID);
    driver.engine.setEnabled(false);
    driver.pause(words, 48_000);
    driver.engine.setEnabled(true);
    driver.pause([...words, ...speak(48_100, 50_000, 5, 'more')], 53_000);

    expect(driver.nudges).toHaveLength(1);
  });
});

describe('asking a judge', () => {
  /**
   * Makes a judge out of one function.
   *
   * @param reply - What it does when asked.
   * @returns The judge.
   */
  const judgeThat = (reply: Judge['judge']): Judge => ({ judge: reply });

  it('hands on what was said', async () => {
    const said = { ...NOTHING_SAID, result: 'it held' };
    const outcome = await askJudge(
      judgeThat(async () => said),
      INPUT,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ said });
  });

  it('keeps the kind of a failure that has one, and calls any other an error', async () => {
    const { signal } = new AbortController();
    const malformed = judgeThat(async () => {
      throw new JudgeFailure('malformed', 'Not JSON.');
    });
    const broken = judgeThat(() => {
      throw new TypeError('Broken.');
    });

    expect(await askJudge(malformed, INPUT, signal)).toEqual({
      failure: 'malformed',
      reason: 'Not JSON.',
    });
    expect(await askJudge(broken, INPUT, signal)).toEqual({ failure: 'error', reason: 'Broken.' });
  });

  it.each([
    ['is not an object', 'yes'],
    ['is null', null],
    ['leaves out a part', { ownPart: null, specifics: null }],
    ['holds a number', { ...NOTHING_SAID, result: 12 }],
  ])('calls a reply that %s malformed', async (_, reply) => {
    const outcome = await askJudge(
      judgeThat(async () => reply as unknown as Said),
      INPUT,
      new AbortController().signal,
    );

    expect(outcome).toMatchObject({ failure: 'malformed' });
  });

  it('stops waiting for a judge that never replies', async () => {
    const controller = new AbortController();
    const outcome = askJudge(
      judgeThat(() => new Promise<Said>(() => {})),
      INPUT,
      controller.signal,
    );
    controller.abort();

    expect(await outcome).toMatchObject({ failure: 'timeout' });
  });

  it('does not ask at all once it is too late', async () => {
    let asked = false;
    const outcome = await askJudge(
      judgeThat(async () => {
        asked = true;
        return NOTHING_SAID;
      }),
      INPUT,
      AbortSignal.abort(),
    );

    expect(outcome).toMatchObject({ failure: 'timeout' });
    expect(asked).toBe(false);
  });
});
