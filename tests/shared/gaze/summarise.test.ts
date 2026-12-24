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

interface Fixture {
  readonly worked: string;
  readonly look: Omit<Stretch, 'ms'>;
  readonly answer: readonly Stretch[];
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

describe('the number fixtures', () => {
  const names = readdirSync(FOLDER);

  it.each(names)('give the sentences worked out by hand for %s', (name) => {
    const fixture = JSON.parse(readFileSync(`${FOLDER}/${name}`, 'utf8')) as Fixture;
    const look = direct(fixture.look);
    if (!look) {
      throw new Error('A fixture needs a look at the camera.');
    }

    const counted = count(
      fixture.answer.map((stretch) => [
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
        /^(?:"(?:look|answer|ms|matrix|eyes|unread)"|true|[-\d.,:[\]{}])+$/,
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

  it('gives slips of two kinds in a row to what was before them', () => {
    expect(
      count([
        ['facing', 5000],
        ['away', 300],
        ['absent', 300],
        ['facing', 5000],
      ]),
    ).toMatchObject({ facedCameraPercent: 100, outOfPicturePercent: 0 });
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
