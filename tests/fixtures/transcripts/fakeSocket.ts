import type { Happening } from './read';

/** A socket to a transcriber that is not there. A test says what comes back. */
export class FakeSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  /** Every socket that was made, in order. */
  static readonly made: FakeSocket[] = [];

  readonly url: URL;
  /** The sound that was sent. */
  readonly sounds: ArrayBuffer[] = [];
  /** The kinds of the messages that were sent, and `close` when the page closed the socket. */
  readonly said: string[] = [];
  readyState = FakeSocket.CONNECTING;

  /**
   * @param address - Where the page connects to.
   */
  constructor(address: string) {
    super();
    this.url = new URL(address);
    FakeSocket.made.push(this);
  }

  /** Forgets every socket. */
  static forget(): void {
    FakeSocket.made.length = 0;
  }

  /** The sockets that could still cost something. */
  static get open(): FakeSocket[] {
    return FakeSocket.made.filter(({ readyState }) => readyState <= FakeSocket.OPEN);
  }

  /**
   * Takes what the page sends.
   *
   * @param data - Sound or a message.
   */
  send(data: ArrayBuffer | string): void {
    if (this.readyState !== FakeSocket.OPEN) {
      throw new Error('This socket is not open.');
    }
    if (typeof data === 'string') {
      this.said.push(JSON.parse(data).type);
    } else {
      this.sounds.push(data);
    }
  }

  /** Is closed by the page. The other side says nothing about it. */
  close(): void {
    if (this.readyState <= FakeSocket.OPEN) {
      this.said.push('close');
      this.readyState = FakeSocket.CLOSED;
    }
  }

  /** Lets the connection be made. */
  accept(): void {
    this.readyState = FakeSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  /**
   * Sends the page a message.
   *
   * @param message - The message, before it is written as JSON.
   */
  tell(message: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }

  /**
   * Is closed from the other side.
   *
   * @param code - The code it is closed with. 1006 stands for a lost connection.
   */
  drop(code = 1006): void {
    this.readyState = FakeSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason: '' }));
  }

  /**
   * Plays what happens on a connection, at once and in order. It stops where the page is waited for.
   *
   * @param happenings - What happens.
   */
  play(happenings: readonly Happening[]): void {
    for (const happening of happenings) {
      if ('after' in happening) {
        if (!this.said.includes(happening.after)) {
          return;
        }
      } else if ('close' in happening) {
        this.drop(happening.close.code);
      } else {
        this.tell(happening.message);
      }
    }
  }
}
