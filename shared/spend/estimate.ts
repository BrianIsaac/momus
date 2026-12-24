import type { Amounts, Price, Rate, Unit } from './prices.ts';

/** Room for the marks a model puts round each text, such as whose turn it is. */
const MARKS_PER_TEXT = 16;

/**
 * Works out what a call costs.
 *
 * @param price - What the service costs.
 * @param used - How much was used of every unit the price has a rate for, and of no other.
 * @returns Whole millionths of a US dollar, rounded up.
 * @throws {RangeError} When the amounts do not fit the price, because a guess could be too low.
 */
export function costOf(price: Price, used: Amounts): number {
  const rates = Object.entries(price.rates) as [Unit, Rate][];
  if (Object.keys(used).some((unit) => !Object.hasOwn(price.rates, unit))) {
    throw new RangeError('An amount was given that the price has no rate for.');
  }
  return rates.reduce((total, [unit, { micros, per }]) => {
    const amount = used[unit] ?? Number.NaN;
    if (!Number.isFinite(amount) || amount < 0) {
      throw new RangeError(`The price needs an amount for "${unit}", zero or more.`);
    }
    return total + Math.ceil((amount * micros) / per);
  }, 0);
}

/**
 * Works out the most a call can cost, before it is made.
 *
 * @param price - What the service costs.
 * @param most - The most the call can use of every unit the price has a rate for.
 * @returns Whole millionths of a US dollar, rounded up.
 * @throws {RangeError} When the amounts do not fit the price, or one is zero: that is no worst case.
 */
export function worstCaseOf(price: Price, most: Amounts): number {
  const cost = costOf(price, most);
  if (Object.values(most).includes(0)) {
    throw new RangeError('A worst case has more than zero of every unit.');
  }
  return cost;
}

/**
 * Counts the most tokens some text can be, for a worst case. A token stands for at least one byte.
 *
 * @param texts - Everything that is sent: each message, and the schema of the reply if there is one.
 */
export function mostTokens(texts: readonly string[]): number {
  const encoder = new TextEncoder();
  return texts.reduce((total, text) => total + encoder.encode(text).length + MARKS_PER_TEXT, 0);
}
