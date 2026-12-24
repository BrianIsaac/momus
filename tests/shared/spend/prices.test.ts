import { describe, expect, it } from 'vitest';
import { PRICES, SERVICES } from '../../../shared/spend/prices.ts';

const PRICED = SERVICES.flatMap((service) => {
  const price = PRICES[service];
  return price ? [{ service, price }] : [];
});

describe('the prices', () => {
  it('are known for these services and no others', () => {
    expect(PRICED.map(({ service }) => service)).toEqual([
      'assemblyai_transcription',
      'firecrawl_scrape',
      'nothing',
    ]);
  });

  it.each(PRICED)('say where and when that of $service was read', ({ price }) => {
    const isFree = Object.keys(price.rates).length === 0;

    expect(price.source === null).toBe(isFree);
    if (price.source) {
      expect(price.source.page).toMatch(/^https:\/\//);
      expect(price.source.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it.each(PRICED)('are above zero for every unit of $service', ({ price }) => {
    const rates = Object.values(price.rates);

    expect(rates.filter(({ micros, per }) => !(micros > 0 && per > 0))).toEqual([]);
  });

  it('list one service that costs nothing', () => {
    const free = PRICED.filter(({ price }) => Object.keys(price.rates).length === 0);

    expect(free.map(({ service }) => service)).toEqual(['nothing']);
  });
});
