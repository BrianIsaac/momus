import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** How long a file may take to be heard before the browser's speech takes over. */
export const FILE_MS = 1500;
/** How long the browser's speech may take to begin before it is given up. */
export const SPEECH_MS = 3000;

/** A question that is being asked. */
export interface AskedQuestion {
  /** The place of the question in the interview. With the text, it tells two questions apart. */
  readonly order: number;
  readonly text: string;
  /** Where the voice made for it is, or null for as long as there is none. */
  readonly voiceUrl: string | null;
}

/** What can be heard: the voice that was made for the question, or the browser's own speech. */
export type VoiceSource = 'file' | 'browser';

/** What the voice is doing. */
export type VoiceState =
  | { readonly name: 'silent' }
  | { readonly name: 'beginning' }
  | { readonly name: 'speaking'; readonly source: VoiceSource }
  /** The browser plays no sound before the person has pressed something on the page. */
  | { readonly name: 'blocked' }
  /** Neither a file nor the browser can say it. */
  | { readonly name: 'unable' };

/** The voice of the question that is being asked, and what can be done with it. */
export interface QuestionVoice {
  readonly state: VoiceState;
  /** Says the question from its start, with the file if it is there by now. Only while it is asked. */
  play(): void;
  /** Stops at once. */
  stop(): void;
}

const SILENT: VoiceState = { name: 'silent' };

/**
 * Says a question aloud as soon as it is asked, once, and falls silent when it is not asked any more.
 *
 * What says it is settled when the question is shown: the file if it is there, and otherwise the
 * browser's speech at once. A file that arrives later is used when `play` is called, or by itself
 * when the browser could not say the question, so that nothing has been heard. It stops
 * before the browser draws the change, and so before anything a screen does in `useEffect`.
 *
 * It calls no backend.
 *
 * @param question - The question on the screen, or null when there is none.
 * @param isAsking - True while the question is being asked, and false once the person answers.
 */
export function useQuestionVoice(question: AskedQuestion | null, isAsking: boolean): QuestionVoice {
  const [state, setState] = useState<VoiceState>(SILENT);
  const asked = useRef<AskedQuestion | null>(null);
  const release = useRef<(() => void) | null>(null);
  /** The file that was there when the question was last begun. */
  const tried = useRef<string | null>(null);

  const stop = useCallback((): void => {
    release.current?.();
    release.current = null;
    setState(SILENT);
  }, []);

  const play = useCallback((): void => {
    release.current?.();
    tried.current = asked.current?.voiceUrl ?? null;
    release.current = asked.current && sayQuestion(asked.current, setState);
  }, []);

  useLayoutEffect(() => {
    asked.current = isAsking ? question : null;
  }, [question, isAsking]);

  const order = question?.order;
  const text = question?.text;
  useLayoutEffect(() => {
    if (!isAsking || order === undefined || text === undefined) {
      return;
    }
    play();
    // Some browsers go on speaking after the page is left.
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [isAsking, order, text, play, stop]);

  const voiceUrl = question?.voiceUrl ?? null;
  useLayoutEffect(() => {
    if (state.name === 'unable' && voiceUrl !== null && voiceUrl !== tried.current) {
      play();
    }
  }, [state, voiceUrl, play]);

  return { state, play, stop };
}

/**
 * Says one question, with one voice at a time.
 *
 * @param question - The question.
 * @param tell - Told what the voice is doing.
 * @returns A function that stops it, after which nothing more is told.
 */
function sayQuestion(
  { text, voiceUrl }: AskedQuestion,
  tell: (state: VoiceState) => void,
): () => void {
  let stop = (): void => {};
  const speak = (): void => {
    stop = playSpeech(text, tell);
  };
  tell({ name: 'beginning' });
  if (voiceUrl === null) {
    speak();
  } else {
    stop = playFile(voiceUrl, tell, speak);
  }
  return () => stop();
}

/**
 * Plays the file of a question.
 *
 * @param url - Where it is.
 * @param tell - Told what the voice is doing.
 * @param fallBack - Called when nothing of the file was heard and nothing will be.
 * @returns A function that stops it, after which nothing more is told or called.
 */
function playFile(
  url: string,
  tell: (state: VoiceState) => void,
  fallBack: () => void,
): () => void {
  const sound = new Audio(url);
  let isOver = false;
  const stop = (): void => {
    isOver = true;
    clearTimeout(timer);
    sound.onplaying = sound.onended = sound.onerror = null;
    sound.pause();
  };
  const end = (next: () => void): void => {
    if (!isOver) {
      stop();
      next();
    }
  };
  const wasHeard = (): boolean => sound.currentTime > 0;
  const fail = (): void => end(wasHeard() ? () => tell(SILENT) : fallBack);

  const timer = setTimeout(() => {
    if (!wasHeard()) {
      fail();
    }
  }, FILE_MS);
  sound.onplaying = () => {
    clearTimeout(timer);
    tell({ name: 'speaking', source: 'file' });
  };
  sound.onended = () => end(() => tell(SILENT));
  sound.onerror = fail;
  sound.play().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      end(() => tell({ name: 'blocked' }));
    } else {
      fail();
    }
  });
  return stop;
}

/**
 * Has the browser say a question, with a voice that is on this device.
 *
 * @param text - The question.
 * @param tell - Told what the voice is doing.
 * @returns A function that stops it, after which nothing more is told.
 */
function playSpeech(text: string, tell: (state: VoiceState) => void): () => void {
  const speech: SpeechSynthesis | undefined = window.speechSynthesis;
  if (!speech) {
    tell({ name: 'unable' });
    return () => {};
  }
  let utterance: SpeechSynthesisUtterance | null = null;
  const stop = (): void => {
    clearTimeout(timer);
    speech.removeEventListener('voiceschanged', begin);
    if (utterance) {
      utterance.onstart = utterance.onend = utterance.onerror = null;
      utterance = null;
      speech.cancel();
    }
  };
  const end = (state: VoiceState): void => {
    stop();
    tell(state);
  };
  const begin = (): void => {
    const voice = chooseVoice(speech.getVoices());
    if (utterance || !voice) {
      return;
    }
    let wasHeard = false;
    utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onstart = () => {
      wasHeard = true;
      clearTimeout(timer);
      tell({ name: 'speaking', source: 'browser' });
    };
    utterance.onend = () => end(SILENT);
    utterance.onerror = ({ error }) =>
      end(error === 'not-allowed' ? { name: 'blocked' } : wasHeard ? SILENT : { name: 'unable' });
    speech.speak(utterance);
  };
  const timer = setTimeout(() => end({ name: 'unable' }), SPEECH_MS);
  // Some browsers list their voices only a moment after they are first asked for.
  speech.addEventListener('voiceschanged', begin);
  begin();
  return stop;
}

/**
 * Chooses a voice for a question, which is always in English.
 *
 * Only a voice on this device will do. Some browsers list others too, and those send the text to
 * whoever makes the browser, which nobody has agreed to.
 *
 * @param voices - The voices of the browser.
 * @returns The voice, or null when there is none on this device.
 */
function chooseVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const here = voices.filter(({ localService }) => localService);
  const speaks = (start: string) =>
    here.find(({ lang }) => lang.replace('_', '-').toLowerCase().startsWith(start));
  return speaks('en-gb') ?? speaks('en') ?? here.find((voice) => voice.default) ?? here[0] ?? null;
}
