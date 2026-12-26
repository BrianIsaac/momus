import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';
import { MicrophoneNotGiven, openMicrophone } from '../../../src/transcription/microphone';
import type { SoundFrame } from '../../../src/transcription/pcmWorklet';
import {
  FakeContext,
  FakeNode,
  type FakeTrack,
  getUserMedia,
  plugIn,
} from '../../fixtures/transcripts/fakeMicrophone';

const FRAME: SoundFrame = { pcm: new ArrayBuffer(1600), level: 0.1 };
const onSound = vi.fn<(frame: SoundFrame) => void>();
const onLost = vi.fn<() => void>();
let track: FakeTrack;

beforeEach(() => {
  track = plugIn();
  onSound.mockReset();
  onLost.mockReset();
});

afterEach(() => {
  withdrawConsent();
  vi.unstubAllGlobals();
});

describe('the microphone', () => {
  it('is not opened before the person has said yes to it', async () => {
    await expect(openMicrophone({ onSound, onLost })).rejects.toThrow('consent');
    agreeTo({ microphone: false, camera: true });
    await expect(openMicrophone({ onSound, onLost })).rejects.toThrow('consent');

    expect(getUserMedia).not.toHaveBeenCalled();
    expect(FakeContext.made).toEqual([]);
  });

  it('is asked for alone, without the camera', async () => {
    agreeTo({ microphone: true, camera: true });

    await openMicrophone({ onSound, onLost });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia.mock.calls[0]?.[0]).toMatchObject({
      audio: { channelCount: 1 },
      video: false,
    });
  });

  it('goes through the worklet alone, which has no way out to a loudspeaker', async () => {
    agreeTo({ microphone: true, camera: false });

    await openMicrophone({ onSound, onLost });

    const [context] = FakeContext.made;
    const [node] = FakeNode.made;
    expect(context?.audioWorklet.addModule.mock.calls[0]?.[0]).toContain('pcmWorklet');
    expect(node?.given).toMatchObject([context, 'momus-pcm', { numberOfOutputs: 0 }]);
    expect(context?.source.connect.mock.calls).toEqual([[node]]);

    node?.port.onmessage?.({ data: FRAME });
    expect(onSound.mock.calls).toEqual([[FRAME]]);
  });

  it('hands on the levels of 10 ms with the sound', async () => {
    agreeTo({ microphone: true, camera: false });
    await openMicrophone({ onSound, onLost });
    const frame = { ...FRAME, fineLevels: [0, 0, 0.1, 0.2, 0.1] };

    FakeNode.made[0]?.port.onmessage?.({ data: frame });

    expect(onSound.mock.calls).toEqual([[frame]]);
  });

  it('is let go when it is stopped, and says nothing more', async () => {
    agreeTo({ microphone: true, camera: false });
    const microphone = await openMicrophone({ onSound, onLost });
    const hear = FakeNode.made[0]?.port.onmessage;

    microphone.stop();
    microphone.stop();
    hear?.({ data: FRAME });
    track.dispatchEvent(new Event('ended'));

    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.made[0]?.close).toHaveBeenCalledTimes(1);
    expect(onSound).not.toHaveBeenCalled();
    expect(onLost).not.toHaveBeenCalled();
  });

  it.each([
    ['is unplugged', () => track.dispatchEvent(new Event('ended'))],
    ['cannot be read', () => FakeNode.made[0]?.dispatchEvent(new Event('processorerror'))],
  ])('says once that it is lost when it %s, and is let go', async (_, lose) => {
    agreeTo({ microphone: true, camera: false });
    await openMicrophone({ onSound, onLost });

    lose();
    lose();

    expect(onLost).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.made[0]?.close).toHaveBeenCalledTimes(1);
  });

  it('is let go when the yes was taken back while the browser was asking', async () => {
    agreeTo({ microphone: true, camera: false });
    getUserMedia.mockImplementation(async () => {
      withdrawConsent();
      return { getTracks: () => [track] };
    });

    await expect(openMicrophone({ onSound, onLost })).rejects.toThrow('consent');

    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.made).toEqual([]);
  });

  it('says why the browser gave none', async () => {
    agreeTo({ microphone: true, camera: false });
    getUserMedia.mockRejectedValue(new DOMException('in use', 'NotReadableError'));

    const opening = openMicrophone({ onSound, onLost });

    await expect(opening).rejects.toBeInstanceOf(MicrophoneNotGiven);
    await expect(opening).rejects.toMatchObject({ problem: 'busy' });
  });

  it('is let go when the worklet cannot be loaded', async () => {
    agreeTo({ microphone: true, camera: false });
    FakeContext.loads = async () => {
      throw new Error('stopped by the policy');
    };

    const opening = openMicrophone({ onSound, onLost });

    await expect(opening).rejects.toThrow('stopped by the policy');
    await expect(opening).rejects.not.toBeInstanceOf(MicrophoneNotGiven);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.made[0]?.close).toHaveBeenCalledTimes(1);
  });
});
