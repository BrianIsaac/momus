import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type PageBuild,
  reportCall,
  reportPage,
  rewrapPage,
  wrapReport,
} from '../../../shared/errors/scrub';
import { HedraError } from '../../../shared/hedra/chat';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const BUILD: PageBuild = {
  files: ['https://momus.example/assets/index-Ab_1.js'],
  release: COMMIT,
};
const HERE = { filename: BUILD.files[0], lineno: 12, colno: 3456 };

/** What a person says or gives, and what opens their session. All made up. */
const PRIVATE = {
  answer: 'I cut the storage bill by forty per cent',
  name: 'Bronagh Example',
  email: 'bronagh@example.com',
  address: '14 Acacia Avenue',
  link: 'https://jobs.example.com/posts/8841?applicant=bronagh',
  secret: 'c0ffee'.repeat(10),
  token: 'wss://streaming.example.com/v3/ws?token=tok_9f31',
} as const;
const EVERYTHING = Object.values(PRIVATE).join(' ');

/**
 * What a report makes itself: its number and its time. They are fixed here to hold digits of what is
 * planted below, as a random number and the clock now and then do.
 */
const OWN: Readonly<Record<string, unknown>> = {
  event_id: 'c0ffee85000040008912345678841000',
  timestamp: 1_798_841_850,
  sent_at: '2027-01-01T22:17:30.000Z',
};

beforeEach(() => {
  vi.useFakeTimers({ now: Number(OWN.timestamp) * 1000, toFake: ['Date'] });
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
    new Uint8Array(bytes?.buffer ?? []).set(
      String(OWN.event_id)
        .match(/../g)
        ?.map((byte) => Number.parseInt(byte, 16)) ?? [],
    );
    return bytes;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Writes what would be sent as one text to search. The number and the time that the report made itself
 * are left out, because they can hold any digits. Any other value in their place is not left out.
 *
 * @param sent - What would be sent.
 */
function toSearched(sent: unknown): string {
  return JSON.stringify(sent, (key, value) => (key in OWN && value === OWN[key] ? '' : value));
}

/**
 * Lists the words of a person that are in what would be sent.
 *
 * @param sent - What would be sent.
 */
function findPrivate(sent: unknown): string[] {
  const text = toSearched(sent).toLowerCase();
  const words = EVERYTHING.toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((word) => word.length > 3 && !['http', 'https', 'streaming'].includes(word));
  return words.filter((word) => text.includes(word));
}

/**
 * Plants a word in what would be sent, in one part at a time.
 *
 * @param sent - What would be sent.
 * @returns The name of each part, and what would be sent with the word in it.
 */
function plantInEach(sent: unknown): { readonly part: string; readonly planted: unknown }[] {
  const isPart = (value: unknown): boolean => typeof value !== 'object';
  const parts: string[] = [];
  JSON.stringify(sent, (key, value) => {
    if (isPart(value)) {
      parts.push(key);
    }
    return value;
  });
  return parts.map((part, place) => {
    let passed = 0;
    const text = JSON.stringify(sent, (_, value) =>
      isPart(value) && passed++ === place ? 'posts/8841' : value,
    );
    return { part, planted: JSON.parse(text) };
  });
}

/**
 * Makes what Sentry collects about one error.
 *
 * @param exception - What differs from an ordinary one.
 */
function collect(exception: object = {}) {
  return {
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'x is undefined',
          mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
          stacktrace: { frames: [HERE] },
          ...exception,
        },
      ],
    },
  };
}

it('makes its number and its time itself', () => {
  const [header, [[, report]]] = wrapReport(reportPage(collect(), BUILD));

  expect({ ...header, timestamp: report.timestamp }).toEqual(OWN);
  expect(report.event_id).toBe(OWN.event_id);
});

it.each([
  [
    'the page',
    () => reportPage(collect(), BUILD),
    'event_id sent_at type event_id timestamp platform level code release type value filename ' +
      'lineno colno in_app name version infer_ip',
  ],
  [
    'a call',
    () => reportCall('hedra_judge', new HedraError('refused', '', 402)),
    'event_id sent_at type event_id timestamp platform level code status name version infer_ip ' +
      'transaction 0 1 2 3 type value',
  ],
])('finds a word that is planted in any part of a report of %s', (_, make, parts) => {
  const sent = wrapReport(make());
  const each = plantInEach(sent);

  expect(findPrivate(sent)).toEqual([]);
  expect(each.map(({ part }) => part).sort()).toEqual(parts.split(' ').sort());
  expect(each.filter(({ planted }) => findPrivate(planted).length !== 2)).toEqual([]);
});

describe('reportPage', () => {
  it('holds these fields and no others', () => {
    expect(reportPage(collect(), BUILD)).toEqual({
      event_id: expect.stringMatching(/^[0-9a-f]{12}4[0-9a-f]{3}8[0-9a-f]{15}$/),
      timestamp: expect.closeTo(Date.now() / 1000, -1),
      platform: 'javascript',
      level: 'error',
      release: COMMIT,
      tags: { code: 'page_error' },
      exception: {
        values: [
          {
            type: 'TypeError',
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
    });
  });

  it.each([
    ['auto.function.react.error_boundary', 'screen_lost'],
    ['auto.browser.global_handlers.onunhandledrejection', 'page_promise'],
    ['auto.browser.global_handlers.onerror', 'page_error'],
    [EVERYTHING, 'page_error'],
  ])('tells from "%s" what went wrong', (type, code) => {
    expect(reportPage(collect({ mechanism: { type } }), BUILD).tags).toEqual({ code });
  });

  it.each([
    ['the message', collect({ value: EVERYTHING })],
    ['the name of the error', collect({ type: PRIVATE.name })],
    ['the way it was caught', collect({ mechanism: { type: EVERYTHING, data: PRIVATE } })],
    [
      'the name of a function',
      collect({
        stacktrace: { frames: [{ ...HERE, function: EVERYTHING, vars: PRIVATE, module: 'x' }] },
      }),
    ],
    [
      'a line of code',
      collect({ stacktrace: { frames: [{ ...HERE, context_line: EVERYTHING }] } }),
    ],
    [
      'the path of a file',
      collect({
        stacktrace: {
          frames: [
            { ...HERE, filename: `https://momus.example/assets/${PRIVATE.name}.js` },
            { ...HERE, filename: `${HERE.filename}?name=${PRIVATE.name}` },
            { ...HERE, filename: PRIVATE.link },
            { ...HERE, filename: PRIVATE.token },
          ],
        },
      }),
    ],
    [
      'a place that is no number',
      collect({ stacktrace: { frames: [{ ...HERE, lineno: PRIVATE.address }] } }),
    ],
    [
      'a second error, its cause',
      {
        exception: {
          values: [...collect().exception.values, { type: PRIVATE.name, value: EVERYTHING }],
        },
      },
    ],
    ['a plain message', { message: EVERYTHING, logentry: { message: EVERYTHING } }],
    ['the number of the report', { ...collect(), event_id: PRIVATE.secret.slice(0, 32) }],
    [
      'everything around the error',
      {
        ...collect(),
        user: { id: PRIVATE.secret, email: PRIVATE.email },
        request: { url: PRIVATE.link, headers: { Referer: PRIVATE.link } },
        breadcrumbs: [{ message: EVERYTHING }],
        contexts: { page: PRIVATE },
        extra: PRIVATE,
        tags: { code: PRIVATE.name, [PRIVATE.name]: PRIVATE.name },
        transaction: PRIVATE.link,
        fingerprint: [EVERYTHING],
        release: PRIVATE.name,
        environment: PRIVATE.name,
        server_name: PRIVATE.name,
        platform: PRIVATE.name,
        level: PRIVATE.name,
        timestamp: 91234567,
        sdk: { name: PRIVATE.name },
      },
    ],
  ])('holds no word of a person that came in %s', (_route, event) => {
    const report = reportPage(event, BUILD);

    expect(findPrivate(event)).not.toEqual([]);
    expect(findPrivate(report)).toEqual([]);
    expect(toSearched(report)).not.toMatch(/coffee|c0ffee|91234567/);
    expect(Object.keys(report).sort()).toEqual(
      'event_id exception level platform release sdk tags timestamp'.split(' '),
    );
  });

  it('takes no number out of a message that is written like a stack', () => {
    const value = `They pay me\n    at ${HERE.filename}:85000:1`;
    const frames = [{ ...HERE, lineno: 85000, colno: 1 }];

    expect(toSearched(reportPage(collect({ value, stacktrace: { frames } }), BUILD))).not.toMatch(
      /85000|stacktrace/,
    );
  });

  it.each([
    [0, 1],
    [1.5, 1],
    [1, 91_234_567],
    [undefined, 1],
  ])('takes %s:%s for no place', (lineno, colno) => {
    const frames = [{ ...HERE, lineno, colno }];

    expect(reportPage(collect({ stacktrace: { frames } }), BUILD).exception.values[0]).toEqual({
      type: 'TypeError',
      value: 'Something in the page failed.',
    });
  });

  it.each([undefined, '', 'main', PRIVATE.name, `${COMMIT}0`])(
    'leaves out %j, which is no commit',
    (release) => {
      expect(reportPage(collect(), { ...BUILD, release })).not.toHaveProperty('release');
    },
  );

  it('names no file that is no file of code', () => {
    const files = ['https://momus.example/', `https://momus.example/${PRIVATE.name}.js`, 'x'];
    const frames = files.map((filename) => ({ ...HERE, filename }));

    expect(
      reportPage(collect({ stacktrace: { frames } }), { files }).exception.values[0],
    ).not.toHaveProperty('stacktrace');
  });

  it.each([null, undefined, 'text', 7, {}, { exception: PRIVATE }, { exception: { values: 'x' } }])(
    'makes a report of its own from %j',
    (event) => {
      expect(reportPage(event, BUILD).exception.values).toEqual([
        { type: 'OtherError', value: 'Something in the page failed.' },
      ]);
    },
  );

  it('says the same when it reads its own report again', () => {
    const first = reportPage(
      collect({ mechanism: { type: 'auto.function.react.error_boundary' } }),
      BUILD,
    );
    const { event_id: _one, timestamp: _then, ...report } = first;

    expect(reportPage(first, BUILD)).toMatchObject(report);
    expect(first.tags.code).toBe('screen_lost');
  });
});

describe('rewrapPage', () => {
  it('keeps the failure and leaves everything beside it behind', () => {
    const envelope = [
      { event_id: PRIVATE.secret, trace: { user: PRIVATE.name }, dsn: PRIVATE.link },
      [
        [{ type: 'attachment', filename: PRIVATE.name }, EVERYTHING],
        [{ type: 'event', note: PRIVATE.name }, collect({ value: EVERYTHING })],
        [{ type: 'log' }, { items: [EVERYTHING] }],
      ],
    ];
    const clean = rewrapPage(envelope, BUILD);

    expect(clean).toEqual([
      { event_id: clean?.[1][0][1].event_id, sent_at: expect.stringMatching(/^\d{4}-.*Z$/) },
      [[{ type: 'event' }, expect.objectContaining({ tags: { code: 'page_error' } })]],
    ]);
    expect(findPrivate(clean)).toEqual([]);
  });

  it.each(['feedback', 'session', 'transaction', 'log', 'replay_event', 'attachment'])(
    'sends nothing for a %s',
    (type) => {
      expect(rewrapPage([{}, [[{ type }, { message: EVERYTHING }]]], BUILD)).toBeNull();
    },
  );

  it.each([null, 'text', [], [{}], [{}, 'x']])('sends nothing for %j', (envelope) => {
    expect(rewrapPage(envelope, BUILD)).toBeNull();
  });
});

describe('reportCall', () => {
  it('holds these fields and no others', () => {
    expect(reportCall('hedra_judge', new TypeError(EVERYTHING))).toEqual({
      event_id: expect.stringMatching(/^[0-9a-f]{12}4[0-9a-f]{3}8[0-9a-f]{15}$/),
      timestamp: expect.any(Number),
      platform: 'javascript',
      level: 'error',
      transaction: 'hedra_judge',
      fingerprint: ['call_failed', 'hedra_judge', 'TypeError'],
      tags: { code: 'call_failed' },
      exception: { values: [{ type: 'TypeError', value: 'A call to a provider failed.' }] },
      sdk: { name: 'momus', version: '1', settings: { infer_ip: 'never' } },
    });
  });

  it('says how Hedra failed, and nothing of its reply', () => {
    const report = reportCall('hedra_judge', new HedraError('refused', EVERYTHING, 402));

    expect(report).toMatchObject({
      fingerprint: ['call_refused', 'hedra_judge', 'HedraError', '402'],
      tags: { code: 'call_refused', status: '402' },
      exception: { values: [{ type: 'HedraError', value: 'A provider refused a call.' }] },
    });
    expect(findPrivate(report)).toEqual([]);
  });

  it('says when a call took too long', () => {
    const late = new DOMException(EVERYTHING, 'TimeoutError');

    expect(reportCall('hedra_judge', late).exception.values).toEqual([
      { type: 'TimeoutError', value: 'A call to a provider took too long.' },
    ]);
  });

  const named = Object.assign(new Error(EVERYTHING), { name: PRIVATE.name, stack: EVERYTHING });
  it.each([
    ['the message', new Error(EVERYTHING)],
    ['the cause', new Error('No.', { cause: new Error(EVERYTHING, { cause: PRIVATE }) })],
    ['the name and the stack', named],
    ['several errors in one', new AggregateError([named, new Error(EVERYTHING)], EVERYTHING)],
    ["a provider's reply", Object.assign(new Error('400'), { body: EVERYTHING, data: PRIVATE })],
    ['the kind and the status', { kind: EVERYTHING, status: PRIVATE.address }],
    ['a plain object', { ...PRIVATE, name: PRIVATE.name }],
    ['a plain text', EVERYTHING],
    ['nothing', undefined],
  ])('holds no word of a person that came in %s', (_route, error) => {
    expect(findPrivate(wrapReport(reportCall('hedra_feedback', error)))).toEqual([]);
  });

  it('names no service that is not on the list', () => {
    expect(reportCall(PRIVATE.link, new Error('No.')).transaction).toBe('unknown');
  });
});
