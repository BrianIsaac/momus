import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import { convexTest, type TestConvex } from 'convex-test';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import schema from '../../../convex/schema';
import { App } from '../../../src/App';
import { NO_CONNECTION, PATIENCE_MS } from '../../../src/session/ConnectionLine';
import { modules } from '../../convex/modules';

const FAILED = 'Something went wrong. Try again.';

/** Where the connection goes: before a request reaches the backend, or before its reply is back. */
type Drop = 'before the request arrives' | 'before the reply is back';

/** What the client of Convex sends, as far as it is read here. */
interface ClientMessage {
  readonly type: string;
  readonly requestId: number;
  readonly udfPath: string;
  readonly args: readonly [Record<string, unknown>];
  readonly baseVersion: number;
  readonly newVersion: number;
  readonly modifications: readonly {
    readonly type: string;
    readonly queryId: number;
    readonly udfPath: string;
    readonly args: readonly [Record<string, unknown>];
  }[];
}

/** The network between the page and a backend in memory that runs the real functions of `convex/`. */
const network = {
  isUp: true,
  /** What becomes of the next actions, in turn. With none left, they are answered. */
  drops: [] as Drop[],
  /** The actions the client has sent into an open socket. */
  sent: [] as string[],
  sockets: new Set<StandInSocket>(),
};
let backend: TestConvex<typeof schema>;
let client: ConvexReactClient;

/** Stands in for `WebSocket`, and speaks the part of Convex's protocol that this page needs. */
class StandInSocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  private isOpen = false;

  constructor() {
    network.sockets.add(this);
    queueMicrotask(() => {
      if (network.isUp) {
        this.isOpen = true;
        this.onopen?.();
      } else {
        this.close();
      }
    });
  }

  /** Ends the connection, as the page is told of it. */
  close(): void {
    if (network.sockets.delete(this)) {
      this.isOpen = false;
      this.onclose?.({ code: 1006, reason: '' });
    }
  }

  /**
   * Takes a message of the client.
   *
   * @param data - The message, as JSON.
   */
  send(data: string): void {
    const message = JSON.parse(data) as ClientMessage;
    if (message.type === 'Action') {
      network.sent.push(message.udfPath);
      void this.runAction(message);
    } else if (message.type === 'ModifyQuerySet') {
      void this.runQueries(message);
    }
  }

  /**
   * Runs an action and replies, unless the connection is to go first.
   *
   * @param message - What asks for it.
   */
  private async runAction({ requestId, udfPath, args }: ClientMessage): Promise<void> {
    const drop = network.drops.shift();
    // A connection never goes while the client is still handing over its message.
    await Promise.resolve();
    if (drop === 'before the request arrives') {
      goDown();
      return;
    }
    const reply = await backend.action(makeFunctionReference<'action'>(udfPath), args[0]).then(
      (result: unknown) => ({ success: true, result }),
      (error: unknown) => ({
        success: false,
        result: String(error),
        ...(error instanceof ConvexError && { errorData: error.data }),
      }),
    );
    if (drop === 'before the reply is back') {
      goDown();
      return;
    }
    this.tell({ type: 'ActionResponse', requestId, logLines: [], ...reply });
  }

  /**
   * Answers the queries that the page has begun to follow. They are not followed any further.
   *
   * @param message - What names them.
   */
  private async runQueries(message: ClientMessage): Promise<void> {
    const modifications = await Promise.all(
      message.modifications
        .filter(({ type }) => type === 'Add')
        .map(async ({ queryId, udfPath, args }) => ({
          type: 'QueryUpdated',
          queryId,
          value: await backend.query(makeFunctionReference<'query'>(udfPath), args[0]),
          logLines: [],
          journal: null,
        })),
    );
    const version = { identity: 0, ts: 'AAAAAAAAAAA=' };
    this.tell({
      type: 'Transition',
      startVersion: { ...version, querySet: message.baseVersion },
      endVersion: { ...version, querySet: message.newVersion },
      modifications,
    });
  }

  /**
   * Sends a message to the page, unless the connection has gone meanwhile.
   *
   * @param message - The message.
   */
  private tell(message: unknown): void {
    if (this.isOpen) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }
}

/** Takes the network away, with every connection on it. */
function goDown(): void {
  network.isUp = false;
  for (const socket of [...network.sockets]) {
    socket.close();
  }
}

/** Brings the network back, which the browser tells the page of. */
function comeBack(): void {
  network.isUp = true;
  window.dispatchEvent(new Event('online'));
}

/**
 * Presses a button.
 *
 * @param name - The words on it.
 */
function press(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Opens the page and agrees on the consent screen, with the microphone allowed. */
function agree(): void {
  render(
    <StrictMode>
      <ConvexProvider client={client}>
        <App problem={null} />
      </ConvexProvider>
    </StrictMode>,
  );
  press('Start with my job post');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Microphone' }));
  press('Agree and continue');
}

/** Waits until the network has gone, and then until the page says that there is no connection. */
async function expectNoConnection(): Promise<void> {
  await vi.waitFor(() => expect(network.isUp).toBe(false));
  await vi.advanceTimersByTimeAsync(PATIENCE_MS);
  await vi.waitFor(() => expect(document.body.textContent).toContain(NO_CONNECTION));
  expect(document.body.textContent).not.toContain(FAILED);
  expect(screen.getByRole('button', { name: 'Agree and continue' })).toHaveProperty(
    'disabled',
    true,
  );
}

/** Waits for the set-up, and holds that nothing is said to have failed on the way there. */
async function expectSetUp(): Promise<void> {
  await vi.waitFor(() => {
    expect(document.body.textContent).not.toContain(FAILED);
    screen.getByRole('heading', { level: 1, name: 'Set-up' });
  });
  expect(document.body.textContent).toContain('Step 1 of 2');
  expect(document.body.textContent).not.toContain(NO_CONNECTION);
}

/** Counts the interviews the backend holds, and the starts it has counted. */
async function count(): Promise<{ interviews: number; starts: number }> {
  return await backend.run(async (ctx) => ({
    interviews: (await ctx.db.query('sessions').collect()).length,
    starts: (await ctx.db.query('spendDays').collect()).flatMap((day) => day.recentStarts).length,
  }));
}

beforeEach(() => {
  // The page is told things by the network here, at moments that no `act` of a test surrounds.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  sessionStorage.clear();
  network.isUp = true;
  network.drops = [];
  network.sent = [];
  network.sockets.clear();
  backend = convexTest(schema, modules);
  client = new ConvexReactClient('https://example.convex.cloud', {
    webSocketConstructor: StandInSocket as never,
    logger: false,
  });
});

afterEach(async () => {
  cleanup();
  await client.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('an interview whose start lost its connection', () => {
  it('starts by itself when the request had left and never arrived', async () => {
    network.drops = ['before the request arrives'];
    agree();
    await expectNoConnection();
    expect(network.sent).toEqual(['sessions:start']);
    expect(await count()).toEqual({ interviews: 0, starts: 0 });

    comeBack();

    await expectSetUp();
    expect(await count()).toEqual({ interviews: 1, starts: 1 });
  });

  it('starts by itself when the request had never left', async () => {
    goDown();
    agree();
    await expectNoConnection();
    expect(network.sent).toEqual([]);

    comeBack();

    await expectSetUp();
    expect(network.sent).toEqual(['sessions:start']);
    expect(await count()).toEqual({ interviews: 1, starts: 1 });
  });

  it('is the one that the backend had made already, when only the reply was lost', async () => {
    network.drops = ['before the reply is back'];
    agree();
    await expectNoConnection();
    expect(await count()).toEqual({ interviews: 1, starts: 1 });

    comeBack();

    await expectSetUp();
    expect(await count()).toEqual({ interviews: 1, starts: 1 });
  });

  it.each<[Drop, Drop]>([
    ['before the request arrives', 'before the request arrives'],
    ['before the request arrives', 'before the reply is back'],
    ['before the reply is back', 'before the request arrives'],
    ['before the reply is back', 'before the reply is back'],
  ])('is one when the connection goes twice, %s and %s', async (first, second) => {
    network.drops = [first, second];
    agree();
    await expectNoConnection();
    comeBack();
    await expectNoConnection();
    expect(network.sent).toHaveLength(2);

    comeBack();

    await expectSetUp();
    expect(await count()).toEqual({ interviews: 1, starts: 1 });
  });

  it('is not asked for again once the person has left', async () => {
    network.drops = ['before the request arrives'];
    agree();
    await expectNoConnection();
    press('See the sample instead');

    comeBack();
    await vi.waitFor(() => expect(client.connectionState().isWebSocketConnected).toBe(true));
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);

    expect(network.sent).toEqual(['sessions:start']);
    expect(await count()).toEqual({ interviews: 0, starts: 0 });
    expect(sessionStorage).toHaveLength(0);
  });

  it('is refused in the words of the backend when it has no room for another', async () => {
    await backend.run((ctx) =>
      ctx.db.insert('spendDays', {
        day: new Date().toISOString().slice(0, 10),
        committedMicros: 0,
        recentStarts: Array.from({ length: 20 }, () => Date.now()),
      }),
    );
    network.drops = ['before the request arrives'];
    agree();
    await expectNoConnection();

    comeBack();

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        'Many interviews have been started in the last hour. Try again a little later.',
      ),
    );
    expect(network.sent).toHaveLength(2);
    expect(await count()).toEqual({ interviews: 0, starts: 20 });
  });
});
