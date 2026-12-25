// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, type Rolldown } from 'vite';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SoundFrame } from '../../../src/transcription/pcmWorklet';

/** The part of the processor that a browser calls. */
interface Processor {
  process(inputs: readonly (readonly Float32Array[])[]): boolean;
}

/** How many samples a browser hands over at a time. */
const BLOCK = 128;

const registered = new Map<string, new () => Processor>();
const post = vi.fn<(frame: SoundFrame, transfer: readonly unknown[]) => void>();

beforeAll(async () => {
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      readonly port = { postMessage: post };
    },
  );
  vi.stubGlobal('registerProcessor', (name: string, processor: new () => Processor) => {
    registered.set(name, processor);
  });
  await import('../../../src/transcription/pcmWorklet');
});

/**
 * Makes the processor of a device.
 *
 * @param rate - The sample rate of the device.
 */
function makeProcessor(rate: number): Processor {
  vi.stubGlobal('sampleRate', rate);
  const Made = registered.get('momus-pcm');
  if (!Made) {
    throw new Error('Nothing was registered.');
  }
  return new Made();
}

/**
 * Plays a sound to a new processor.
 *
 * @param rate - The sample rate of the device.
 * @param seconds - How long the sound lasts.
 * @param sound - The sound, from -1 to 1, by its time in seconds.
 * @returns What the processor reported.
 */
function play(rate: number, seconds: number, sound: (time: number) => number): SoundFrame[] {
  post.mockClear();
  const processor = makeProcessor(rate);
  for (let from = 0; from < rate * seconds; from += BLOCK) {
    processor.process([
      [Float32Array.from({ length: BLOCK }, (_, at) => sound((from + at) / rate))],
    ]);
  }
  return post.mock.calls.map(([frame]) => frame);
}

/**
 * Joins the samples of some frames.
 *
 * @param frames - The frames.
 */
function samplesOf(frames: readonly SoundFrame[]): number[] {
  return frames.flatMap(({ pcm }) => {
    const view = new DataView(pcm);
    return Array.from({ length: pcm.byteLength / 2 }, (_, at) => view.getInt16(at * 2, true));
  });
}

/**
 * Makes a pure tone.
 *
 * @param pitch - Its frequency.
 * @param loudness - Its highest value.
 */
function tone(pitch: number, loudness: number): (time: number) => number {
  return (time) => loudness * Math.sin(2 * Math.PI * pitch * time);
}

describe('the worklet', () => {
  it.each([16_000, 22_050, 44_100, 48_000, 96_000])(
    'turns sound at %i samples a second into 50 ms of 16 kHz PCM at a time',
    (rate) => {
      const frames = play(rate, 1.01, tone(440, 0.5));

      expect(frames).toHaveLength(20);
      expect(frames.map(({ pcm }) => pcm.byteLength)).toEqual(Array(20).fill(1600));
      const samples = samplesOf(frames).slice(100);
      const wanted = samples.map((_, at) => 32767 * tone(440, 0.5)((at + 100) / 16_000));
      const worst = Math.max(...samples.map((sample, at) => Math.abs(sample - (wanted[at] ?? 0))));
      expect(worst).toBeLessThan(32767 * 0.005);
    },
  );

  it('leaves out what is too high for 16 kHz, which would come back as another tone', () => {
    const [heard, hidden] = [1000, 12_000].map((pitch) =>
      Math.max(...samplesOf(play(48_000, 0.5, tone(pitch, 0.5))).slice(100)),
    );

    expect(heard).toBeGreaterThan(16_000);
    expect(hidden).toBeLessThan(160);
  });

  it('reports how loud each 50 ms was, from 0 for silence to 1', () => {
    const levels = play(48_000, 0.3, (time) => (time < 0.1 ? 0 : tone(400, 0.2)(time))).map(
      ({ level }) => level,
    );

    expect(levels[0]).toBe(0);
    expect(levels[1]).toBeLessThan(0.01);
    expect(levels[3]).toBeCloseTo(0.2 / Math.SQRT2, 2);
  });

  it('reports how loud each 10 ms of them was as well, which together are as loud as the 50', () => {
    const frames = play(16_000, 0.3, (time) => (time < 0.12 ? 0 : tone(400, 0.2)(time)));

    // The filter takes in one more millisecond of sound before it can say what the last sample is.
    expect(frames).toHaveLength(5);
    const fine = frames.flatMap(({ fineLevels = [] }) => fineLevels);
    expect(fine).toHaveLength(25);
    for (const level of fine.slice(0, 11)) {
      expect(level).toBe(0);
    }
    for (const level of fine.slice(13)) {
      expect(level).toBeCloseTo(0.2 / Math.SQRT2, 2);
    }
    for (const { level, fineLevels = [] } of frames) {
      const squares = fineLevels.reduce((sum, part) => sum + part * part, 0);
      expect(Math.sqrt(squares / 5)).toBeCloseTo(level, 10);
    }
  });

  it.each([16_000, 44_100, 48_000, 96_000])(
    'reports 20 times and 100 levels of 10 ms in a second, at %i samples a second',
    (rate) => {
      const frames = play(rate, 10.01, tone(440, 0.5));

      expect(frames).toHaveLength(200);
      expect(frames.flatMap(({ fineLevels = [] }) => fineLevels)).toHaveLength(1_000);
    },
  );

  it('keeps to the range of PCM when the sound is too loud', () => {
    const samples = samplesOf(play(16_000, 0.2, (time) => (time < 0.1 ? 3 : -3)));

    expect(Math.max(...samples)).toBe(32767);
    expect(Math.min(...samples)).toBe(-32767);
  });

  it('counts time as silence while the microphone gives nothing', () => {
    post.mockClear();
    const processor = makeProcessor(16_000);

    for (let block = 0; block < 26; block++) {
      expect(processor.process(block % 2 === 0 ? [[]] : [])).toBe(true);
    }

    expect(post.mock.calls.map(([{ level }]) => level)).toEqual([0, 0, 0, 0]);
  });

  it('hands the sound over instead of copying it', () => {
    const [frame] = play(16_000, 0.05, tone(440, 0.5));

    expect(post.mock.calls[0]?.[1]).toEqual([frame?.pcm]);
  });
});

it('is built as a file of its own, which the policy of the page lets it load', async () => {
  const root = mkdtempSync(join(tmpdir(), 'worklet-'));
  const microphone = resolve('src/transcription/microphone.ts');
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.ts"></script>');
  writeFileSync(
    join(root, 'main.ts'),
    `import { openMicrophone } from ${JSON.stringify(microphone)}; openMicrophone(console);`,
  );

  const built = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    build: { write: false },
  });
  rmSync(root, { recursive: true });

  const { output } = built as Rolldown.RolldownOutput;
  const texts = output.map((file) => ({
    name: file.fileName,
    text: file.type === 'chunk' ? file.code : Buffer.from(file.source).toString(),
  }));
  const worklet = texts.filter(({ text }) => text.includes('registerProcessor'));
  expect(worklet.map(({ name }) => name)).toEqual([
    expect.stringMatching(/^assets\/pcmWorklet-.+\.js$/),
  ]);
  expect(
    texts.some(
      ({ name, text }) => !name.includes('Worklet') && text.includes(worklet[0]?.name ?? '-'),
    ),
  ).toBe(true);
  expect(texts.filter(({ text }) => /["'`](?:data|blob):/.test(text))).toEqual([]);
});
