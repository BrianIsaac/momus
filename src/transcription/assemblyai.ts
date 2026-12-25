import { ConvexError } from 'convex/values';
import type { Word } from '../../shared/nudge/types';
import { TRANSCRIPTION } from '../../shared/policy/contentPolicy';
import { reportFailure } from '../errors/sentry';
import { readConsent } from '../session/consent';
import type { SoundFrame } from './pcmWorklet';
import { readMessage, type Turn, TurnLog } from './turns';

/** How the transcriber is asked to listen. It ends a connection that sends nothing for 10 seconds. */
const LISTENING = {
  speech_model: 'assemblyai-stt-3-7-realtime-agent',
  mode: 'balanced',
  encoding: 'pcm_s16le',
  sample_rate: '16000',
  inactivity_timeout: '10',
} as const;

/** The longest an answer may last. */
export const LONGEST_ANSWER_MS = 180_000;
/** From this level on, a sound is taken for a voice. See `SoundFrame.level`. */
export const VOICE_LEVEL = 0.01;

/** The first connection, and one more when it drops. The backend gives no third token either. */
const MOST_CONNECTIONS = 2;
const TOKEN_MS = 15_000;
const CONNECT_MS = 10_000;
/** How long the last words are waited for. */
const ENDING_MS = 10_000;
/** 16,000 samples a second, of two bytes each. */
const BYTES_PER_MS = 32;
/** How many sounds from before a voice go with it, so that the start of a word is not cut. */
const LEAD_SOUNDS = 4;
/** Fewer sounds as loud as a voice than this are a click or a breath, not speech. */
const FEWEST_SPEECH_SOUNDS = 5;
/** Sounds as loud as a voice that lie further apart than this are not of one stretch of speech. */
const LONGEST_DIP_MS = 200;
/** How far the end of a known word may move when its turn comes again, without new speech in it. */
const MOST_SHIFT_MS = 200;

/** The codes with which the transcriber says that the token is no good, or that its time is up. */
const REFUSED = 1008;
const EXPIRED = 3008;

const TYPE_THE_REST = 'Your words so far are kept, and you can type the rest.';
const TYPE_IT_ALL = 'You can type your answer.';
const LOST = 'momus lost the connection to the transcriber.';
const NOT_TAKEN = 'The transcriber refused the connection.';
const NOT_MADE = 'momus could not connect to the transcriber.';
const NO_YES = 'momus stopped listening, because the microphone is no longer agreed to.';
const MISSING = 'The last words may be missing. You can type them.';

/** Where the listening has got to. `over` is the end, whether all went well or not. */
export type Phase = 'starting' | 'listening' | 'reconnecting' | 'ending' | 'over';

/** What is known about an answer that is being heard. */
export interface StreamState {
  readonly phase: Phase;
  /** Every word so far, as it was said: nothing is taken out. Times are on the clock of the answer. */
  readonly words: readonly Word[];
  /** Why words may be missing, in sentences for the person. They can type them then. */
  readonly problem: string | null;
}

/** How the voice and the words stand to each other. Times are on the clock of the answer. */
export interface Timing {
  /** The time now. The clock starts with the first sound, and it never runs back. */
  readonly now: number;
  /** The level of the last 50 ms of sound. */
  readonly level: number;
  /** When there was last a sound as loud as a voice, or null when there was none. */
  readonly lastVoiceAt: number | null;
  /**
   * How long after its end the newest word came, or null before the first. It is measured again when a
   * message brings a newest word that ends more than 200 ms after where the words ended just before
   * that message, or that lies more than half past that point. A short word that is moved a little, or
   * a word that is dropped and written again, can do that too, and the figure can then read longer than
   * the word was late. A last word that comes back up to 200 ms longer, mostly over the old one, does
   * not do it, and the figure stays as it was.
   */
  readonly delayMs: number | null;
  /**
   * How far speech has gone on past the end of the last word. Speech is at least five sounds of 50 ms
   * as loud as a voice, with no more than 200 ms between two of them, whatever makes them. A click by
   * itself is none. One within 200 ms of speech is part of it, and five that close together are speech.
   */
  readonly unheardMs: number;
}

/** What an answer needs from outside. */
export interface StreamOptions {
  /** Asks the backend for a token. It is a paid call. */
  readonly requestToken: () => Promise<string>;
  readonly onChange: (state: StreamState) => void;
}

/** Fifty milliseconds of sound, and where it lies on the clock of the answer. */
interface Sound {
  readonly from: number;
  readonly to: number;
  readonly pcm: ArrayBuffer;
  readonly isVoice: boolean;
}

/** How a connection came to its end. */
type Ending = 'ended' | 'dropped' | 'refused' | 'expired';

/** What a connection tells. After `onClose` it says nothing more. */
interface ConnectionEvents {
  readonly onReady: () => void;
  readonly onTurn: (turn: Turn) => void;
  readonly onClose: (ending: Ending) => void;
}

/**
 * One socket to the transcriber. It costs money for as long as it is open, so whatever happens to it,
 * it is closed, and before that it is told to end if it can still be told.
 */
class Connection {
  readonly #socket: WebSocket;
  readonly #patience: ReturnType<typeof setTimeout>;
  readonly #events: ConnectionEvents;
  #isFinishing = false;
  #isClosed = false;

  /**
   * @param token - What opens it.
   * @param events - Whom to tell.
   */
  constructor(token: string, events: ConnectionEvents) {
    this.#events = events;
    const asked = new URLSearchParams({ ...LISTENING, token });
    this.#socket = new WebSocket(`${TRANSCRIPTION.stream}/v3/ws?${asked}`);
    this.#patience = setTimeout(() => this.#close('dropped'), CONNECT_MS);
    this.#socket.addEventListener('open', () => {
      if (!this.#isClosed) {
        clearTimeout(this.#patience);
        events.onReady();
      }
    });
    this.#socket.addEventListener('message', ({ data }) => this.#read(data));
    this.#socket.addEventListener('close', ({ code }) => this.#close(readCode(code)));
  }

  /**
   * Sends sound.
   *
   * @param pcm - The sound.
   */
  send(pcm: ArrayBuffer): void {
    if (this.#socket.readyState === WebSocket.OPEN) {
      this.#socket.send(pcm);
    }
  }

  /** Asks for the last words. The connection closes when they have come. */
  finish(): void {
    if (!this.#isFinishing && this.#socket.readyState === WebSocket.OPEN) {
      this.#isFinishing = true;
      this.#socket.send('{"type":"Terminate"}');
    }
  }

  /** Ends the connection at once, without waiting for the last words or telling anybody. */
  abandon(): void {
    this.#close(null);
  }

  /**
   * Acts on a message.
   *
   * @param data - What arrived.
   */
  #read(data: unknown): void {
    const message = this.#isClosed ? null : readMessage(data);
    if (message?.kind === 'turn') {
      this.#events.onTurn(message.turn);
    } else if (message?.kind === 'ended') {
      this.#close(this.#isFinishing ? 'ended' : 'dropped');
    } else if (message?.kind === 'error') {
      this.#close(readCode(message.code));
    }
  }

  /**
   * Closes the socket, whatever state it is in. Only the first time counts.
   *
   * @param ending - How it came to its end, or null when nobody is to be told.
   */
  #close(ending: Ending | null): void {
    if (this.#isClosed) {
      return;
    }
    if (ending !== 'ended') {
      this.finish();
    }
    this.#isClosed = true;
    clearTimeout(this.#patience);
    this.#socket.close();
    if (ending) {
      this.#events.onClose(ending);
    }
  }
}

/**
 * Hears one answer: it asks for a token, opens a socket, sends it the sound and keeps the words. When
 * the socket drops it opens one more, and sends it the sound since the last word it knows, from the
 * first that is as loud as a voice.
 *
 * However an answer ends, `phase` comes to `over`, and no socket and no timer is left then.
 */
export class AnswerStream {
  /** Settled when the answer is over. It never fails. */
  readonly #over: Promise<void>;
  #settle: () => void = () => {};
  readonly #options: StreamOptions;
  readonly #log = new TurnLog();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  #phase: Phase = 'starting';
  #problem: string | null = null;
  /** What to say at the end, when the end was asked for because of a problem. */
  #reason: string | null = null;
  #connections = 0;
  /** The socket that takes sound now, if any. */
  #ready: Connection | null = null;
  /** The socket there is, which may still be connecting. */
  #connection: Connection | null = null;
  /** The sounds that no known word covers yet. */
  #sounds: readonly Sound[] = [];
  #heardMs = 0;
  #heardAt = 0;
  #now = 0;
  #level = 0;
  #lastVoiceAt: number | null = null;
  /** How many sounds as loud as a voice the latest stretch of them has. */
  #voicesInRow = 0;
  #lastSpeechAt = 0;
  #delayMs: number | null = null;

  /**
   * @param options - Where the token comes from, and whom to tell what is heard.
   */
  constructor(options: StreamOptions) {
    this.#options = options;
    this.#over = new Promise((resolve) => {
      this.#settle = resolve;
    });
  }

  /** What is known about the answer now. */
  get state(): StreamState {
    return { phase: this.#phase, words: this.#log.words, problem: this.#problem };
  }

  /** The words as one text, for redaction. See `TurnLog.text`. */
  get text(): string {
    return this.#log.text;
  }

  /** Starts to connect. The answer ends by itself three minutes later. */
  connect(): void {
    if (this.#phase === 'starting' && this.#connections === 0) {
      this.#wait(LONGEST_ANSWER_MS, () => void this.finish());
      void this.#open();
    }
  }

  /**
   * Takes the next sound of the microphone. It is sent on, and kept until its words have come.
   *
   * @param frame - The sound and its level.
   */
  hear({ pcm, level }: SoundFrame): void {
    if (this.#phase === 'ending' || this.#phase === 'over') {
      return;
    }
    if (!readConsent().microphone) {
      this.#closeWith(NO_YES);
      return;
    }
    const from = this.#heardMs;
    const to = from + pcm.byteLength / BYTES_PER_MS;
    const isVoice = level >= VOICE_LEVEL;
    this.#heardMs = to;
    this.#heardAt = performance.now();
    this.#level = level;
    if (isVoice) {
      this.#noteVoice(from, to);
    }
    this.#sounds = [...this.#sounds, { from, to, pcm, isVoice }];
    this.#ready?.send(pcm);
  }

  /**
   * Ends the answer: asks for the last words, waits for them, but not for long, and closes the socket.
   * Asking twice does nothing more.
   *
   * @param why - Why it ends, in a sentence, when that is not what the person asked for.
   * @returns A promise that is settled when the answer is over.
   */
  finish(why: string | null = null): Promise<void> {
    if (this.#phase !== 'ending' && this.#phase !== 'over') {
      this.#reason = why;
      if (!this.#ready && !this.#hasUnheardSpeech()) {
        this.#closeWith(why);
      } else {
        this.#wait(ENDING_MS, () => {
          // The backend reports a first token it could not get, so that alone is no lost connection.
          this.#concludeUnsure(this.#connection !== null || this.#connections === MOST_CONNECTIONS);
        });
        this.#ready?.finish();
        this.#move('ending');
      }
    }
    return this.#over;
  }

  /**
   * Ends the answer at once, for a page that is being left. Words still on their way are lost.
   *
   * @param why - Why it ends, in a sentence for a person who can still read it.
   */
  abandon(why: string | null = null): void {
    this.#closeWith(why);
  }

  /** Reads how the voice and the words stand to each other now. */
  readTiming(): Timing {
    return {
      now: this.#readClock(),
      level: this.#level,
      lastVoiceAt: this.#lastVoiceAt,
      delayMs: this.#delayMs,
      unheardMs: Math.max(0, this.#lastSpeechAt - this.#log.endsAt),
    };
  }

  /** Asks for a token and opens a socket with it. */
  async #open(): Promise<void> {
    const place = this.#connections++;
    // The backend reports a token it could not get. Here it counts once a connection has dropped.
    const giveUp = (why: string): void => (place > 0 ? this.#closeLost(why) : this.#closeWith(why));
    const patience = this.#wait(TOKEN_MS, () => giveUp(NOT_MADE));
    let token = '';
    let refusal = NOT_MADE;
    try {
      token = await this.#options.requestToken();
    } catch (error) {
      refusal = explain(error) ?? NOT_MADE;
    }
    if (this.#phase === 'over') {
      return;
    }
    this.#stopWaiting(patience);
    if (token === '') {
      giveUp(refusal);
      return;
    }
    if (!readConsent().microphone) {
      this.#closeWith(NO_YES);
      return;
    }
    let startsAt = 0;
    try {
      const connection = new Connection(token, {
        onReady: () => {
          startsAt = this.#feed(connection);
        },
        onTurn: (turn) => this.#take(place, startsAt, turn),
        onClose: (ending) => this.#replace(ending),
      });
      this.#connection = connection;
    } catch {
      this.#closeLost(NOT_MADE);
    }
  }

  /**
   * Sends a new socket what it has to hear, and from then on every sound that comes.
   *
   * @param connection - The connection that has just been made.
   * @returns Where its sound starts on the clock of the answer.
   */
  #feed(connection: Connection): number {
    const unsent = this.#listUnsent();
    for (const { pcm } of unsent) {
      connection.send(pcm);
    }
    this.#ready = connection;
    if (this.#phase === 'ending') {
      connection.finish();
    } else {
      this.#move('listening');
    }
    return unsent[0]?.from ?? this.#heardMs;
  }

  /**
   * Lists what a new socket has to hear: the sound since the last known word. What comes before the
   * first sound as loud as a voice is left out but for its last 200 ms, quiet speech included, because
   * the transcriber takes in old sound hardly faster than it was made.
   */
  #listUnsent(): readonly Sound[] {
    const voice = this.#sounds.findIndex(({ isVoice }) => isVoice);
    const from = voice === -1 ? this.#sounds.length : voice;
    return this.#sounds.slice(Math.max(0, from - LEAD_SOUNDS));
  }

  /**
   * Takes a turn, and drops the sounds it covers.
   *
   * @param place - Which connection it came on.
   * @param startsAt - Where the sound of that connection starts on the clock of the answer.
   * @param turn - The turn.
   */
  #take(place: number, startsAt: number, turn: Turn): void {
    const { endsAt: knownTo } = this.#log;
    this.#log.take(place, startsAt, turn);
    const { endsAt } = this.#log;
    this.#sounds = this.#sounds.filter(({ to }) => to > endsAt);
    if (this.#hasNewWord(knownTo)) {
      this.#delayMs = Math.max(0, this.#readClock() - endsAt);
    }
    this.#tell();
  }

  /**
   * Tells whether the newest word has speech in it that no word had before the last message. It has when
   * more than half of it lies past the words that were known, or when it goes further past them than the
   * end of a known word moves. Counting words does not tell: a number of eight digits becomes one word.
   *
   * @param knownTo - Where the words ended before the message.
   */
  #hasNewWord(knownTo: number): boolean {
    const { endsAt, words } = this.#log;
    const start = words.findLast(({ end }) => end === endsAt)?.start ?? endsAt;
    return (start + endsAt) / 2 > knownTo || endsAt - knownTo > MOST_SHIFT_MS;
  }

  /**
   * Notes a sound that is as loud as a voice, and whether it belongs to speech.
   *
   * @param from - When it starts.
   * @param to - When it ends.
   */
  #noteVoice(from: number, to: number): void {
    const isNear = this.#lastVoiceAt !== null && from - this.#lastVoiceAt <= LONGEST_DIP_MS;
    this.#voicesInRow = isNear ? this.#voicesInRow + 1 : 1;
    this.#lastVoiceAt = to;
    if (this.#voicesInRow >= FEWEST_SPEECH_SOUNDS) {
      this.#lastSpeechAt = to;
    }
  }

  /**
   * Goes on after a socket has closed: with another one, or to the end.
   *
   * @param ending - How it came to its end.
   */
  #replace(ending: Ending): void {
    const wasReady = this.#ready !== null;
    this.#ready = null;
    this.#connection = null;
    if (ending === 'ended') {
      this.#closeWith(this.#reason);
    } else if (ending === 'expired') {
      this.#concludeUnsure(false);
    } else if (this.#phase === 'ending' && wasReady) {
      this.#concludeUnsure(true);
    } else if (ending === 'refused') {
      this.#closeLost(NOT_TAKEN);
    } else if (this.#connections < MOST_CONNECTIONS) {
      this.#move(this.#phase === 'ending' ? 'ending' : 'reconnecting');
      void this.#open();
    } else {
      this.#closeLost(LOST);
    }
  }

  /**
   * Ends the answer when nobody has said that every word has come.
   *
   * @param isLost - Whether the connection has failed for good, which is then reported.
   */
  #concludeUnsure(isLost: boolean): void {
    if (isLost) {
      reportFailure('transcription_lost');
    }
    if (this.#reason === null && this.#hasUnheardSpeech()) {
      this.#conclude(MISSING);
    } else {
      this.#closeWith(this.#reason);
    }
  }

  /**
   * Ends the answer, and tells the person what they can do about the reason, if there is one.
   *
   * @param why - Why it ends, in a sentence, or null when all went well.
   */
  #closeWith(why: string | null): void {
    const rest = this.#log.words.length > 0 ? TYPE_THE_REST : TYPE_IT_ALL;
    this.#conclude(why === null ? null : `${why} ${rest}`);
  }

  /**
   * Ends the answer because there is no connection and there will be none, and has that reported.
   *
   * @param why - Why it ends, in a sentence.
   */
  #closeLost(why: string): void {
    reportFailure('transcription_lost');
    this.#closeWith(why);
  }

  /**
   * Ends the answer, closes the socket and stops every timer. Only the first time counts.
   *
   * @param problem - What to say to the person.
   */
  #conclude(problem: string | null): void {
    if (this.#phase === 'over') {
      return;
    }
    for (const timer of this.#timers) {
      clearTimeout(timer);
    }
    this.#timers.clear();
    this.#connection?.abandon();
    this.#connection = null;
    this.#ready = null;
    this.#sounds = [];
    this.#problem = problem;
    this.#move('over');
    this.#settle();
  }

  /** Tells whether something was said after the last known word. */
  #hasUnheardSpeech(): boolean {
    const { endsAt } = this.#log;
    const voices = this.#sounds.filter(({ isVoice, from }) => isVoice && from >= endsAt);
    return voices.length >= FEWEST_SPEECH_SOUNDS;
  }

  /** Reads the clock of the answer. It follows the sound, and time itself between two sounds. */
  #readClock(): number {
    if (this.#heardMs > 0 && this.#phase !== 'over') {
      this.#now = Math.max(this.#now, this.#heardMs + performance.now() - this.#heardAt);
    }
    return this.#now;
  }

  /**
   * Goes to a phase and says so.
   *
   * @param phase - The phase.
   */
  #move(phase: Phase): void {
    this.#phase = phase;
    this.#tell();
  }

  /** Says what is known now. */
  #tell(): void {
    this.#options.onChange(this.state);
  }

  /**
   * Does something later, unless the answer is over by then.
   *
   * @param ms - How much later.
   * @param act - What to do.
   * @returns The timer.
   */
  #wait(ms: number, act: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(act, ms);
    this.#timers.add(timer);
    return timer;
  }

  /**
   * Stops a timer.
   *
   * @param timer - The timer.
   */
  #stopWaiting(timer: ReturnType<typeof setTimeout>): void {
    clearTimeout(timer);
    this.#timers.delete(timer);
  }
}

/**
 * Reads what a code of the transcriber means for the answer. All but two are worth another try.
 *
 * @param code - The code of an error or of the closing of the socket.
 */
function readCode(code: number | null): Ending {
  return code === REFUSED ? 'refused' : code === EXPIRED ? 'expired' : 'dropped';
}

/**
 * Finds the sentence the backend wrote for the person.
 *
 * @param error - What was thrown.
 * @returns The sentence, or null when it holds none. Any other error was not written for people.
 */
function explain(error: unknown): string | null {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : null;
}
