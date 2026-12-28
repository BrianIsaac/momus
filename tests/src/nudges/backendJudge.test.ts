import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findQuote } from '../../../shared/nudge/quotes';
import { JudgeFailure, type Part, type Said } from '../../../shared/nudge/types';
import { redact } from '../../../shared/redact/redact';
import {
  type BackendJudgeOptions,
  backendJudge,
  restoreQuote,
} from '../../../src/nudges/backendJudge';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';

const ALL_PARTS: readonly Part[] = ['ownPart', 'specifics', 'result'];
const NOTHING: Said = { ownPart: null, specifics: null, result: null };
const HEARD = 'My manager Priya Raman and I rewrote the parser, and then it held.';

/**
 * Makes a judge whose backend is made up.
 *
 * @param changes - What differs from a backend where all goes well.
 */
function makeJudge(changes: Partial<Pick<BackendJudgeOptions, 'asks' | 'open' | 'ask'>> = {}) {
  const { asks = ALL_PARTS, open = async () => null, ask: reply = async () => NOTHING } = changes;
  const options = {
    asks,
    readRedacted: vi.fn(() => redact(HEARD)),
    open: vi.fn(open),
    ask: vi.fn(reply),
    close: vi.fn(async () => null),
  };
  const judge = backendJudge(options);
  const ask = (parts: readonly Part[] = asks) =>
    judge.judge(
      { question: 'A question', asks: parts, heard: HEARD },
      new AbortController().signal,
    );
  return { ...options, judge, askIt: ask };
}

/** Lets every promise that is settled be acted on. */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Splits a text into words as they are heard.
 *
 * @param text - The text.
 */
function toWords(text: string) {
  return text.split(' ').map((word, index) => ({ text: word, start: index, end: index + 1 }));
}

beforeEach(() => agreeTo({ microphone: true, camera: false }));
afterEach(withdrawConsent);

describe('backendJudge', () => {
  it('sends the redacted words, not those the engine gives it', async () => {
    const { judge, askIt, ask } = makeJudge();
    judge.begin();
    await settle();

    await expect(askIt(['ownPart'])).resolves.toEqual(NOTHING);

    expect(ask.mock.calls).toEqual([
      ['My manager [name] and I rewrote the parser, and then it held.', ['ownPart']],
    ]);
  });

  it('is ready once the hold is there, and no longer after the end', async () => {
    const { judge, open, close } = makeJudge();
    expect(judge.isReady).toBe(false);
    expect(open).not.toHaveBeenCalled();
    judge.begin();
    expect(judge.isReady).toBe(false);
    await settle();
    expect(judge.isReady).toBe(true);

    judge.end();
    await settle();

    expect(judge.isReady).toBe(false);
    expect(judge.why).toBeNull();
    expect([open, close].map((call) => call.mock.calls.length)).toEqual([1, 1]);
  });

  it('is not made ready by a hold that comes after the end, and closes it', async () => {
    let arrive: (value: unknown) => void = () => {};
    const open = () =>
      new Promise((resolve) => {
        arrive = resolve;
      });
    const { judge, close } = makeJudge({ open });
    judge.begin();
    judge.end();
    await settle();
    expect(close).not.toHaveBeenCalled();
    arrive(null);
    await settle();

    expect(judge.isReady).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['the sentence of the backend', new ConvexError('No room today.'), 'No room today.'],
    [
      'a sentence of its own',
      new Error('A secret detail'),
      'The backend did not reply as it should.',
    ],
  ])('is never ready when the hold is refused, and gives %s', async (_, error, why) => {
    const { judge } = makeJudge({ open: () => Promise.reject(error) });
    judge.begin();
    await settle();

    expect(judge.isReady).toBe(false);
    expect(judge.why).toBe(why);
  });

  it.each<[string, unknown, string, boolean]>([
    ['error', new ConvexError({ kind: 'error', isFinal: false, why: 'So.' }), 'error', true],
    ['timeout', new ConvexError({ kind: 'timeout', isFinal: false, why: 'So.' }), 'timeout', true],
    [
      'malformed',
      new ConvexError({ kind: 'malformed', isFinal: false, why: 'So.' }),
      'malformed',
      true,
    ],
    ['a refusal', new ConvexError({ kind: 'error', isFinal: true, why: 'So.' }), 'error', false],
    ['a kind nobody knows', new ConvexError({ kind: 'odd' }), 'error', true],
    ['a sentence alone', new ConvexError('So.'), 'error', false],
    ['a lost connection', new Error('Connection lost while action was in flight'), 'error', true],
    ['no error at all', undefined, 'error', true],
  ])(
    'throws a failure of its kind for %s, and stays ready unless it was refused',
    async (_, thrown, kind, isReady) => {
      const { judge, askIt } = makeJudge({ ask: () => Promise.reject(thrown) });
      judge.begin();
      await settle();

      const failure = await askIt().catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(JudgeFailure);
      expect(failure).toMatchObject({ kind });
      expect(judge.isReady).toBe(isReady);
    },
  );

  it('leaves a reply of another shape as it came, for the engine to call malformed', async () => {
    for (const reply of [null, 'text', { ownPart: 3 }] as unknown as Said[]) {
      const { judge, askIt } = makeJudge({ ask: async () => reply });
      judge.begin();
      await settle();

      const said: unknown = await askIt();

      expect(said).not.toMatchObject({ specifics: null });
    }
  });

  it('sends nothing and holds nothing without a yes to the microphone', async () => {
    withdrawConsent();
    const { judge, open } = makeJudge();
    judge.begin();
    await settle();
    expect(open).not.toHaveBeenCalled();
    expect(judge.isReady).toBe(false);

    agreeTo({ microphone: true, camera: false });
    const other = makeJudge();
    other.judge.begin();
    await settle();
    withdrawConsent();
    await expect(other.askIt()).rejects.toMatchObject({ kind: 'error' });

    expect(other.ask).not.toHaveBeenCalled();
    expect(other.readRedacted).not.toHaveBeenCalled();
    expect(other.judge.isReady).toBe(false);
  });

  it('calls nobody for a question that asks for no part', async () => {
    const { judge, askIt, open, ask, close } = makeJudge({ asks: [] });
    judge.begin();
    expect(judge.isReady).toBe(true);
    await expect(askIt()).resolves.toEqual(NOTHING);
    judge.end();
    await settle();

    expect([open, ask, close].map((call) => call.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it('restores a hidden word only inside evidence, never in the draft', async () => {
    const draft = 'My manager [name] and I';
    const { judge } = makeJudge({
      open: async () => 'stop',
      ask: async () => ({ ...NOTHING, result: draft, draft }),
    });
    judge.begin();
    await settle();
    const reply = await judge.judge(
      { question: 'What changed?', asks: ['result'], heard: HEARD, earlyStop: true },
      new AbortController().signal,
    );
    expect(reply.result).toBe(restoreQuote(draft, HEARD));
    expect(reply.draft).toBe(draft);
  });

  it('gives a quote with a mark back as it was heard, so that it is found', async () => {
    const said = { ...NOTHING, ownPart: '[name] and I rewrote the parser', result: 'it held' };
    const { judge, askIt } = makeJudge({ ask: async () => said });
    judge.begin();
    await settle();

    const { ownPart, result } = await askIt();

    expect(ownPart && findQuote(toWords(HEARD), ownPart)).toEqual({ fromWord: 4, toWord: 8 });
    expect(result).toBe('it held');
  });
});

describe('restoreQuote', () => {
  it.each([
    ['a quote without a mark', 'I rewrote the parser', 'I rewrote the parser'],
    ['a mark in the middle', 'My manager [name] and I', 'my manager priya raman and i'],
    ['a mark at the start', '[name] and I rewrote', 'and i rewrote'],
    ['a mark at the end', 'My manager [name]', 'my manager'],
    [
      'a mark with letters or marks against it',
      "manager [name]'s, and I",
      'manager priya raman and i',
    ],
    ['a mark alone', '[name]', '[name]'],
    ['words nobody said beside a mark', '[name] and I won the prize', '[name] and I won the prize'],
    [
      'words from two places',
      'My manager [name] then it held',
      'my manager priya raman and i rewrote the parser and then it held',
    ],
  ])('takes %s', (_, quote, restored) => {
    expect(restoreQuote(quote, HEARD)).toBe(restored);
  });

  it('takes the last place where the words were said, and the shortest stretch there', () => {
    const heard = 'I told Ravi it broke. I told Mei Ling it broke, and it broke.';

    expect(restoreQuote('I told [name] it broke', heard)).toBe('i told mei ling it broke');
  });

  it.each([
    'I asked Priya to call 9123 4567, and I fixed the billing service.',
    'Then my manager Sarah Chen and I moved it to a queue in two days.',
    'We wrote to priya@example.com and I rebuilt the page by hand.',
  ])('finds every run of six words of the redacted text again: %s', (heard) => {
    const redacted = redact(heard).split(' ');
    expect(redacted.join(' ')).not.toBe(heard);
    for (let from = 0; from + 6 <= redacted.length; from++) {
      const quote = redacted.slice(from, from + 6).join(' ');

      expect(findQuote(toWords(heard), restoreQuote(quote, heard))).not.toBeNull();
    }
  });
});
