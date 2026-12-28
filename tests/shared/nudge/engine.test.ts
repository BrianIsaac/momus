import { describe, expect, it } from 'vitest';
import { checkedLine } from '../../../shared/nudge/line.ts';
import { redact } from '../../../shared/redact/redact.ts';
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
    after = 300,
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

/**
 * Plays somebody who takes a breath of 1100 ms at a steady interval, then stops talking.
 *
 * @param driver - The driver to play it on.
 * @param every - The time from one breath to the next.
 * @param breaths - How many breaths come before the last pause.
 * @param rest - How long the last pause is played for.
 * @returns The words. The first is `part0x0`: stretch 0, word 0.
 */
function breathe(driver: Driver, every: number, breaths: number, rest = 3_000): Word[] {
  let words: Word[] = [];
  for (let index = 0; index <= breaths; index++) {
    const until = (index + 1) * every - 1_100;
    words = [...words, ...speak(index * every, until, 15, `part${index}x`)];
    driver.pause(words, until + (index < breaths ? 1_090 : rest));
  }
  return words;
}

describe('a stall with a part missing', () => {
  it('leaves the result for a pause that can earn it and keeps the earlier action', () => {
    const engine = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    const first = speak(0, 27_000);
    engine.hear(first);
    expect(engine.tick(27_900)).toMatchObject([{ type: 'ask', input: { asks: ['ownPart'] } }]);
    engine.reply(1, { said: { ...NOTHING_SAID, ownPart: 'word3' } }, 28_100);
    engine.hear([...first, ...speak(28_100, 55_000, 40, 'next')]);

    expect(engine.tick(55_900)).toMatchObject([
      { type: 'ask', input: { asks: ['specifics', 'result'] } },
    ]);
  });

  it('skips a short breath and gives the result judge time at the stop', () => {
    const driver = new Driver({ ...NOTHING_SAID, ownPart: 'word3', specifics: 'word4' }, 2_231);
    const first = speak(0, 27_000, 50);
    driver.pause(first, 27_690);
    driver.pause([...first, ...speak(27_700, 55_000, 46, 'next')], 59_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([55_900]);
    expect(driver.nudges).toEqual([
      {
        kind: 'missing_result',
        sentence: 'You have not said the result yet.',
        afterWord: 95,
        shownAt: 58_140,
      },
    ]);
  });

  it('does not use extra time when the microphone alone has heard speech resume', () => {
    const driver = new Driver(NOTHING_SAID, 2_231);
    driver.pause(speak(0, 45_000), 46_800);
    driver.engine.sound(46_810);
    driver.run(49_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.engine.counts.overSpeech).toBe(1);
  });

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
    expect(slow.nudges.map(({ shownAt }) => shownAt)).toEqual([27_800]);
  });

  it('asks the judge at 900 ms, once in a pause, with the words so far', () => {
    const driver = new Driver(NOTHING_SAID);
    const words = speak(0, 26_000);
    driver.pause(words, 40_000);

    expect(driver.asked).toEqual([
      { id: 1, at: 26_900, heard: words.map(({ text }) => text).join(' ') },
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

describe('somebody who stops before 40 seconds with the result unsaid', () => {
  const SAID = { ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' };
  const LINE = 'You have not said the result yet.';
  const words = speak(0, 25_500);

  /** Lists each nudge with how long after a moment it was shown. */
  const listAfter = (driver: Driver, from: number) =>
    driver.nudges.map(({ kind, shownAt }) => [kind, shownAt - from]);

  it('is asked about after five seconds of silence, and sees the line when the reply comes', () => {
    const driver = new Driver(SAID);
    driver.pause(words, 90_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([26_400, 30_500]);
    expect(driver.nudges).toEqual([
      { kind: 'missing_result', sentence: LINE, afterWord: 59, shownAt: 30_800 },
    ]);
  });

  it.each([
    { stops: 8_000, count: 12, shownAt: 25_300 },
    { stops: 22_000, count: 49, shownAt: 27_300 },
    { stops: 37_990, count: 60, shownAt: 43_290 },
    { stops: 39_990, count: 60, shownAt: 41_190 },
  ])('sees it at $shownAt ms after a stop at $stops ms', ({ stops, count, shownAt }) => {
    const driver = new Driver(NOTHING_SAID, 300, ['result']);
    driver.pause(speak(0, stops, count), 80_000);

    expect(driver.nudges).toMatchObject([{ kind: 'missing_result', shownAt }]);
  });

  it('sees it 20 seconds after another line, without being asked about twice', () => {
    const driver = new Driver(NOTHING_SAID);
    driver.pause(speak(0, 38_500), 80_000);

    expect(driver.nudges.map(({ kind, shownAt }) => [kind, shownAt])).toEqual([
      ['missing_own_part', 39_700],
      ['missing_result', 59_700],
    ]);
    expect(driver.asked).toHaveLength(1);
  });

  it('is not nudged for a pause of just under five seconds, which costs no call', () => {
    const driver = new Driver(NOTHING_SAID, 100, ['result']);
    driver.pause(words, 30_490);
    driver.pause([...words, ...speak(30_500, 36_000, 15, 'more')], 36_500);

    expect(driver.asked).toEqual([]);
    expect(driver.nudges).toEqual([]);
  });

  it.each(['words', 'a voice'])('gets no line over %s that come before the reply', (what) => {
    const driver = new Driver(NOTHING_SAID, 600, ['result']);
    driver.pause(words, 30_800);
    if (what === 'words') {
      driver.engine.hear([...words, ...speak(30_700, 30_900, 1, 'more')]);
    } else {
      driver.engine.sound(30_800);
    }
    driver.run(34_000);

    expect(driver.asked).toHaveLength(1);
    expect(driver.nudges).toEqual([]);
  });

  it('is given five seconds again after a cough, on the reply there is', () => {
    const driver = new Driver(NOTHING_SAID, 600, ['result']);
    driver.pause(words, 30_790);
    driver.engine.sound(30_800);
    driver.run(60_000);

    expect(driver.asked).toHaveLength(1);
    expect(listAfter(driver, 30_800)).toEqual([['missing_result', 5_000]]);
  });

  it.each([
    ['a reply quotes it', { ...NOTHING_SAID, result: 'word9' }, words, 1],
    ['a plain marker says it', NOTHING_SAID, markResult(words, 50), 0],
  ] as const)('gets no line when %s', (_, said, spoken, calls) => {
    const driver = new Driver(said, 300, ['result']);
    driver.pause([...spoken], 90_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.asked).toHaveLength(calls);
  });

  it('gets no line on a question that asks for no result', () => {
    const driver = new Driver(SAID, 300, ['ownPart', 'specifics']);
    driver.pause(words, 85_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.asked).toHaveLength(1);
  });

  it('is asked about once more when the call is lost, and no more than that', () => {
    const lost = { outcome: { failure: 'error', reason: 'It broke.' }, after: 300 } as const;
    const once = new Driver(
      (call) => (call === 1 ? lost : { outcome: { said: NOTHING_SAID }, after: 300 }),
      300,
      ['result'],
    );
    once.pause(words, 90_000);
    const twice = new Driver(() => lost, 300, ['result']);
    twice.pause(words, 90_000);

    expect(listAfter(once, 25_500)).toEqual([['missing_result', 5_600]]);
    expect(twice.asked).toHaveLength(2);
    expect(twice.nudges).toEqual([]);
  });

  it('gets no line in a silence in which the judge quoted a result nobody said', () => {
    const driver = new Driver({ ...NOTHING_SAID, result: 'made up' }, 300, ['result']);
    driver.pause(words, 90_000);

    expect(driver.nudges).toEqual([]);
    expect(driver.asked).toHaveLength(1);
  });

  it('gets no line once the answer is over or while nudges are off', () => {
    const over = new Driver(NOTHING_SAID, 300, ['result']);
    over.pause(words, 30_600);
    over.engine.end(30_610);
    over.run(40_000);
    const off = new Driver(NOTHING_SAID, 300, ['result']);
    off.engine.setEnabled(false);
    off.pause(words, 40_000);

    expect(over.nudges).toEqual([]);
    expect(off.asked).toEqual([]);
  });

  it('is not shown the line a second time when they stall again later', () => {
    const driver = new Driver(NOTHING_SAID, 300, ['result']);
    driver.pause(words, 34_000);
    driver.pause([...words, ...speak(34_000, 60_000, 60, 'more')], 75_000);

    expect(driver.nudges).toHaveLength(1);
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
    const driver = new Driver(said, 300, asks);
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
    const driver = new Driver(NOTHING_SAID, 300, asks);
    driver.pause(first, 93_900);
    driver.pause(second, 123_000);

    expect(driver.nudges.map(({ afterWord }) => afterWord)).toEqual([99]);
  });

  it.each([
    [39, []],
    [40, ['wrap_up']],
  ])('with %i words since a plain marker of a result, shows %j', (since, kinds) => {
    const driver = new Driver(NOTHING_SAID, 300, asks);
    driver.pause(markResult(first, 99 - since), 94_000);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(kinds);
  });

  it('holds it back after such a marker also when the pause began before 90 seconds', () => {
    const words = speak(0, 88_500, 100);
    const said = { ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2' };
    const plain = new Driver(said, 300, asks);
    plain.pause(words, 93_000);
    const marked = new Driver(said, 300, asks);
    marked.pause(markResult(words, 80), 93_000);

    expect(plain.nudges.map(({ shownAt }) => shownAt)).toEqual([90_000]);
    expect(marked.asked).toHaveLength(1);
    expect(marked.nudges).toEqual([]);
  });

  it.each([
    ['fails', { failure: 'error', reason: 'It broke.' }, 400],
    ['is slow', { said: NOTHING_SAID }, 2_510],
    ['is unsure', { said: { ...NOTHING_SAID, ownPart: 'made up' } }, 400],
  ] as const)('puts it off to a later pause when the call %s', (_, outcome, after) => {
    const driver = new Driver(
      (call) => (call === 1 ? { outcome, after } : { outcome: { said: NOTHING_SAID }, after: 300 }),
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
    const driver = new Driver(NOTHING_SAID, 300, asks);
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
        after: 300,
      }),
      400,
      asks,
    );
    twice.pause(early, 47_900);
    twice.pause(next, 71_900);
    twice.pause([...next, ...speak(72_000, 95_000, 60, 'last')], 98_000);
    const breath = new Driver(NOTHING_SAID, 300, asks);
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
      after: 300,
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
      after: 300,
    }));
    stallAt(driver, [26_000, 50_000, 75_000, 95_000]);

    expect(driver.nudges).toHaveLength(2);
  });

  it('asks the judge no more than 15 times', () => {
    const driver = new Driver({ failure: 'error', reason: 'It broke.' });
    stallAt(
      driver,
      Array.from({ length: 23 }, (_, index) => 2_000 + index * 4_000),
    );

    // The six stalls before 23 seconds could earn nothing, so they cost none of the fifteen.
    expect(driver.asked.map(({ at }) => at)).toEqual(
      Array.from({ length: 15 }, (_, index) => 26_900 + index * 4_000),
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
    const driver = new Driver(NOTHING_SAID, 900);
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
    const driver = new Driver(NOTHING_SAID, 2_510);
    driver.pause(before, 27_250);
    driver.engine.hear([...before, ...speak(27_250, 28_000, 5, 'more')]);
    driver.run(29_500);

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
    const driver = new Driver(NOTHING_SAID, 300, asks);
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

    expect(early.asked.map(({ at }) => at)).toEqual([26_900]);
    expect(later.asked.map(({ at }) => at)).toEqual([26_900, 88_900]);
    expect(later.nudges.map(({ kind, shownAt }) => [kind, shownAt])).toEqual([
      ['missing_own_part', 27_300],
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
        after: 300,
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
      after: 300,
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
    { every: 6_000, breaths: 16, calls: 13 },
    { every: 7_000, breaths: 13, calls: 11 },
  ])('so a breath every $every ms leaves a call for the real pause', (speaker) => {
    const { every, breaths, calls } = speaker;
    const driver = new Driver(NOTHING_SAID);
    const words = breathe(driver, every, breaths);

    expect(driver.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual([
      ['wrap_up', words.length - 1],
    ]);
    expect(driver.engine.counts.calls).toBe(calls);
  });
});

describe('what earlier replies found', () => {
  const OWN_PART = { ownPart: 'part0x1 part0x2' };
  const SPECIFICS = { specifics: 'part0x4' };
  const RESULT = { result: 'part0x7 part0x8' };
  const ALL_SAID_IN_WORDS: Said = { ownPart: 'word1', specifics: 'word2', result: 'word3' };
  const ALL_SAID: Said = { ...OWN_PART, ...SPECIFICS, ...RESULT };
  /** With a breath every 5 seconds: when the judge would be asked at each, from the first on. */
  const AT_EACH_BREATH = Array.from({ length: 15 }, (_, index) => 24_800 + index * 5_000);

  it('spares every breath before 90 seconds once all is said, so an end is asked for', () => {
    const driver = new Driver(ALL_SAID);
    const words = breathe(driver, 5_000, 19);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 89_800, 94_800, 99_800]);
    expect(driver.nudges.map(({ kind, afterWord }) => [kind, afterWord])).toEqual([
      ['wrap_up', words.length - 1],
    ]);
  });

  it.each([
    { found: OWN_PART, from: 29_800 },
    { found: SPECIFICS, from: 29_800 },
    { found: RESULT, from: 29_800 },
    { found: { ...OWN_PART, ...RESULT }, from: 29_800 },
    { found: { ...SPECIFICS, ...RESULT }, from: 29_800 },
    { found: { ...OWN_PART, ...SPECIFICS }, from: 39_800 },
  ])('still asks about the parts not found when $found is, from $from ms', ({ found, from }) => {
    const driver = new Driver({ ...NOTHING_SAID, ...found });
    breathe(driver, 5_000, 16);

    expect(driver.asked.map(({ at }) => at)).toEqual([
      24_800,
      ...AT_EACH_BREATH.filter((at) => at >= from && at < 86_000),
    ]);
  });

  it('asks again once a quote has been rewritten out of the transcript', () => {
    const driver = new Driver((call) => ({
      outcome: { said: call === 1 ? ALL_SAID : { ...ALL_SAID, specifics: null } },
      after: 300,
    }));
    const words = breathe(driver, 5_000, 9);
    const before = driver.asked.map(({ at }) => at);
    const rewritten = words.map((word) =>
      word.text === 'part0x4' ? { ...word, text: 'other' } : word,
    );
    driver.pause([...rewritten, ...speak(53_000, 60_000, 15, 'more')], 63_000);

    expect(before).toEqual([24_800]);
    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 60_900]);
    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['missing_specifics']);
  });

  it('looks for the quote again while the pause lasts', () => {
    const driver = new Driver(ALL_SAID);
    const words = breathe(driver, 5_000, 9, 1_000);
    driver.engine.hear(
      words.map((word) => (word.text === 'part0x1' ? { ...word, text: 'other' } : word)),
    );
    driver.run(52_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 49_910]);
  });

  it('knows a part again when its quote comes back', () => {
    const driver = new Driver(ALL_SAID);
    const words = breathe(driver, 5_000, 5);
    const without = words.filter(({ text }) => text !== 'part0x4');
    driver.engine.hear(without);
    driver.engine.hear(words);
    driver.pause([...words, ...speak(33_000, 50_000, 15, 'more')], 53_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800]);
  });

  it('keeps a part known by one quote when another quote of it is rewritten', () => {
    const second = { ...NOTHING_SAID, ...OWN_PART, specifics: 'part5x4' };
    const driver = new Driver((call) => ({
      outcome: { said: call === 1 ? { ...NOTHING_SAID, ...SPECIFICS } : second },
      after: 300,
    }));
    const words = breathe(driver, 5_000, 5);
    const rewritten = words.map((word) =>
      word.text === 'part5x4' ? { ...word, text: 'other' } : word,
    );
    driver.pause([...rewritten, ...speak(33_000, 37_000, 15, 'more')], 40_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 29_800]);
    expect(driver.nudges).toEqual([]);
  });

  it.each([
    ['fails', { failure: 'error', reason: 'It broke.' }, 400],
    ['cannot be read', { failure: 'malformed', reason: 'Not JSON.' }, 400],
    ['is given up', { said: ALL_SAID }, 3_100],
  ] as const)('learns nothing from a first reply that %s', (_, outcome, after) => {
    const driver = new Driver((call) =>
      call === 1 ? { outcome, after } : { outcome: { said: ALL_SAID }, after: 300 },
    );
    breathe(driver, 5_000, 10);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 29_800]);
  });

  it('goes on asking at every breath while every reply fails', () => {
    const driver = new Driver({ failure: 'error', reason: 'It broke.' });
    breathe(driver, 5_000, 19);

    expect(driver.asked.map(({ at }) => at)).toEqual(AT_EACH_BREATH);
    expect(driver.nudges).toEqual([]);
  });

  it('learns from a reply that came too late for a nudge', () => {
    const driver = new Driver(ALL_SAID, 2_510);
    breathe(driver, 5_000, 10);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800]);
  });

  it('keeps the parts that were found from a reply that also has a quote nobody said', () => {
    const replies = [
      { ...ALL_SAID, specifics: 'made up' },
      { ...NOTHING_SAID, ...SPECIFICS },
    ];
    const driver = new Driver((call) => ({
      outcome: { said: replies[call - 1] ?? NOTHING_SAID },
      after: 300,
    }));
    breathe(driver, 5_000, 10);

    expect(driver.asked.map(({ at }) => at)).toEqual([24_800, 29_800]);
  });

  it('does not keep a quote nobody had said, even if somebody says it later', () => {
    const driver = new Driver(
      (call) => ({
        outcome: { said: { ...NOTHING_SAID, specifics: call === 1 ? 'part6x1' : null } },
        after: 300,
      }),
      400,
      ['specifics'],
    );
    breathe(driver, 5_000, 7, 1_090);

    expect(driver.engine.counts.quotesNotFound).toBe(1);
    expect(driver.asked.map(({ at }) => at)).toEqual([29_800, 34_800, 39_800]);
  });

  it('counts from the last place a result was said, whichever reply quoted it', () => {
    const replies = [
      { ...ALL_SAID_IN_WORDS, specifics: null, result: 'word99' },
      { ...ALL_SAID_IN_WORDS, result: 'word10' },
    ];
    const driver = new Driver((call) => ({
      outcome: { said: replies[call - 1] ?? NOTHING_SAID },
      after: 300,
    }));
    const first = speak(0, 60_000, 100);
    const second = [...first, ...speak(61_000, 80_000, 20, 'more')];
    driver.pause(first, 60_990);
    driver.pause(second, 80_990);
    driver.pause([...second, ...speak(81_000, 91_000, 19, 'last')], 94_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([60_900, 80_900]);
    expect(driver.nudges).toEqual([]);
  });

  it('asks for no part that an earlier reply found, though a later one says it is unsaid', () => {
    const driver = new Driver((call) => ({
      outcome: { said: call === 1 ? { ...NOTHING_SAID, ...OWN_PART, ...RESULT } : NOTHING_SAID },
      after: 300,
    }));
    breathe(driver, 5_000, 9);

    expect(driver.nudges.map(({ kind }) => kind)).toEqual(['missing_specifics']);
  });

  it.each([
    { since: 39, calls: 1, kinds: [] },
    { since: 40, calls: 2, kinds: ['wrap_up'] },
  ])('counts $since words from a result found before, and shows $kinds', (expected) => {
    const { since, calls, kinds } = expected;
    const first = speak(0, 60_000, 100);
    const driver = new Driver((call) => ({
      outcome: { said: call === 1 ? { ...ALL_SAID_IN_WORDS, result: 'word99' } : NOTHING_SAID },
      after: 300,
    }));
    driver.pause(first, 62_900);
    driver.pause([...first, ...speak(63_000, 91_000, since, 'more')], 94_000);

    expect(driver.asked).toHaveLength(calls);
    expect(driver.nudges.map(({ kind }) => kind)).toEqual(kinds);
  });
});

describe('a transcript that changes', () => {
  it('does not ask again when the last word is only corrected', () => {
    const driver = new Driver(NOTHING_SAID, 100);
    const words = speak(0, 26_000);
    driver.pause(words, 26_990);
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
    driver.run(26_990);
    driver.engine.hear(words);
    driver.run(29_000);

    expect(driver.asked.map(({ heard }) => heard.split(' ').length)).toEqual([58, 60]);
    expect(driver.nudges.map(({ afterWord }) => afterWord)).toEqual([59]);
  });

  it('takes a last word that lasts no time for the word before the pause, not one after it', () => {
    const spoken = speak(0, 26_000);
    const words = [...spoken, { text: 'yes', start: 26_100, end: 26_100 }];
    const driver = new Driver(NOTHING_SAID, 100);
    driver.pause(words, 26_900);
    driver.engine.hear([...words]);
    driver.run(29_000);

    expect(driver.asked.map(({ at }) => at)).toEqual([27_000]);
    expect(driver.nudges.map(({ shownAt }) => shownAt)).toEqual([27_300]);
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

  it('drops a nudge that would come after the reply deadline, and counts it', () => {
    const inTime = new Driver(NOTHING_SAID, 2_500);
    inTime.pause(words, 50_000);
    const late = new Driver(NOTHING_SAID, 2_510);
    late.pause(words, 50_000);

    expect(inTime.nudges.map(({ shownAt }) => shownAt)).toEqual([48_400]);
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
    engine.tick(45_900);
    engine.reply(1, { said: NOTHING_SAID }, 49_000);

    expect(engine.tick(49_000)).toEqual([]);
    expect(engine.counts).toMatchObject({ timeout: 1, late: 0 });
  });

  it.each([
    { after: 2_999, timeout: 0 },
    { after: 3_000, timeout: 1 },
  ])('counts $timeout timeouts for a reply after $after ms, whoever looks first', (expected) => {
    const { after, timeout } = expected;
    const askedAt = 45_900;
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

  it('drops a nudge when the clock itself was stopped past the deadline', () => {
    const engine = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
    engine.hear(words);
    engine.tick(45_900);
    engine.reply(1, { said: NOTHING_SAID }, 45_900);

    expect(engine.tick(48_500)).toEqual([]);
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
    between.pause(words, 46_000);
    between.engine.end(46_010);
    between.run(50_000);

    expect(early.asked).toEqual([]);
    expect(between.asked).toHaveLength(1);
    expect(between.nudges).toEqual([]);
    expect(between.engine.counts.late).toBe(0);
  });

  it('still counts a call that was open', () => {
    const failed = new Driver({ failure: 'error', reason: 'It broke.' }, 1_000);
    failed.pause(words, 46_000);
    failed.engine.end(46_010);
    const waiting = failed.engine.waiting;
    failed.run(50_000);
    const late = new Driver(NOTHING_SAID, 2_510);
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
    during.pause(words, 46_000);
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

describe('trial wording after the decision', () => {
  const draft = 'What happened to bookings?';
  const words = speak(100, 50_000).map((word, i) =>
    i === 0 ? { ...word, text: 'bookings' } : word,
  );
  const about = {
    question: 'What changed?',
    asks: ['result'],
    trial: { checkedLine, redact },
  } as const;

  it('keeps the original request, decision, times and saved fields when off or omitted', () => {
    for (const mode of [{}, { trial: false }] as const) {
      const engine = new NudgeEngine({ question: about.question, asks: ALL_PARTS, ...mode });
      engine.hear(words);
      expect(engine.tick(50_899)).toEqual([]);
      expect(engine.tick(50_900)).toEqual([
        {
          type: 'ask',
          id: 1,
          input: {
            question: about.question,
            asks: ALL_PARTS,
            heard: words.map((w) => w.text).join(' '),
          },
        },
      ]);
      engine.reply(
        1,
        { said: { ...NOTHING_SAID, ownPart: 'word1', specifics: 'word2', draft } },
        51_100,
      );
      expect(engine.tick(51_199)).toEqual([]);
      const events = engine.tick(51_200);
      expect(events).toEqual([
        {
          type: 'nudge',
          nudge: {
            kind: 'missing_result',
            sentence: 'You have not said the result yet.',
            afterWord: 59,
            shownAt: 51_200,
          },
        },
      ]);
      const saved = events.flatMap((event) =>
        event.type === 'nudge'
          ? [{ kind: event.nudge.kind, shownAtMs: event.nudge.shownAt - 100 }]
          : [],
      );
      expect(saved).toEqual([{ kind: 'missing_result', shownAtMs: 51_100 }]);
      expect(engine.tick(60_000)).toEqual([]);
    }
  });

  it.each([
    [2_000, draft],
    [2_001, 'You have not said the result yet.'],
    [3_400, 'You have not said the result yet.'],
    [3_401, null],
  ] as const)('checks the display clock at %i ms', (delay, sentence) => {
    const engine = new NudgeEngine(about);
    engine.hear(words);
    expect(engine.tick(50_900)).toMatchObject([{ input: { trial: 'ordinary', asks: ['result'] } }]);
    engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 51_000);
    const events = engine.tick(50_000 + delay);
    if (!sentence) expect(events).toEqual([]);
    else
      expect(events).toMatchObject([
        { nudge: { sentence }, trial: { id: 1, draft, fallback: delay > 2000 ? 'late' : null } },
      ]);
  });

  it('drops an accusation invalidated by a correction and checks the topic at both ends', () => {
    const corrected = speak(100, 50_000);
    for (const [atAsk, atDraw, sentence] of [
      [words, markResult(words, 59), null],
      [words, corrected, 'You have not said the result yet.'],
      [corrected, words, 'You have not said the result yet.'],
    ] as const) {
      const engine = new NudgeEngine(about);
      engine.hear(atAsk);
      engine.tick(50_900);
      engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 51_000);
      engine.hear(atDraw);
      const events = engine.tick(51_200);
      if (sentence) expect(events).toMatchObject([{ nudge: { sentence } }]);
      else expect(events).toEqual([]);
    }
  });

  it('uses the actual winning kind across the closing boundary', () => {
    const engine = new NudgeEngine(about);
    engine.hear(speak(0, 88_500).map((w) => ({ ...w, text: 'bookings' })));
    expect(engine.tick(89_400)).toMatchObject([{ input: { trial: 'ordinary' } }]);
    engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 90_000);
    expect(engine.tick(90_000)).toMatchObject([
      {
        nudge: { kind: 'wrap_up', sentence: 'Time to finish: land it in one sentence.' },
        trial: { fallback: 'rejected' },
      },
    ]);
  });

  it.each([2_000, 2_001])(
    'counts a lost stop attempt inside the draft window at %i ms',
    (delay) => {
      const engine = new NudgeEngine(about);
      engine.hear(words.slice(0, 10));
      expect(engine.tick(25_100)).toMatchObject([{ id: 1 }]);
      engine.reply(1, { failure: 'error', reason: 'lost' }, 26_100);
      expect(engine.tick(26_100)).toMatchObject([{ id: 2 }]);
      engine.reply(1, { said: { ...NOTHING_SAID, draft: null } }, 26_200);
      engine.reply(2, { said: { ...NOTHING_SAID, draft } }, 25_100 + delay);
      expect(engine.tick(25_100 + delay)).toMatchObject([
        {
          nudge: { sentence: delay === 2000 ? draft : 'You have not said the result yet.' },
          trial: { id: 2, stopOpensAt: 25_100 },
        },
      ]);
    },
  );
});

describe('reusing a trial result judgement at a stop', () => {
  const draft = 'What happened to bookings?';
  const words = speak(0, 38_500).map((word) => ({ ...word, text: 'bookings' }));

  it('does not count a stop-only reply as another late ordinary decision', () => {
    const engine = new NudgeEngine({
      question: 'What changed?',
      asks: ALL_PARTS,
      trial: { checkedLine, redact },
    });
    engine.hear(speak(0, 26_000));
    expect(engine.tick(26_900)).toMatchObject([{ input: { asks: ['ownPart'] } }]);
    engine.reply(1, { failure: 'malformed', reason: 'too long' }, 27_700);
    expect(engine.tick(31_000)).toMatchObject([{ input: { asks: ['result'] } }]);
    engine.reply(2, { said: NOTHING_SAID }, 31_800);
    expect(engine.tick(31_800)).toMatchObject([{ nudge: { kind: 'missing_result' } }]);
    expect(engine.counts).toMatchObject({ malformed: 1, late: 0 });
  });

  it('reuses evidence without repurposing a rejected draft from another winning kind', () => {
    const engine = new NudgeEngine({
      question: 'What changed?',
      asks: ALL_PARTS,
      trial: { checkedLine, redact },
    });
    engine.hear(words);
    engine.tick(39_400);
    engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 39_700);
    expect(engine.tick(39_700)).toMatchObject([
      { nudge: { kind: 'missing_own_part' }, trial: { fallback: 'rejected' } },
    ]);
    expect(engine.tick(59_700)).toMatchObject([
      { nudge: { sentence: 'You have not said the result yet.' }, trial: { id: 1, draft: null } },
    ]);
    expect(engine.counts.calls).toBe(1);
  });

  it('does not turn a corrected positive quote into a missing result on the same reply', () => {
    const engine = new NudgeEngine({
      question: 'What changed?',
      asks: ['result'],
      trial: { checkedLine, redact },
    });
    engine.hear(words);
    engine.tick(39_400);
    engine.reply(1, { said: { ...NOTHING_SAID, result: 'bookings', draft } }, 39_700);
    expect(engine.tick(39_700)).toEqual([]);
    engine.hear(speak(0, 38_500));
    expect(engine.tick(43_500)).toEqual([]);
  });
});

it('reserves the whole trial reply for evidence when several parts are due', () => {
  const engine = new NudgeEngine({
    question: 'What changed?',
    asks: ALL_PARTS,
    trial: { checkedLine, redact },
  });
  engine.hear(speak(0, 50_000));
  expect(engine.tick(50_900)).toMatchObject([{ input: { trial: 'evidence', asks: ALL_PARTS } }]);
});

it('rejects trial evidence packed into fewer tokens than the spoken span', () => {
  const engine = new NudgeEngine({
    question: 'What changed?',
    asks: ALL_PARTS,
    trial: { checkedLine, redact },
  });
  const words = speak(0, 50_000);
  engine.hear(words);
  engine.tick(50_900);
  const ownPart = words
    .slice(0, 9)
    .map((word) => word.text)
    .join('_');
  engine.reply(1, { said: { ...NOTHING_SAID, ownPart } }, 51_200);
  expect(engine.tick(51_200)).toEqual([]);
  expect(engine.counts.quotesNotFound).toBe(1);
});

describe('early stop wording in the page', () => {
  const draft = 'What happened to bookings?';
  const fixed = 'You have not said the result yet.';
  const words = speak(0, 20_000, 10).map((word) => ({ ...word, text: 'bookings' }));
  const about = { question: 'What changed?', asks: ALL_PARTS };
  const checks = { checkedLine, readRedacted: () => 'bookings '.repeat(10).trim() };

  it.each([2_000, 2_001])('uses the original stop deadline after a retry at %i ms', (ms) => {
    const engine = new NudgeEngine({ ...about, stopLines: () => checks });
    engine.hear(words);
    expect(engine.tick(25_000)).toMatchObject([{ input: { earlyStop: true, asks: ['result'] } }]);
    engine.reply(1, { failure: 'error', reason: 'lost' }, 26_000);
    expect(engine.tick(26_000)).toMatchObject([{ id: 2, input: { earlyStop: true } }]);
    engine.reply(2, { said: { ...NOTHING_SAID, draft } }, 25_000 + ms);
    expect(engine.tick(25_000 + ms)).toEqual([
      {
        type: 'nudge',
        stopOpensAt: 25_000,
        nudge: {
          kind: 'missing_result',
          sentence: ms === 2000 ? draft : fixed,
          afterWord: 9,
          shownAt: 25_000 + ms,
        },
      },
    ]);
  });

  it('will not carry a draft across a new voice and a second five seconds of quiet', () => {
    const engine = new NudgeEngine({ ...about, stopLines: () => checks });
    engine.hear(words);
    engine.tick(25_000);
    engine.sound(25_100);
    engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 25_500);
    expect(engine.tick(25_500)).toEqual([]);
    expect(engine.tick(30_100)).toMatchObject([{ nudge: { sentence: fixed } }]);
    expect(engine.counts.calls).toBe(1);
  });

  it('reuses an ordinary judgement with fixed words and never calls for wording alone', () => {
    const engine = new NudgeEngine({ ...about, stopLines: () => checks });
    engine.hear(speak(0, 38_500));
    const [call] = engine.tick(39_400);
    expect(call).toMatchObject({ input: { asks: ALL_PARTS } });
    expect(call).not.toHaveProperty('input.earlyStop');
    engine.reply(1, { said: { ...NOTHING_SAID, draft } }, 39_700);
    expect(engine.tick(39_700)).toMatchObject([
      { nudge: { sentence: 'Say what you did yourself.' } },
    ]);
    expect(engine.tick(59_700)).toMatchObject([{ nudge: { sentence: fixed } }]);
    expect(engine.counts.calls).toBe(1);
  });

  it('keeps the decision independent of stale wording, even when the topic survives', () => {
    for (const change of ['edit', 'marker', 'disable', 'setting', 'positive'] as const) {
      let enabled = true;
      const engine = new NudgeEngine({ ...about, stopLines: () => (enabled ? checks : undefined) });
      engine.hear(words);
      engine.tick(25_000);
      if (change === 'disable') {
        engine.setEnabled(false);
        engine.setEnabled(true);
      }
      if (change === 'setting') enabled = false;
      if (change === 'edit') engine.hear(words.map((w, i) => (i ? w : { ...w, text: 'orders' })));
      if (change === 'marker') engine.hear(markResult(words, 9));
      const result = change === 'positive' ? 'bookings' : null;
      engine.reply(1, { said: { ...NOTHING_SAID, result, draft } }, 25_500);
      if (result) engine.hear(speak(0, 20_000, 10));
      const events = engine.tick(25_500);
      if (result || change === 'marker') expect(events).toEqual([]);
      else expect(events).toMatchObject([{ nudge: { sentence: fixed } }]);
    }
  });
});

describe('sharing two places with a camera opportunity', () => {
  /** A pause with a result marker needs no request. */
  function complete(end: number, count = 50): NudgeEngine {
    const engine = new NudgeEngine({ question: 'What happened?', asks: ['result'] });
    engine.hear(markResult(speak(0, end, count), count - 1));
    expect(engine.tick(end + 900)).toEqual([]);
    return engine;
  }

  it.each([
    [38_800, 1_199, 50, false],
    [38_799, 1_200, 50, false],
    [38_800, 1_200, 50, true],
    [40_000, 1_200, 49, false],
    [40_000, 2_000, 50, true],
    [40_000, 2_001, 50, false],
    [88_799, 1_200, 50, true],
    [88_800, 1_200, 50, false],
  ] as const)('at %i plus %i ms with %i words', (end, delay, count, eligible) => {
    const engine = complete(end, count);
    expect(engine.tick(end + delay)).toEqual([]);
    expect(engine.reserveCamera(end + delay)).toBe(eligible);
    expect(engine.counts.calls).toBe(0);
  });

  it('requires continued silence and a live, enabled answer', () => {
    for (const interrupt of [
      (e: NudgeEngine) => e.sound(41_201),
      (e: NudgeEngine) => e.end(41_201),
      (e: NudgeEngine) => e.setEnabled(false),
    ]) {
      const engine = complete(40_000);
      engine.tick(41_200);
      interrupt(engine);
      expect(engine.reserveCamera(41_300)).toBe(false);
    }
  });

  it('waits for all the evidence and gives text the first place whenever it is due', () => {
    for (const result of [null, 'word1', 'not spoken']) {
      const engine = new NudgeEngine({ question: 'What happened?', asks: ALL_PARTS });
      engine.hear(speak(0, 40_000));
      expect(engine.tick(40_900)).toMatchObject([{ type: 'ask' }]);
      engine.tick(41_200);
      expect(engine.reserveCamera(41_200)).toBe(false);
      engine.reply(1, { said: { ownPart: 'word0', specifics: 'word2', result } }, 41_400);
      const events = engine.tick(41_400);
      expect(events.map((event) => event.type)).toEqual(result === null ? ['nudge'] : []);
      expect(engine.reserveCamera(41_400)).toBe(result === 'word1');
      if (result === null) {
        engine.hear(markResult(speak(0, 65_000), 59));
        engine.tick(66_200);
        expect(engine.reserveCamera(66_200)).toBe(false);
      }
    }
  });

  it('reserves once, spaces the next text by twenty seconds and prevents a third line', () => {
    const engine = complete(40_000);
    engine.tick(41_200);
    expect(engine.reserveCamera(41_200)).toBe(true);
    expect(engine.reserveCamera(41_300)).toBe(false);
    // A correction removes the result. It can now earn a text reminder.
    engine.hear(speak(0, 55_000));
    expect(engine.tick(55_900)).toEqual([]);
    engine.hear(speak(0, 60_000));
    expect(engine.tick(60_900)).toMatchObject([{ type: 'ask' }]);
    engine.reply(1, { said: NOTHING_SAID }, 61_000);
    expect(engine.tick(61_199)).toEqual([]);
    expect(engine.tick(61_200)).toMatchObject([
      { type: 'nudge', nudge: { kind: 'missing_result' } },
    ]);
    engine.hear(speak(0, 95_000));
    const afterLimit = engine.tick(95_900);
    engine.reply(2, { said: NOTHING_SAID }, 96_000);
    expect(engine.tick(96_200)).toEqual([]);
    expect(afterLimit).toEqual([]);
  });
});
