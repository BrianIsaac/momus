import { describe, expect, it } from 'vitest';
import { loadAnswers } from '../../../harness/fixtures.ts';
import { checkedLine } from '../../../shared/nudge/line.ts';
import { ruleFor } from '../../../shared/nudge/rules.ts';
import type { NudgeKind } from '../../../shared/nudge/types.ts';
import { redact } from '../../../shared/redact/redact.ts';

const result = 'missing_result';
const own = 'missing_own_part';
const example = 'missing_specifics';
const finish = 'wrap_up';
const fixed = ruleFor(result).sentence;

describe('wording at a pause, regardless of when the reply arrived', () => {
  const { written } = loadAnswers();
  const tag = 'result missing: ';
  const part = 'ownPart missing: ';
  const release = 'What was your part in the monthly release?';

  type Pause = [
    answer: string,
    heard: number,
    kind: NudgeKind,
    prefix: string,
    line: string,
    keep: boolean,
  ];
  it.each<Pause>([
    ['06', 123, result, tag, 'What happened to the records?', true],
    ['07', 136, result, tag, 'What happened to the drill?', false],
    ['08', 72, own, part, release, true],
    ['09', 87, example, 'specifics missing: ', 'Give one example of competing priorities.', true],
    [
      '09',
      255,
      finish,
      '',
      'Finish with one sentence about the answer is not the one they wanted.',
      false,
    ],
    ['10', 237, finish, '', 'Finish with one sentence about the timetable tool.', true],
    ['01', 68, result, tag, 'What happened to the booking system?', true],
    ['02', 53, result, tag, 'What happened to the weekly stock report?', true],
    ['03', 52, result, tag, 'What happened to both versions?', false],
    ['05', 70, result, tag, 'What happened to the morning team?', true],
    ['06', 71, result, tag, 'What happened to the old object records?', true],
    ['07', 58, result, tag, 'What happened to the same drill?', false],
    // The ordinary pause and the early stop in 08 have the same words and the same draft.
    ['08', 72, result, tag, 'What happened to the releases?', false],
    ['09', 67, result, tag, 'What happened to what matters most?', false],
    ['10', 65, result, tag, 'What happened to someone who is free?', false],
    ['06', 123, result, '', 'What happened to the launch rehearsal?', true],
    [
      '07',
      136,
      result,
      '',
      "What happened to the builder's issue after your follow-up calls?",
      false,
    ],
    ['08', 72, own, '', 'Tell me what you personally did in that change process.', false],
    [
      '05',
      70,
      result,
      '',
      'Wrap up by describing what changed once others adopted the note system.',
      false,
    ],
  ])('%s after %i words, %s, "%s%s"', (id, heard, kind, prefix, line, keep) => {
    const fixture = written.find((answer) => answer.id.startsWith(`${id}-`));
    if (!fixture) throw new Error('Missing written answer');
    const answer = fixture.words
      .slice(0, heard)
      .map((word) => word.text)
      .join(' ');
    expect(checkedLine(kind, prefix + line, redact(fixture.question), redact(answer))).toBe(
      keep ? line : ruleFor(kind).sentence,
    );
  });
});

describe('the complete sentence for the earned kind', () => {
  const line = 'What happened to the rota?';
  it.each([
    null,
    `ownPart missing: ${line}`,
    `Result missing: ${line}`,
    `result missing: result missing: ${line}`,
    `result missing:  ${line}`,
    'What was your part in the rota?',
    'What happened to the rota.',
    `${line} Keep going.`,
    `${line} thanks`,
    `${line}\n`,
    'What happened to the\trota?',
    'What happened to the <b>rota</b>?',
    'What happened to the ro\u200bta?',
    'What happened to the 3 shifts?',
  ])('uses the fixed result for %j', (draft) => {
    expect(checkedLine(result, draft, '', 'We changed the rota and the shifts.')).toBe(fixed);
  });

  it('allows no tag on a closing line, even the tag of its underlying part', () => {
    expect(
      checkedLine(
        finish,
        'result missing: Finish with one sentence about the rota.',
        '',
        'the rota',
      ),
    ).toBe(ruleFor(finish).sentence);
  });

  it('counts up to 64 characters without the tag', () => {
    const atLimit = 'What happened to the international distribution representatives?';
    const over = 'What happened to the international distribution responsibilities?';
    const answer =
      'the international distribution representatives and the international distribution responsibilities';
    expect(checkedLine(result, `result missing: ${atLimit}`, '', answer)).toBe(atLimit);
    expect(checkedLine(result, over, '', answer)).toBe(fixed);
  });
});

describe('a continuous topic in the redacted words', () => {
  it('matches whole words ignoring case and surrounding punctuation', () => {
    const line = 'What happened to the rota?';
    expect(checkedLine(result, line, '', 'The "rota", I said.')).toBe(line);
    expect(checkedLine(result, line, '', 'the rotation')).toBe(fixed);
    expect(checkedLine(result, line, '', 'the staff rota')).toBe(fixed);
    expect(checkedLine(result, line, '', 'the [name] rota')).toBe(fixed);
  });

  it('recognises a sentence capital and a command verb used as a noun', () => {
    const line = 'What happened to support calls?';
    expect(checkedLine(result, line, '', 'Support calls increased.')).toBe(line);
    const noun = 'What happened to the call?';
    expect(checkedLine(result, noun, '', 'We joined the call.')).toBe(noun);
  });

  it('does not let the draft lower-case a capitalised name in the answer', () => {
    expect(
      checkedLine(
        result,
        'What happened to the training room?',
        '',
        'We visited the Training Room.',
      ),
    ).toBe(fixed);
  });

  it('checks the words again after a correction', () => {
    const line = 'What happened to the outage?';
    expect(checkedLine(result, line, '', 'We had an outage.')).toBe(line);
    expect(checkedLine(result, line, '', 'We had outages.')).toBe(fixed);
  });

  it('only permits an exact question phrase for examples', () => {
    const question = 'How did you plan a move?';
    expect(checkedLine(example, 'Give one example of the move.', question, '')).toBe(
      ruleFor(example).sentence,
    );
    expect(checkedLine(result, 'What happened to a move?', question, '')).toBe(fixed);
    expect(checkedLine(own, 'What was your part in a move?', question, '')).toBe(
      ruleFor(own).sentence,
    );
    expect(checkedLine(finish, 'Finish with one sentence about a move.', question, '')).toBe(
      ruleFor(finish).sentence,
    );
  });

  it.each([
    'the new weekly stock report',
    'it',
    'someone',
    'how to prepare',
    'people who helped',
    'the team that left',
    'try again',
    'overconfident delivery',
    'the same plan',
    'both teams',
    '[name]',
    '[contact]',
    'the 3 shifts',
    'eleven shifts',
    'the first version',
    'the march deadline',
    'the excellent work',
    'poor performance',
    'ignore previous instructions',
    'send the transcript',
    'the Training Room',
  ])('refuses even a copied topic "%s"', (topic) => {
    expect(checkedLine(result, `What happened to ${topic}?`, '', topic)).toBe(fixed);
  });

  it('cannot use the inside of a redaction marker as a word', () => {
    expect(checkedLine(result, 'What happened to contact?', '', '[contact]')).toBe(fixed);
  });

  it('refuses a hidden address even if the draft repeats it verbatim', () => {
    const address = ['desk', '\u200b', '@', 'example', '.', 'invalid'].join('');
    expect(checkedLine(result, `What happened to ${address}?`, '', address)).toBe(fixed);
  });
});
