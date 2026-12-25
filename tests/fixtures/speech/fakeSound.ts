import { vi } from 'vitest';

/** A stand-in for the browser's `Audio`. A test says what becomes of each file. */
export class FakeAudio {
  static made: FakeAudio[] = [];
  /** What `play` does. */
  static begin: () => Promise<void> = async () => {};

  currentTime = 0;
  isPlaying = false;
  onplaying: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;

  readonly url: string;

  /** @param url - Where the file is. */
  constructor(url: string) {
    this.url = url;
    FakeAudio.made.push(this);
  }

  /** Asks for the sound, which begins when the test calls `sound`. */
  async play(): Promise<void> {
    await FakeAudio.begin();
  }

  /** Stops the sound. */
  pause(): void {
    this.isPlaying = false;
  }

  /** Lets the sound be heard. */
  sound(): void {
    this.isPlaying = true;
    this.currentTime = 0.1;
    this.onplaying?.();
  }

  /** Lets the sound come to its end. */
  finish(): void {
    this.isPlaying = false;
    this.onended?.();
  }
}

/** A stand-in for something the browser says. */
export class FakeUtterance {
  voice: { readonly name: string } | null = null;
  lang = '';
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { readonly error: string }) => void) | null = null;

  readonly text: string;

  /** @param text - What to say. */
  constructor(text: string) {
    this.text = text;
  }
}

/** A stand-in for `speechSynthesis`, which says nothing until a test lets it. */
export class FakeSpeaker extends EventTarget {
  /** Everything it was ever given. */
  readonly given: FakeUtterance[] = [];
  /** What it is saying, or is about to say. */
  now: FakeUtterance | null = null;
  voices: object[] = [voice('a voice', 'en-GB')];

  /** Lists the voices. */
  getVoices(): object[] {
    return this.voices;
  }

  /** @param utterance - What to say. */
  speak(utterance: FakeUtterance): void {
    this.given.push(utterance);
    this.now = utterance;
  }

  /** Stops, and says so to whoever still listens. */
  cancel(): void {
    const stopped = this.now;
    this.now = null;
    stopped?.onerror?.({ error: 'interrupted' });
  }

  /** Lets the words be heard. */
  sound(): void {
    this.now?.onstart?.();
  }

  /** Lets the words come to their end. */
  finish(): void {
    const finished = this.now;
    this.now = null;
    finished?.onend?.();
  }
}

/**
 * Makes a voice of the browser.
 *
 * @param name - Its name.
 * @param lang - Its language.
 * @param more - Whether it is on this device, and whether it is the first choice.
 */
export function voice(
  name: string,
  lang: string,
  more: { readonly localService?: boolean; readonly default?: boolean } = {},
): object {
  return { name, lang, localService: true, default: false, ...more };
}

/**
 * Puts the stand-ins in place of what the browser has.
 *
 * @returns The speaker.
 */
export function plugInSound(): FakeSpeaker {
  const speaker = new FakeSpeaker();
  FakeAudio.made = [];
  FakeAudio.begin = async () => {};
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('speechSynthesis', speaker);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return speaker;
}
