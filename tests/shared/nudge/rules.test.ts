import { describe, expect, it } from 'vitest';
import {
  isMissingPart,
  MOST_MISSED_NUDGES,
  NUDGES,
  PASS_MARK,
  RULES,
  ruleFor,
} from '../../../shared/nudge/rules.ts';

describe('the table of nudges', () => {
  it('holds the four sentences of the plan, in order, with the time each is considered from', () => {
    expect(NUDGES.map(({ kind, sentence, from }) => [kind, sentence, from])).toEqual([
      ['missing_own_part', 'Say what you did yourself.', 25_000],
      ['missing_specifics', 'Give one concrete example.', 30_000],
      ['missing_result', 'You have not said the result yet.', 40_000],
      ['wrap_up', 'Time to finish: land it in one sentence.', 90_000],
    ]);
  });

  it('finds the row of a kind', () => {
    expect(ruleFor('missing_result').part).toBe('result');
    expect(ruleFor('wrap_up').part).toBe('result');
  });

  it('tells a nudge about a missing part from the one that ends an answer', () => {
    expect(NUDGES.filter(isMissingPart).map(({ kind }) => kind)).toEqual([
      'missing_own_part',
      'missing_specifics',
      'missing_result',
    ]);
  });
});

describe('the numbers', () => {
  it('keep eligibility separate from the reply deadline', () => {
    expect(RULES).toEqual({
      askAfterMs: 900,
      stallMs: 1_200,
      qualifyByMs: 2_000,
      latestMs: 3_400,
      giveUpMs: 3_000,
      stopMs: 5_000,
      mostStopCalls: 2,
      mostWordsSince: 3,
      mostNudges: 2,
      apartMs: 20_000,
      earliestMs: 25_000,
      fewestWords: 50,
      endingFromMs: 90_000,
      wordsAfterResult: 40,
      mostCalls: 15,
    });
  });

  it('allow one false nudge and one lost, within two seconds, in each of three passes', () => {
    expect(PASS_MARK).toEqual({ mostFalse: 1, slowestMs: 2_000, mostLost: 1, passes: 3 });
  });

  it('keep the limit on missed nudges by itself, as a number that can be lifted', () => {
    expect(MOST_MISSED_NUDGES).toBeGreaterThanOrEqual(0);
  });
});
