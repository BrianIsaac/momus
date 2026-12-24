import { describe, expect, it } from 'vitest';
import { costOf, mostTokens, worstCaseOf } from '../../../shared/spend/estimate.ts';
import { PRICES, type Price } from '../../../shared/spend/prices.ts';

/** Made-up prices: 2 dollars a million tokens in, 8 dollars a million out. */
const TEXT: Price = {
  rates: {
    inputToken: { micros: 2_000_000, per: 1_000_000 },
    outputToken: { micros: 8_000_000, per: 1_000_000 },
  },
  source: { page: 'https://example.com/pricing', readOn: '2026-12-24' },
};
const FREE: Price = { rates: {}, source: null };

describe('costOf', () => {
  it('adds up what each unit costs, in millionths of a dollar', () => {
    expect(costOf(TEXT, { inputToken: 1000, outputToken: 50 })).toBe(2400);
  });

  it('rounds up, so that no part of a cost is lost', () => {
    const price: Price = { ...TEXT, rates: { second: { micros: 10, per: 3 } } };

    expect(costOf(price, { second: 1 })).toBe(4);
  });

  it('is nothing for what costs nothing', () => {
    expect(costOf(FREE, {})).toBe(0);
    expect(costOf(TEXT, { inputToken: 0, outputToken: 0 })).toBe(0);
  });

  it.each([
    { used: { inputToken: 5 }, why: 'a unit is missing' },
    { used: { inputToken: 5, outputToken: 5, second: 5 }, why: 'a unit has no rate' },
    { used: { inputToken: 5, outputToken: Number.NaN }, why: 'an amount is not a number' },
    { used: { inputToken: 5, outputToken: -5 }, why: 'an amount is below zero' },
    { used: { inputToken: 5, outputToken: Number.POSITIVE_INFINITY }, why: 'one has no end' },
  ])('refuses to guess when $why', ({ used }) => {
    expect(() => costOf(TEXT, used)).toThrow(RangeError);
  });
});

describe('worstCaseOf', () => {
  it('costs the most a call can use', () => {
    expect(worstCaseOf(TEXT, { inputToken: 1000, outputToken: 50 })).toBe(2400);
    expect(worstCaseOf(FREE, {})).toBe(0);
  });

  it('refuses a worst case that leaves a unit at zero', () => {
    expect(() => worstCaseOf(TEXT, { inputToken: 1000, outputToken: 0 })).toThrow(RangeError);
  });

  it('holds three minutes of transcription with every extra a page could switch on', () => {
    const price = PRICES.assemblyai_transcription;

    expect(price && worstCaseOf(price, { second: 180 })).toBe(57_000);
  });

  it('holds a page read at one credit', () => {
    const price = PRICES.firecrawl_scrape;

    expect(price && worstCaseOf(price, { credit: 1 })).toBe(2_000);
  });
});

describe('mostTokens', () => {
  it('counts every byte, because a token is at least one', () => {
    expect(mostTokens(['abc'])).toBe(mostTokens(['']) + 3);
    expect(mostTokens(['é'])).toBe(mostTokens(['']) + 2);
  });

  it('allows for the marks a model puts round each text', () => {
    expect(mostTokens([''])).toBeGreaterThan(0);
    expect(mostTokens(['', ''])).toBe(2 * mostTokens(['']));
  });
});
