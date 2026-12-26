import { readConsent } from '../session/consent';
import { type DeviceProblem, nameProblem } from '../session/deviceProblem';
import type { SoundFrame } from './pcmWorklet';
import workletAddress from './pcmWorklet.ts?worker&url';

/** An open microphone. */
export interface Microphone {
  /** Lets the microphone go. Nothing is reported after it, and doing it twice does no harm. */
  stop(): void;
}

/** What an open microphone reports. */
export interface MicrophoneEvents {
  /** Every fifty milliseconds, with the sound, its level and that of each 10 ms, in silence as well. */
  readonly onSound: (frame: SoundFrame) => void;
  /** Once, when the browser takes the microphone away. It has been let go by then. */
  readonly onLost: () => void;
}

/** What is thrown when the browser gives no microphone, and nothing else. */
export class MicrophoneNotGiven extends Error {
  readonly problem: DeviceProblem;

  /**
   * @param cause - What the browser's own request threw.
   */
  constructor(cause: unknown) {
    super('The browser gave no microphone.', { cause });
    this.name = 'MicrophoneNotGiven';
    this.problem = nameProblem(cause);
  }
}

/**
 * Opens the microphone, if the person has said yes to it on the consent screen.
 *
 * The sound goes to `onSound` and nowhere else: not to a loudspeaker, a file or the network.
 *
 * @param events - Whom to tell.
 * @returns The open microphone.
 * @throws {MicrophoneNotGiven} When the browser does not give one.
 * @throws Error when there is no yes, and whatever goes wrong once the microphone was given. A file of
 *   the page that does not load throws what a device in use does, so it is not to be read for a reason.
 */
export async function openMicrophone({ onSound, onLost }: MicrophoneEvents): Promise<Microphone> {
  requireYes();
  const stream = await requestStream();
  let context: AudioContext | null = null;
  let isOpen = true;
  const stop = (): void => {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    for (const track of stream.getTracks()) {
      track.stop();
    }
    context?.close().catch(() => {});
  };
  const lose = (): void => {
    if (isOpen) {
      stop();
      onLost();
    }
  };

  try {
    // The browser may have waited minutes for an answer to its own question.
    requireYes();
    context = new AudioContext();
    await context.audioWorklet.addModule(workletAddress);
    const node = new AudioWorkletNode(context, 'momus-pcm', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    node.port.onmessage = ({ data }: MessageEvent<SoundFrame>) => {
      if (isOpen) {
        onSound(data);
      }
    };
    node.addEventListener('processorerror', lose);
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', lose);
    }
    context.createMediaStreamSource(stream).connect(node);
    context.resume().catch(() => {});
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}

/**
 * Asks the browser for the microphone.
 *
 * @throws {MicrophoneNotGiven} When it does not give one.
 */
async function requestStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch (error) {
    throw new MicrophoneNotGiven(error);
  }
}

/**
 * Checks the consent record.
 *
 * @throws Error when it does not say yes to the microphone.
 */
function requireYes(): void {
  if (!readConsent().microphone) {
    throw new Error('The microphone waits for a yes on the consent screen.');
  }
}
