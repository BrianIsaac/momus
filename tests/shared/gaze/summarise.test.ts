import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  classifyGaze,
  EYE_PLACES,
  type EyeLook,
  type Gaze,
  readDirection,
} from '../../../shared/gaze/classify.ts';
import {
  describeGaze,
  type GazeGap,
  type GazeMeasures,
  startGazeTally,
} from '../../../shared/gaze/summarise.ts';

const FOLDER = 'tests/fixtures/gaze';
const STEP_MS = 100;

/** What the face engine would give for a stretch of time. No numbers means that it found no face. */
interface Stretch {
  readonly ms: number;
  readonly matrix?: readonly number[];
  /** In the order of `EYE_PLACES`. */
  readonly eyes?: readonly number[];
  /** True when no picture could be read. */
  readonly unread?: boolean;
}

/** Stretches that come round again and again. */
interface Round {
  readonly repeat: number;
  readonly answer: readonly Stretch[];
}

interface Fixture {
  readonly worked: string;
  readonly look: Omit<Stretch, 'ms'>;
  readonly answer: readonly (Stretch | Round)[];
  readonly sentences: readonly string[];
}

/**
 * Reads the direction out of the numbers of a fixture.
 *
 * @param numbers - The matrix and the eyes.
 */
function direct({ matrix, eyes }: Omit<Stretch, 'ms'>) {
  if (!matrix || !eyes) {
    return null;
  }
  const names = Object.keys(EYE_PLACES);
  const look = Object.fromEntries(names.map((name, index) => [name, eyes[index]]));
  return readDirection(matrix, look as unknown as EyeLook);
}

/**
 * Counts an answer made of stretches, ten readings a second.
 *
 * @param stretches - What was seen in each, or null when nothing could be read.
 * @param startMs - What the clock says at the start.
 */
function count(
  stretches: readonly (readonly [Gaze | null, number])[],
  startMs = 0,
): GazeMeasures | GazeGap {
  const tally = startGazeTally(startMs);
  let atMs = startMs;
  for (const [gaze, ms] of stretches) {
    for (let passed = 0; passed < ms; passed += STEP_MS) {
      if (gaze) {
        tally.addGaze(gaze, atMs + passed);
      }
    }
    atMs += ms;
  }
  return tally.finishGaze(atMs);
}

/**
 * Writes a pattern of stretches out as often as it comes round.
 *
 * @param times - How often.
 * @param pattern - The stretches.
 */
function repeat<Part>(times: number, pattern: readonly Part[]): Part[] {
  return Array.from({ length: times }, () => pattern).flat();
}

describe('the number fixtures', () => {
  const names = readdirSync(FOLDER);

  it.each(names)('give the sentences worked out by hand for %s', (name) => {
    const fixture = JSON.parse(readFileSync(`${FOLDER}/${name}`, 'utf8')) as Fixture;
    const look = direct(fixture.look);
    if (!look) {
      throw new Error('A fixture needs a look at the camera.');
    }

    const stretches = fixture.answer.flatMap((part) =>
      'repeat' in part ? repeat(part.repeat, part.answer) : [part],
    );
    const counted = count(
      stretches.map((stretch) => [
        stretch.unread ? null : classifyGaze(direct(stretch), look),
        stretch.ms,
      ]),
    );

    expect(describeGaze(counted)).toEqual(fixture.sentences);
  });

  it('hold numbers and no picture', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !name.endsWith('.json'))).toEqual([]);
    for (const name of names) {
      const { worked, sentences, ...numbers } = JSON.parse(
        readFileSync(`${FOLDER}/${name}`, 'utf8'),
      ) as Fixture;
      expect(worked).not.toBe('');
      expect(sentences).not.toEqual([]);
      expect(JSON.stringify(numbers)).toMatch(
        /^(?:"(?:look|answer|repeat|ms|matrix|eyes|unread)"|true|[-\d.,:[\]{}])+$/,
      );
    }
  });
});

describe('startGazeTally', () => {
  it('gives three numbers and nothing else', () => {
    expect(count([['facing', 10_000]])).toEqual({
      facedCameraPercent: 100,
      lookedAwayTimes: 0,
      outOfPicturePercent: 0,
    });
  });

  it('gives a stretch shorter than 0.4 seconds to what was before it', () => {
    const slip = (ms: number) =>
      count([
        ['away', 2000],
        ['facing', ms],
        ['away', 2000],
        ['facing', 5000],
      ]);

    expect(slip(300)).toMatchObject({ lookedAwayTimes: 1 });
    expect(slip(400)).toMatchObject({ lookedAwayTimes: 0 });
  });

  it('adds slips of two kinds in a row together, and gives them back only under 0.4 seconds', () => {
    const slips = (away: number, absent: number) =>
      count([
        ['facing', 5000],
        ['away', away],
        ['absent', absent],
        ['facing', 5000],
      ]);

    expect(slips(200, 100)).toMatchObject({ facedCameraPercent: 100, outOfPicturePercent: 0 });
    // 10 of 10.4 seconds, and 10 of 10.6.
    expect(slips(200, 200)).toMatchObject({ facedCameraPercent: 96, outOfPicturePercent: 2 });
    expect(slips(300, 300)).toMatchObject({ facedCameraPercent: 94, outOfPicturePercent: 3 });
  });

  it('gives a blink to facing in the middle, at the start and at the end of an answer', () => {
    for (const blink of ['away', 'absent'] as const) {
      for (const ms of [100, 200, 300]) {
        for (const [before, after] of [
          [5000, 5000],
          [200, 5000],
          [5000, 0],
        ] as const) {
          expect(
            count([
              ['facing', before],
              [blink, ms],
              ['facing', after],
            ]),
          ).toEqual({ facedCameraPercent: 100, lookedAwayTimes: 0, outOfPicturePercent: 0 });
        }
      }
    }
  });

  it('gives a slip back only when four times as long is spent in what was before it', () => {
    const flicker = (facing: number, away: number) =>
      count(
        repeat(100, [
          ['facing', facing],
          ['away', away],
        ]),
      );

    expect(flicker(400, 100)).toMatchObject({ facedCameraPercent: 100 });
    expect(flicker(300, 100)).toMatchObject({ facedCameraPercent: 75 });
    expect(flicker(400, 300)).toMatchObject({ facedCameraPercent: 57 });
  });

  it('does not take the end of an answer, or time unseen, for a return', () => {
    expect(
      count([
        ['facing', 100],
        ['away', 300],
      ]),
    ).toMatchObject({ facedCameraPercent: 25 });
    // What was read before the hole holds for a second at most, and is lost when the hole is longer.
    expect(
      count([
        ['facing', 300],
        ['away', 300],
        [null, 1000],
        ['facing', 20_000],
      ]),
    ).toMatchObject({ facedCameraPercent: 99 });
  });

  it('goes on with a look away through a slip, and counts it from its first reading', () => {
    expect(
      count(
        repeat(5, [
          ['away', 2000],
          ['facing', 100],
        ]),
      ),
    ).toEqual({
      facedCameraPercent: 0,
      lookedAwayTimes: 1,
      outOfPicturePercent: 0,
    });
    const lookFor = (away: number) =>
      count([
        ['facing', 5000],
        ['absent', 300],
        ['away', away],
        ['facing', 5000],
      ]);
    expect(lookFor(3000)).toMatchObject({ lookedAwayTimes: 0 });
    expect(lookFor(3100)).toMatchObject({ lookedAwayTimes: 1 });
  });

  it('never makes facing the camera more than a quarter longer than it was read', () => {
    const kinds = ['facing', 'away', 'absent'] as const;
    const lengths = [100, 200, 300, 400, 700];
    const parts = kinds.flatMap((gaze) => lengths.map((ms) => [gaze, ms] as const));
    const wrong: string[] = [];
    for (const first of parts) {
      for (const second of parts) {
        for (const third of parts) {
          const pattern = [first, second, third];
          const roundMs = first[1] + second[1] + third[1];
          const facingMs = pattern.reduce(
            (sum, [gaze, ms]) => sum + (gaze === 'facing' ? ms : 0),
            0,
          );
          const counted = count(repeat(20, pattern));
          const read = (100 * facingMs) / roundMs;
          if (typeof counted === 'string' || counted.facedCameraPercent > read * 1.25 + 1) {
            wrong.push(`${pattern.join(' ')}: ${JSON.stringify(counted)}, read ${read}`);
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  it('counts a look away that the answer ends in', () => {
    expect(
      count([
        ['facing', 5000],
        ['away', 3100],
      ]),
    ).toMatchObject({ lookedAwayTimes: 1 });
  });

  it('does not join two looks away across time out of the picture, or unseen', () => {
    for (const between of ['absent', null] as const) {
      expect(
        count([
          ['facing', 20_000],
          ['away', 2000],
          [between, 1200],
          ['away', 2000],
          ['facing', 20_000],
        ]),
      ).toMatchObject({ lookedAwayTimes: 0 });
    }
  });

  it('says that too little was seen, from under nine tenths of the answer', () => {
    // The last reading before the hole holds for as long as a gap may be, and no longer.
    expect(
      count([
        [null, 2100],
        ['facing', 17_900],
      ]),
    ).toBe('tooLittleSeen');
    expect(
      count([
        [null, 2000],
        ['facing', 18_000],
      ]),
    ).toMatchObject({ facedCameraPercent: 100 });
    expect(count([[null, 10_000]])).toBe('tooLittleSeen');
    expect(count([])).toBe('tooLittleSeen');
  });

  it('never says 100% beside a look away, nor 0% when there was some', () => {
    expect(
      count([
        ['facing', 900_000],
        ['away', 3500],
      ]),
    ).toEqual({ facedCameraPercent: 99, lookedAwayTimes: 1, outOfPicturePercent: 0 });
    expect(
      count([
        ['away', 200_000],
        ['facing', 500],
      ]),
    ).toMatchObject({ facedCameraPercent: 1 });
  });

  it('never gives more than 100% together', () => {
    // 89.5% and 10.5% would round to 90% and 11%.
    expect(
      count([
        ['facing', 17_900],
        ['absent', 2100],
      ]),
    ).toMatchObject({ facedCameraPercent: 90, outOfPicturePercent: 10 });
  });

  it('comes to the whole with times that are not whole milliseconds', () => {
    const tally = startGazeTally(0.1);
    for (let index = 0; index < 100; index += 1) {
      tally.addGaze(index % 9 === 4 ? 'away' : 'facing', 0.1 + index * 33.3667);
    }

    expect(tally.finishGaze(0.1 + 100 * 33.3667)).toMatchObject({ facedCameraPercent: 100 });
    expect(count([['facing', 1000]], 0.3)).toMatchObject({ facedCameraPercent: 100 });
  });
});

/** What an answer is made of, and the facing, the looks away and the time out of the picture told. */
type Limit = readonly [
  name: string,
  answer: readonly (readonly [Gaze, number])[],
  told: readonly [facing: number, looks: number, out: number],
];

/**
 * Puts 5 seconds of facing on each side of some stretches.
 *
 * @param stretches - What was seen between the two.
 */
function between(...stretches: readonly (readonly [Gaze, number])[]): (readonly [Gaze, number])[] {
  return [['facing', 5000], ...stretches, ['facing', 5000]];
}

/*
 * What the settling costs, held as it is and not as it should be. A change to the settling turns some
 * of these red: then the figures here and in the handover of unit 10 are to be measured again.
 */
describe('the limits of the settling, as it is today', () => {
  const blink = (ms: number, gaze: Gaze = 'away') => [gaze, ms] as const;
  const back = (ms: number) => ['facing', ms] as const;
  const limits: readonly Limit[] = [
    ['a blink of 0.3 s in every second', repeat(20, [back(700), blink(300)]), [70, 0, 0]],
    ['a blink of 0.2 s in every second', repeat(20, [back(800), blink(200)]), [100, 0, 0]],
    ['0.3 s away after every 1.2 s of facing', repeat(40, [back(1200), blink(300)]), [100, 0, 0]],
    ['an answer that opens with a blink of 0.1 s', [blink(100), back(5000)], [98, 0, 0]],
    ['an answer that opens with a blink of 0.2 s', [blink(200), back(5000)], [96, 0, 0]],
    ['an answer that opens with a blink of 0.3 s', [blink(300), back(5000)], [94, 0, 0]],
    [
      'a very short answer with a third of it lost',
      [back(100), blink(300, 'absent'), back(1200), blink(300, 'absent')],
      [100, 0, 0],
    ],
    ['two blinks of 0.2 s, 0.3 s apart', between(blink(200), back(300), blink(200)), [96, 0, 0]],
    ['two blinks of 0.1 s, 0.2 s apart', between(blink(100), back(200), blink(100)), [100, 0, 0]],
    [
      'two slips of 0.3 s, 2 s apart, that come to 0.6 s in all',
      between(blink(300), back(2000), blink(300)),
      [100, 0, 0],
    ],
    [
      'seven times 0.4 s away with one reading of facing between',
      between(...repeat(7, [blink(400), back(100)])),
      [75, 1, 0],
    ],
    [
      'six times 0.4 s away with one reading of facing between',
      between(...repeat(6, [blink(400), back(100)])),
      [78, 0, 0],
    ],
    ['10 s of 0.4 s away and 0.1 s facing', repeat(20, [blink(400), back(100)]), [0, 1, 0]],
    ['30 s of 0.4 s away and 0.1 s facing', repeat(60, [blink(400), back(100)]), [0, 1, 0]],
    [
      '10 s of 0.4 s without a face and 0.1 s facing',
      repeat(20, [blink(400, 'absent'), back(100)]),
      [0, 0, 100],
    ],
    [
      '10 s away with one reading of facing in every 2',
      between(...repeat(50, [blink(100), back(100)])),
      [76, 0, 0],
    ],
    [
      '10 s away with one reading of facing in every 3',
      between(...repeat(33, [blink(200), back(100)])),
      [67, 0, 0],
    ],
    [
      '10 s away with one reading of facing in every 4',
      between(...repeat(25, [blink(300), back(100)])),
      [63, 0, 0],
    ],
    [
      '10 s away with one reading of facing in every 5',
      between(...repeat(20, [blink(400), back(100)])),
      [51, 1, 0],
    ],
    [
      '10 s away with one reading of facing in every 8',
      between(...repeat(13, [blink(700), back(100)])),
      [50, 1, 0],
    ],
    [
      '10 s away with one reading of facing in every 10',
      between(...repeat(10, [blink(900), back(100)])),
      [51, 1, 0],
    ],
    [
      'two returns of 0.2 s, 0.1 s apart, in the middle of 10 s away',
      between(blink(4800), back(200), blink(100), back(200), blink(4700)),
      [52, 2, 0],
    ],
    [
      'two returns of 0.2 s, 0.1 s apart, in the middle of 5.5 s away',
      between(blink(2500), back(200), blink(100), back(200), blink(2500)),
      [67, 0, 0],
    ],
    [
      'a look of 3.2 s with a slip of 0.3 s in it',
      between(blink(1600), back(300), blink(1300)),
      [76, 1, 0],
    ],
    [
      '3.1 s from the first reading away to the return, 3 s of them read as away',
      between(blink(300), back(100), blink(2700)),
      [77, 1, 0],
    ],
    [
      '0.3 s away, 1.1 s back to facing and 2.8 s away',
      between(blink(300), back(1100), blink(2800)),
      [78, 0, 0],
    ],
  ];

  it.each(limits)('tells %s', (_name, answer, [facing, looks, out]) => {
    expect(count(answer)).toEqual({
      facedCameraPercent: facing,
      lookedAwayTimes: looks,
      outOfPicturePercent: out,
    });
  });

  it('tells a blink of 0.2 s in every second as 82% to 96% when readings are 99 to 101 ms apart', () => {
    const told: number[] = [];
    for (let run = 1; run <= 200; run += 1) {
      let seed = run * 7919;
      const tally = startGazeTally(0);
      let atMs = 0;
      for (let reading = 0; reading < 200; reading += 1) {
        tally.addGaze(reading % 10 < 8 ? 'facing' : 'away', atMs);
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        atMs += 99 + (2 * seed) / 2_147_483_648;
      }
      const counted = tally.finishGaze(atMs);
      told.push(typeof counted === 'string' ? Number.NaN : counted.facedCameraPercent);
    }

    expect([Math.min(...told), Math.max(...told)]).toEqual([82, 96]);
  });
});

describe('a look away, timed by itself', () => {
  const away = (ms: number) => ['away', ms] as const;
  const back = (ms: number) => ['facing', ms] as const;
  const lost = (ms: number) => ['absent', ms] as const;
  const looks: readonly Limit[] = [
    [
      '3.1 s away on each side of a slip of 0.4 s',
      between(away(3100), back(400), away(3100)),
      [63, 2, 0],
    ],
    [
      '2 s away on each side of a slip of 0.4 s',
      between(away(2000), back(400), away(2000)),
      [72, 0, 0],
    ],
    [
      '2 s away on each side of 0.3 s facing and 0.1 s of no face',
      between(away(2000), back(300), lost(100), away(2000)),
      [72, 0, 1],
    ],
    [
      '2 s away on each side of 0.2 s facing and 0.1 s of no face',
      between(away(2000), back(200), lost(100), away(2000)),
      [70, 1, 0],
    ],
    [
      'an answer that ends 2.9 s away, 0.1 s facing, 0.3 s away',
      [back(5000), away(2900), back(100), away(300)],
      [60, 1, 0],
    ],
    ['an answer that ends 3 s away', [back(5000), away(3000)], [63, 0, 0]],
    [
      'an answer that ends 2.8 s away, 0.3 s of no face',
      [back(5000), away(2800), lost(300)],
      [62, 0, 0],
    ],
    ['an answer that is one look of 10 s', [away(10_000)], [0, 1, 0]],
    ['an answer that is one look of 3 s', [away(3000)], [0, 0, 0]],
    [
      'an answer that is one look of 10 s with a slip of 0.3 s near each end',
      [away(200), back(300), away(9000), lost(300), away(200)],
      [0, 1, 0],
    ],
    [
      'one look of 8.4 s with two slips of 0.3 s, 1.1 s apart',
      between(away(2900), lost(300), away(1100), back(300), away(3800)),
      [56, 1, 2],
    ],
    [
      'an answer that is one look of 4.5 s with returns of 0.3, 0.2 and 0.1 s, then 0.3 s facing',
      [away(900), back(300), away(200), back(200), away(200), back(100), away(2600), back(300)],
      [13, 1, 0],
    ],
    [
      'an answer of 1.6 s away, 0.4 s facing, 2.8 s away and 0.3 s facing',
      [away(1600), back(400), away(2800), back(300)],
      [8, 0, 0],
    ],
  ];

  it.each(looks)('tells %s', (_name, answer, [facing, times, out]) => {
    expect(count(answer)).toEqual({
      facedCameraPercent: facing,
      lookedAwayTimes: times,
      outOfPicturePercent: out,
    });
  });

  it('is told over 3 s from its first reading to its last, wherever one slip falls in it', () => {
    const wrong: string[] = [];
    for (const slip of ['facing', 'absent'] as const) {
      for (const slipMs of [100, 200, 300]) {
        for (let lookMs = 2800; lookMs <= 3600; lookMs += 100) {
          for (let beforeMs = 100; beforeMs < lookMs - slipMs; beforeMs += 100) {
            for (const after of [5000, 300, 0]) {
              const counted = count([
                ['facing', 5000],
                ['away', beforeMs],
                [slip, slipMs],
                ['away', lookMs - slipMs - beforeMs],
                ['facing', after],
              ]);
              const times = typeof counted === 'string' ? Number.NaN : counted.lookedAwayTimes;
              if (times !== (lookMs > 3000 ? 1 : 0)) {
                wrong.push(
                  `${lookMs} with ${slipMs} ${slip} after ${beforeMs}, ${after}: ${times}`,
                );
              }
            }
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  it('goes on while a late reading holds, for a second at most', () => {
    const late = (unread: number) =>
      count([['facing', 20_000], away(1500), [null, unread], away(1500), ['facing', 5000]]);

    // The last reading before the hole began 0.1 s before it.
    expect(late(900)).toMatchObject({ lookedAwayTimes: 1 });
    expect(late(1000)).toMatchObject({ lookedAwayTimes: 0 });
  });

  it('ends when one reading of facing holds for 0.4 s because the next is late', () => {
    const late = (unread: number) =>
      count([['facing', 5000], away(2000), back(100), [null, unread], away(2000), back(5000)]);

    expect(late(200)).toMatchObject({ lookedAwayTimes: 1 });
    expect(late(300)).toMatchObject({ lookedAwayTimes: 0 });
  });
});

describe('describeGaze', () => {
  it('fills the figures into the three sentences of the plan', () => {
    expect(
      describeGaze({ facedCameraPercent: 60, lookedAwayTimes: 4, outOfPicturePercent: 10 }),
    ).toEqual([
      'Faced the camera for 60% of this answer',
      'Looked away for more than three seconds, 4 times',
      'Out of the picture for 10% of this answer',
    ]);
  });

  it('writes one time and no times as a person would', () => {
    const say = (lookedAwayTimes: number) =>
      describeGaze({ facedCameraPercent: 60, lookedAwayTimes, outOfPicturePercent: 0 })[1];

    expect(say(0)).toBe('Looked away for more than three seconds, 0 times');
    expect(say(1)).toBe('Looked away for more than three seconds, 1 time');
  });

  it.each([
    ['noLookAtCamera', /no three-second look/],
    ['tooLittleSeen', /did not see enough of this answer/],
  ] as const)('says in one sentence why there is no figure: %s', (gap, words) => {
    expect(describeGaze(gap)).toEqual([expect.stringMatching(words)]);
  });

  it('says nothing about the person', () => {
    const all = [
      ...describeGaze({ facedCameraPercent: 1, lookedAwayTimes: 9, outOfPicturePercent: 9 }),
      ...describeGaze('noLookAtCamera'),
      ...describeGaze('tooLittleSeen'),
    ].join(' ');

    expect(all).not.toMatch(
      /confiden|nerv|calm|mood|emotion|express|smil|person|engag|attent|focus|score|good|poor|should/i,
    );
  });
});
