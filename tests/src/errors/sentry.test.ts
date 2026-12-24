import {
  addBreadcrumb,
  captureException,
  captureFeedback,
  captureMessage,
  captureSession,
  close,
  getClient,
  setUser,
  startSession,
} from '@sentry/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportFailure, startReporting } from '../../../src/errors/sentry';
import { agreeTo, withdrawConsent } from '../../../src/session/consent';

const DSN = 'https://abc123@o1.ingest.example.com/42';
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const WORDS =
  'Bronagh Example of 14 Acacia Avenue cut the bill, see https://jobs.example.org/?token=tok_9f31';
const OTHER_FILE = 'https://jobs.example.org/Bronagh.js';
const PRIVATE = /Bronagh|Acacia|bill|jobs\.example|tok_9f31/;

const send = vi.fn<typeof fetch>();

/** Reads the reports that left the page. */
function readSent(): string[] {
  return send.mock.calls.map(([, request]) => String(request?.body));
}

/** Waits until Sentry's code has sent all it means to. */
async function settle(): Promise<void> {
  await getClient()?.flush(500);
}

/**
 * Lets an error reach the window as the browser does with one that nobody caught.
 *
 * @param error - What was thrown.
 */
function throwInPage(error: Error): void {
  const { message } = error;
  window.dispatchEvent(new ErrorEvent('error', { error, message, filename: OTHER_FILE }));
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    send.mockReset().mockImplementation(async () => new Response('{}')),
  );
  agreeTo({ microphone: true, camera: false });
});

afterEach(async () => {
  await close(100);
  document.head.innerHTML = '';
  withdrawConsent();
  vi.unstubAllGlobals();
});

describe('startReporting', () => {
  it.each([undefined, '', '  '])('starts nothing when the address is %j', async (address) => {
    const before = getClient();
    startReporting({ VITE_SENTRY_DSN: address });

    captureException(new Error(WORDS));
    await settle();

    expect(getClient()).toBe(before);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the type, our own sentence, the place and the commit, and nothing else', async () => {
    const file = `${location.origin}/assets/index-Ab_1.js`;
    document.head.innerHTML = `<script type="text/plain" src="${file}"></script>`;
    startReporting({ VITE_SENTRY_DSN: DSN, VITE_VERCEL_GIT_COMMIT_SHA: COMMIT });
    setUser({ id: WORDS, email: 'bronagh@example.com' });
    addBreadcrumb({ message: WORDS });
    const error = new RangeError(WORDS, { cause: new Error(WORDS) });
    error.stack = `RangeError: ${WORDS}\n    at Bronagh (${file}:12:3456)\n    at x (/Bronagh.js:1:1)`;

    throwInPage(error);
    await settle();

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toBe(
      'https://o1.ingest.example.com/api/42/envelope/?sentry_version=7&sentry_key=abc123&sentry_client=sentry.javascript.react%2F11.29.0',
    );
    const lines = (readSent()[0] ?? '').split('\n').map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { event_id: lines[2].event_id, sent_at: expect.any(String) },
      { type: 'event' },
      {
        event_id: expect.stringMatching(/^[0-9a-f]{12}4[0-9a-f]{3}8[0-9a-f]{15}$/),
        timestamp: expect.any(Number),
        platform: 'javascript',
        level: 'error',
        release: COMMIT,
        tags: { code: 'page_error' },
        exception: {
          values: [
            {
              type: 'RangeError',
              value: 'Something in the page failed.',
              stacktrace: {
                frames: [
                  { filename: '/assets/index-Ab_1.js', lineno: 12, colno: 3456, in_app: true },
                ],
              },
            },
          ],
        },
        sdk: { name: 'momus', version: '1', settings: { infer_ip: 'never' } },
      },
    ]);
  });

  it.each([
    ['an object', { answer: WORDS, name: 'Bronagh' }],
    ['a text', WORDS],
    ['an error', new Error(WORDS)],
  ])('reports a promise that failed with %s, without a word of it', async (_what, reason) => {
    startReporting({ VITE_SENTRY_DSN: DSN });

    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    await settle();

    expect(readSent()).toHaveLength(1);
    expect(readSent()[0]).toContain('"code":"page_promise"');
    expect(readSent()[0]).not.toMatch(PRIVATE);
  });

  it('lets no word out by the other ways Sentry has of sending', async () => {
    startReporting({ VITE_SENTRY_DSN: DSN });

    captureMessage(WORDS);
    captureFeedback({ message: WORDS, name: 'Bronagh', email: 'bronagh@example.com' });
    captureException(new Error(WORDS), {
      attachments: [{ filename: 'Bronagh.txt', data: WORDS }],
    });
    captureException(new Error(`${WORDS} too`), { extra: { answer: WORDS } });
    // Sentry's code passes over `beforeSend` for an error it marks as its own.
    captureException(new Error(`${WORDS} again`), { data: { __sentry__: true } });
    startSession();
    captureSession();
    await settle();

    expect(readSent().filter((sent) => PRIVATE.test(sent))).toEqual([]);
    expect(readSent().filter((sent) => sent.split('\n')[1] !== '{"type":"event"}')).toEqual([]);
    expect(readSent()).toHaveLength(4);
  });

  it('has written an error again before the last door, and not only at it', async () => {
    startReporting({ VITE_SENTRY_DSN: DSN });
    const passed: unknown[] = [];
    getClient()?.on('beforeSendEvent', (event) => passed.push(structuredClone(event)));

    throwInPage(new Error(WORDS));
    await settle();

    expect(passed).toHaveLength(1);
    expect(JSON.stringify(passed)).toContain('"value":"Something in the page failed."');
    expect(JSON.stringify(passed)).not.toMatch(PRIVATE);
  });

  it('names the files this page has loaded from its own host, and no other', async () => {
    const own = [`${location.origin}/assets/one.js`, `${location.origin}/assets/two.js`];
    const other = 'https://other.example.org/assets/three.js';
    document.head.innerHTML = `
      <script type="text/plain" src="${own[0]}"></script>
      <script type="text/plain" src="${other}"></script>
      <link rel="modulepreload" href="${own[1]}">`;
    startReporting({ VITE_SENTRY_DSN: DSN });
    const error = new Error('No.');
    const files = [...own, other, `${location.origin}/assets/four.js`];
    error.stack = ['Error: No.', ...files.map((file) => `    at x (${file}:1:2)`)].join('\n');

    throwInPage(error);
    await settle();

    expect(
      readSent()[0]
        ?.match(/[a-z:/.]*\/assets\/\w+\.js/g)
        ?.sort(),
    ).toEqual(['/assets/one.js', '/assets/two.js']);
  });

  it('sends nothing before the person has agreed, and nothing of that later', async () => {
    withdrawConsent();
    startReporting({ VITE_SENTRY_DSN: DSN });

    throwInPage(new Error('Too early.'));
    await settle();
    expect(send).not.toHaveBeenCalled();

    agreeTo({ microphone: true, camera: false });
    await settle();
    expect(send).not.toHaveBeenCalled();
    throwInPage(new TypeError('In time.'));
    await settle();

    expect(readSent()).toHaveLength(1);
    expect(readSent()[0]).toContain('"type":"TypeError"');
  });

  it('sends an error that comes again and again once', async () => {
    startReporting({ VITE_SENTRY_DSN: DSN });

    for (let time = 0; time < 5; time += 1) {
      const error = new Error('The same.');
      error.stack = 'Error: The same.';
      throwInPage(error);
    }
    await settle();

    expect(send).toHaveBeenCalledOnce();
  });

  it('starts nothing that watches the person', () => {
    startReporting({ VITE_SENTRY_DSN: DSN });

    expect(getClient()?.getIntegrationNames().sort()).toEqual(['Dedupe', 'GlobalHandlers']);
    expect(getClient()?.getOptions()).toMatchObject({
      maxBreadcrumbs: 0,
      sendClientReports: false,
      dataCollection: { userInfo: false },
    });
    expect(getClient()?.getOptions()).not.toHaveProperty('tracesSampleRate');
  });
});

describe('reportFailure', () => {
  it('sends a code with our own sentence for it', async () => {
    startReporting({ VITE_SENTRY_DSN: DSN });

    reportFailure('transcription_lost');
    await settle();

    expect(readSent()).toHaveLength(1);
    expect(JSON.parse(readSent()[0]?.split('\n')[2] ?? '')).toMatchObject({
      tags: { code: 'transcription_lost' },
      exception: {
        values: [{ type: 'Error', value: 'The connection to the transcriber failed for good.' }],
      },
    });
  });

  it('sends nothing when no address is set, or before the person has agreed', async () => {
    startReporting({});
    reportFailure('transcription_lost');
    await settle();

    withdrawConsent();
    startReporting({ VITE_SENTRY_DSN: DSN });
    reportFailure('transcription_lost');
    await settle();

    expect(send).not.toHaveBeenCalled();
  });
});
