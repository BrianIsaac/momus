/**
 * The part of the microphone that runs on the audio thread of the browser. It is loaded as a file of
 * its own, so nothing here may be imported by the page, except for its types.
 */

/** Fifty milliseconds of sound. */
export interface SoundFrame {
  /** 800 samples of 16 kHz, 16-bit, little-endian, mono PCM. */
  readonly pcm: ArrayBuffer;
  /** How loud it was: the root mean square of the samples, from 0 for silence to 1. */
  readonly level: number;
  /**
   * How loud each 10 ms of it was, in order, by the same measure. They tell where in the 50 ms a sound
   * begins and ends. Absent when it is not known.
   */
  readonly fineLevels?: readonly number[];
}

/** What a browser gives to code that runs on its audio thread. */
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

const PCM_RATE = 16_000;
const FRAME_SAMPLES = 800;
/** 10 ms. Its level can swing: a voice under 100 Hz has a longer wave than 10 ms, and noise does swing it. */
const FINE_SAMPLES = 160;
const LOUDEST = 32_767;
/** How many samples of the slower rate the filter reaches to each side. More is sharper. */
const REACH = 16;
/** Where the filter starts to take away, as a part of what the slower rate can hold. */
const EDGE = 0.9;
/** What is taken in while the microphone gives nothing, so that time goes on. */
const SILENCE = new Float32Array(128);

/**
 * Turns samples at the rate of the device into samples at 16 kHz. What is too high for 16 kHz is
 * filtered out: it would come back as a sound that was never there.
 */
class Resampler {
  readonly #rate: number;
  readonly #reach: number;
  readonly #weights = new Map<number, Float32Array>();
  /** The samples that are still needed. The first of them is number `#from`. */
  #kept: Float32Array;
  #from: number;
  #made = 0;

  /**
   * @param rate - The sample rate of the device.
   */
  constructor(rate: number) {
    this.#rate = rate;
    this.#reach = Math.ceil(REACH * Math.max(1, rate / PCM_RATE));
    this.#kept = new Float32Array(this.#reach);
    this.#from = -this.#reach;
  }

  /**
   * Takes the next samples of the device.
   *
   * @param samples - The samples.
   * @returns Every sample at 16 kHz that can be made now.
   */
  take(samples: Float32Array): number[] {
    const kept = new Float32Array(this.#kept.length + samples.length);
    kept.set(this.#kept);
    kept.set(samples, this.#kept.length);
    const end = this.#from + kept.length;
    const made: number[] = [];
    let first = this.#findFirst();
    while (first + 2 * this.#reach <= end) {
      const weights = this.#weigh((this.#made * this.#rate) % PCM_RATE);
      let sum = 0;
      for (let index = 0; index < weights.length; index++) {
        sum += (weights[index] as number) * (kept[first - this.#from + index] as number);
      }
      made.push(sum);
      this.#made++;
      first = this.#findFirst();
    }
    this.#kept = kept.slice(first - this.#from);
    this.#from = first;
    return made;
  }

  /** Finds the first sample of the device that the next sample at 16 kHz is made from. */
  #findFirst(): number {
    return Math.floor((this.#made * this.#rate) / PCM_RATE) - this.#reach + 1;
  }

  /**
   * Works out how much each sample of the device counts. The places repeat, so each is kept.
   *
   * @param place - How far the wanted sample lies beyond one of the device, in 16,000ths of a sample.
   */
  #weigh(place: number): Float32Array {
    const known = this.#weights.get(place);
    if (known) {
      return known;
    }
    const edge = EDGE * Math.min(1, PCM_RATE / this.#rate);
    const raw = Float32Array.from({ length: 2 * this.#reach }, (_, index) => {
      const away = index - this.#reach + 1 - place / PCM_RATE;
      const turn = Math.PI * edge * away;
      const wave = turn === 0 ? 1 : Math.sin(turn) / turn;
      return wave * Math.cos((Math.PI * away) / (2 * this.#reach)) ** 2;
    });
    const total = raw.reduce((sum, weight) => sum + weight, 0);
    const weights = raw.map((weight) => weight / total);
    this.#weights.set(place, weights);
    return weights;
  }
}

/** Sends the page every fifty milliseconds of sound, with its level. It makes no sound itself. */
class PcmProcessor extends AudioWorkletProcessor {
  readonly #resampler = new Resampler(sampleRate);
  #samples: number[] = [];

  /**
   * Takes the sound of the last few milliseconds. The browser calls it.
   *
   * @param inputs - The samples of every channel of every input.
   * @returns True, to be called again.
   */
  process(inputs: readonly (readonly Float32Array[])[]): boolean {
    this.#samples.push(...this.#resampler.take(inputs[0]?.[0] ?? SILENCE));
    while (this.#samples.length >= FRAME_SAMPLES) {
      const frame = makeFrame(this.#samples.slice(0, FRAME_SAMPLES));
      this.#samples = this.#samples.slice(FRAME_SAMPLES);
      this.port.postMessage(frame, [frame.pcm]);
    }
    return true;
  }
}

/**
 * Writes samples as PCM and measures how loud they are, all of them and each 10 ms.
 *
 * @param samples - The samples of one frame.
 */
function makeFrame(samples: readonly number[]): SoundFrame {
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  const fineSquares: number[] = [];
  let squares = 0;
  for (const [index, sample] of samples.entries()) {
    const kept = Math.max(-1, Math.min(1, sample));
    pcm.setInt16(index * 2, Math.round(kept * LOUDEST), true);
    squares += kept * kept;
    const part = Math.floor(index / FINE_SAMPLES);
    fineSquares[part] = (fineSquares[part] ?? 0) + kept * kept;
  }
  return {
    pcm: pcm.buffer,
    level: Math.sqrt(squares / samples.length),
    fineLevels: fineSquares.map((sum) => Math.sqrt(sum / FINE_SAMPLES)),
  };
}

registerProcessor('momus-pcm', PcmProcessor);
