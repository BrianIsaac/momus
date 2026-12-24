import { vi } from 'vitest';
import type { SoundFrame } from '../../../src/transcription/pcmWorklet';

/** A microphone track that notes when it is stopped, and can be lost. */
export class FakeTrack extends EventTarget {
  readonly stop = vi.fn();
}

/** The audio context of a browser, as far as the microphone uses it. */
export class FakeContext {
  static readonly made: FakeContext[] = [];
  static loads: () => Promise<void> = async () => {};
  readonly source = { connect: vi.fn() };
  readonly close = vi.fn(async () => {});
  readonly resume = vi.fn(async () => {});
  readonly createMediaStreamSource = vi.fn(() => this.source);
  readonly audioWorklet = { addModule: vi.fn((_address: string) => FakeContext.loads()) };

  constructor() {
    FakeContext.made.push(this);
  }
}

/** The page's side of the worklet. */
export class FakeNode extends EventTarget {
  static readonly made: FakeNode[] = [];
  readonly port = { onmessage: null as ((event: { data: SoundFrame }) => void) | null };
  readonly given: readonly unknown[];

  constructor(...given: readonly unknown[]) {
    super();
    this.given = given;
    FakeNode.made.push(this);
  }
}

/** Asks the person for the microphone, as the browser does. */
export const getUserMedia = vi.fn<(wanted: MediaStreamConstraints) => Promise<unknown>>();

/**
 * Gives the page a microphone that is not there.
 *
 * @returns Its one track.
 */
export function plugIn(): FakeTrack {
  const track = new FakeTrack();
  FakeContext.made.length = 0;
  FakeContext.loads = async () => {};
  FakeNode.made.length = 0;
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] });
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('AudioWorkletNode', FakeNode);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  return track;
}
