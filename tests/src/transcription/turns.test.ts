import { describe, expect, it } from 'vitest';
import { redact } from '../../../shared/redact/redact';
import { joinTexts, readMessage, TurnLog } from '../../../src/transcription/turns';
import { listRecordings, readRecording } from '../../fixtures/transcripts/read';

/**
 * Plays the messages of a recording into a log, without any timing.
 *
 * @param number - The number of the recording.
 * @param startsAt - Where the sound of each connection starts on the clock of the answer.
 * @param until - How many messages of the last connection to play. All of them when left out.
 */
function play(number: string, startsAt: readonly number[] = [0], until?: number): TurnLog {
  const log = new TurnLog();
  const { connections } = readRecording(number);
  for (const [connection, happenings] of connections.entries()) {
    const isLast = connection === connections.length - 1;
    for (const happening of happenings.slice(0, isLast ? until : undefined)) {
      const message =
        'message' in happening ? readMessage(JSON.stringify(happening.message)) : null;
      if (message?.kind === 'turn') {
        log.take(connection, startsAt[connection] ?? 0, message.turn);
      }
    }
  }
  return log;
}

/**
 * Reads the text of the words of a log.
 *
 * @param log - The log.
 */
function textOf(log: TurnLog): string {
  return log.words.map(({ text }) => text).join(' ');
}

/**
 * Makes the text of a `Turn` message.
 *
 * @param order - The place of the turn.
 * @param words - Its words. Each lasts 100 ms and follows the one before it.
 * @param rest - What else the message says, or says otherwise.
 */
function makeTurn(order: number, words: string, rest: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'Turn',
    turn_order: order,
    turn_is_formatted: true,
    end_of_turn: false,
    transcript: words,
    words: words
      .split(' ')
      .filter((text) => text !== '')
      .map((text, index) => ({
        text,
        start: order * 1000 + index * 100,
        end: order * 1000 + index * 100 + 100,
        word_is_final: false,
      })),
    ...rest,
  });
}

/**
 * Puts messages into a log of one connection.
 *
 * @param messages - The texts of the messages.
 */
function logOf(...messages: string[]): TurnLog {
  const log = new TurnLog();
  for (const text of messages) {
    const message = readMessage(text);
    if (message?.kind === 'turn') {
      log.take(0, 0, message.turn);
    }
  }
  return log;
}

describe('the recordings', () => {
  it.each(listRecordings())('%s says that it was made by hand, and after which page', (name) => {
    const recording = readRecording(name.slice(0, 2));

    expect(recording.origin).toBe('made by hand');
    expect(recording.follows).toMatch(/^https:\/\/assemblyai\.com\/docs\/streaming\//);
    expect(recording.readOn).toMatch(/^2026-12-\d\d$/);
    expect(recording.connections.length).toBeGreaterThan(0);
  });
});

describe('the words of an answer', () => {
  it('are those of the last message of each turn, with their times', () => {
    expect(play('01', [0], 3).words.map(({ text }) => text)).toEqual(['My', 'name']);
    expect(play('01').words).toEqual([
      { text: 'My', start: 1216, end: 1635 },
      { text: 'name', start: 1676, end: 2515 },
      { text: 'is', start: 2556, end: 2975 },
      { text: 'Sonny.', start: 3016, end: 4155 },
    ]);
  });

  it('are neither doubled nor lost when they become final', () => {
    expect(textOf(play('02', [0], 3))).toBe('I moved the bill');
    expect(textOf(play('02', [0], 4))).toBe('I moved the billing service');
    expect(textOf(play('02'))).toBe('I moved the billing service.');
  });

  it('keep the turn that was cut, and go on after it on the same clock', () => {
    const log = play('04', [0, 2600]);

    expect(textOf(log)).toBe('I led the move. We cut the cost by half.');
    expect(log.words.slice(6, 8)).toEqual([
      { text: 'the', start: 2500, end: 2600 },
      { text: 'cost', start: 2700, end: 3080 },
    ]);
  });

  it('stand in the order of the turns, whatever order the messages come in', () => {
    expect(textOf(play('08', [0], 3))).toBe('First I Then I');
    expect(textOf(play('08', [0], 4))).toBe('First I asked. Then I');
    expect(textOf(logOf(makeTurn(1, 'Then'), makeTurn(0, 'First')))).toBe('First Then');
    expect(textOf(play('08'))).toBe('First I asked. Then I wrote.');
  });

  it('are not taken back by a late message from before the end of the turn', () => {
    const over = { end_of_turn: true };
    const plain = { end_of_turn: true, turn_is_formatted: false };

    expect(textOf(logOf(makeTurn(0, 'I did it.', over), makeTurn(0, 'I did')))).toBe('I did it.');
    expect(textOf(logOf(makeTurn(0, 'i did it', plain), makeTurn(0, 'I did it.', over)))).toBe(
      'I did it.',
    );
    expect(textOf(logOf(makeTurn(0, 'I did it.', over), makeTurn(0, 'i did it', plain)))).toBe(
      'I did it.',
    );
  });

  it('go when a turn comes again without them', () => {
    expect(textOf(logOf(makeTurn(0, 'I led the move')))).toBe('I led the move');
    expect(textOf(logOf(makeTurn(0, 'I led the move'), makeTurn(0, 'I left')))).toBe('I left');
    expect(textOf(logOf(makeTurn(0, 'noise'), makeTurn(0, '', { end_of_turn: true })))).toBe('');
  });

  it('never end before they begin', () => {
    const words = [{ text: 'so', start: 900, end: 700, word_is_final: true }];

    expect(logOf(makeTurn(0, '', { words })).words).toEqual([{ text: 'so', start: 700, end: 900 }]);
  });

  it('end where the latest of them ends', () => {
    expect(new TurnLog().endsAt).toBe(0);
    expect(play('01').endsAt).toBe(4155);
  });
});

describe('the text that is redacted', () => {
  it('joins the turns, so that a number said over two of them is found', () => {
    const log = play('03');

    expect(textOf(log)).toBe('You can call me on 9123. 4567 after six.');
    expect(redact(log.text)).toBe('You can call me on [contact] after six.');
  });

  it('leaves out the mark between two figures at the end of a turn, and no other', () => {
    const over = { end_of_turn: true };
    const text = (one: string, other: string) =>
      logOf(makeTurn(0, one, over), makeTurn(1, other, over)).text;

    expect(text('My number is 912,', '345 678.')).toBe('My number is 912 345 678.');
    expect(text('It was 2019.', 'We left.')).toBe('It was 2019. We left.');
    expect(text('We left.', '40 stayed.')).toBe('We left. 40 stayed.');
    expect(text('It was 12. 34 of us', 'left.')).toBe('It was 12. 34 of us left.');
  });

  it.each([
    '',
    '.',
    ',',
    '?',
    '!',
    '...',
    '\u2026',
    ' ...',
    ';',
    ':',
    '?!',
    ".'",
    '.\u2019',
    '."',
    '?\u201d',
    '-',
    ' \u2014',
  ])('has a number that is split by a turn that ends on "%s"', (mark) => {
    const over = { end_of_turn: true };
    const { text } = logOf(
      makeTurn(0, `Call me on 9123${mark}`, over),
      makeTurn(1, '4567 after six.', over),
    );

    expect(redact(text)).toBe('Call me on [contact] after six.');
    expect(redact(joinTexts([`Call me on 912${mark}`, `34${mark}`, '567']))).toBe(
      'Call me on [contact]',
    );
  });

  it.each(['.', '?', '!', '...'])(
    'makes no telephone number of two ordinary sentences with "%s" between their figures',
    (mark) => {
      for (const [one, other] of [
        ['We grew to 40', '12 of them were engineers.'],
        ['It was 2019', '2020 was better.'],
        ['We served 8000', '9000 came a year later.'],
        ['It cost 4,000,000', '12 people built it.'],
        ['You can ask me about 2019', '300 people joined.'],
      ] as const) {
        const text = joinTexts([one + mark, other]);
        expect(redact(text)).toBe(text);
      }
      expect(redact(joinTexts([`We cut it by 40%${mark}`, '12 of us did.']))).toBe(
        `We cut it by 40%${mark} 12 of us did.`,
      );
    },
  );

  it('loses two figures that together look like a telephone number, and nothing around them', () => {
    expect(redact(joinTexts(['I had 6150!', '2019 was better.']))).toBe(
      'I had [contact] was better.',
    );
  });
});

describe('readMessage', () => {
  it('knows an end, and an error with its code', () => {
    expect(readMessage('{"type":"Termination","audio_duration_seconds":1}')).toEqual({
      kind: 'ended',
    });
    expect(readMessage('{"type":"Error","error_code":3005,"error":"Session Cancelled"}')).toEqual({
      kind: 'error',
      code: 3005,
    });
    expect(readMessage('{"type":"Error"}')).toEqual({ kind: 'error', code: null });
  });

  it.each([
    '{"type":"Begin"}',
    '{"type":"SpeechStarted","timestamp":1}',
    '{"type":"Something new"}',
    '{}',
    'null',
    '[]',
    'not JSON',
    makeTurn(0, 'one', { turn_order: '0' }),
    makeTurn(0, 'one', { words: undefined }),
    makeTurn(0, 'one', { words: [null] }),
    makeTurn(0, 'one', { words: [{ text: 'one', start: 1 }] }),
    makeTurn(0, 'one', { words: [{ text: 1, start: 1, end: 2 }] }),
  ])('passes over %s', (text) => {
    expect(readMessage(text)).toBeNull();
  });

  it('passes over what is not text', () => {
    expect(readMessage(new ArrayBuffer(2))).toBeNull();
  });
});
