/**
 * The stand of the mock cut: the page as it was built, and the real functions of `convex/` run in
 * memory, reached by the page over a real socket. Whatever they would ask of an outside service is
 * answered here from `stand-ins.json`, and no request leaves this process.
 *
 *     node film/stand.mjs <folder of the built page> <port of the page> <port of the backend>
 *
 * It says `ready` once both answer, and ends when its input does.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createVite } from 'vite';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const { WebSocketServer } = createRequire(createRequire(import.meta.url).resolve('convex/server'))(
  'ws',
);
const STAND_INS = JSON.parse(readFileSync(new URL('stand-ins.json', import.meta.url), 'utf8'));
const [dist, webPort, apiPort] = process.argv.slice(2);
/**
 * How long each prepared reply takes, in milliseconds. The review is written once beat 4 is over, half a
 * second after "Done".
 */
const WAITS = { interview_questions: 400, interview_feedback: 1200, said_so_far: 450 };
/** How often a page is told what has changed. */
const PUSH_MS = 100;
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

// Made-up settings: the code asks whether they are there. The voice is left out, so the browser's own
// speech is asked for, and `record.py` stands in for that.
Object.assign(process.env, {
  HEDRA_API_KEY: 'made-up',
  HEDRA_TEXT_MODEL: 'glm-5.3-flash',
  ASSEMBLYAI_API_KEY: 'made-up',
  DAILY_SPEND_CAP_CENTS: '100000',
});
delete process.env.HEDRA_VOICE_ID;

/**
 * Leaves the letters and digits of a text, to look for words in it.
 *
 * @param {string} text - Any text.
 * @returns {string} The text without marks and spaces.
 */
function bare(text) {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Gives the prepared reply for what the text model was asked.
 *
 * @param {string} name - The name of the schema that came with the request.
 * @param {{ content: string }[]} messages - What it was asked.
 * @returns {object} The reply. The one for a nudge quotes a part only once it has been said.
 */
function prepareReply(name, messages) {
  if (name === 'interview_questions') {
    return { questions: STAND_INS.questions };
  }
  if (name === 'interview_feedback') {
    return STAND_INS.review;
  }
  const { answerSoFar } = JSON.parse(messages.at(-1).content);
  const heard = bare(answerSoFar);
  const said = Object.entries(STAND_INS.judge).map(([part, quote]) => [
    part,
    heard.includes(bare(quote)) ? quote : null,
  ]);
  const missing = said.filter(([, quote]) => quote === null).map(([part]) => part);
  console.error(`${Date.now()} asked for a nudge after "${answerSoFar.slice(-40)}": no ${missing}`);
  return Object.fromEntries(said);
}

/**
 * Stands in for the network of the backend.
 *
 * @param {string | URL} url - The address that is asked.
 * @param {RequestInit} [init] - What is sent.
 * @returns {Promise<Response>} The prepared reply, or a refusal for anything unknown.
 */
globalThis.fetch = async (url, init) => {
  const address = String(url);
  if (address.includes('/chat/completions')) {
    const { messages, response_format: format } = JSON.parse(String(init?.body));
    const { name } = format.json_schema;
    await new Promise((resolve) => setTimeout(resolve, WAITS[name]));
    return Response.json({
      choices: [{ message: { content: JSON.stringify(prepareReply(name, messages)) } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
  }
  if (address.includes('assemblyai')) {
    return Response.json({ token: 'made-up' });
  }
  return Response.json({ error: 'There is nothing here.' }, { status: 503 });
};

const vite = await createVite({
  root: ROOT,
  configFile: false,
  envFile: false,
  logLevel: 'error',
  appType: 'custom',
  cacheDir: join(dist, '../vite-cache'),
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
});
const { convexTest } = await vite.ssrLoadModule('convex-test');
const { default: schema } = await vite.ssrLoadModule('/convex/schema.ts');
const { modules: files } = await vite.ssrLoadModule('/tests/convex/modules.ts');
const { convexToJson, jsonToConvex } = await vite.ssrLoadModule('convex/values');
const { makeFunctionReference } = await vite.ssrLoadModule('convex/server');
const modules = Object.fromEntries(
  await Promise.all(
    Object.entries(files).map(async ([path, load]) => {
      const file = await load();
      return [path, async () => file];
    }),
  ),
);
const backend = convexTest(schema, modules);

/**
 * Names a function of the backend as `convex-test` wants it.
 *
 * @param {string} path - Its path as the page sends it, such as `sessions.js:start`.
 * @returns {object} The reference.
 */
function refer(path) {
  return makeFunctionReference(path.replace(/\.js:/, ':'));
}

/**
 * Writes a time as the socket of Convex does.
 *
 * @param {number} time - A whole number.
 * @returns {string} Its eight bytes in base64.
 */
function encodeTime(time) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(time));
  return bytes.toString('base64');
}

/**
 * Speaks with one page as Convex does: it runs what is asked, and tells what the page follows.
 *
 * @param {import('ws').WebSocket} socket - The socket of the page.
 */
function serve(socket) {
  const followed = new Map();
  const told = new Map();
  let version = { querySet: 0, identity: 0, ts: encodeTime(0) };
  let clock = Date.now();
  let work = Promise.resolve();

  /** @param {object} message - What to send. */
  const send = (message) => {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(message));
    }
  };

  /**
   * Tells the page what has changed, one time after the other.
   *
   * @param {number} [querySet] - The number of the set of questions it follows.
   * @param {number} [least] - The time the news must not be older than.
   */
  const push = (querySet, least = 0) => {
    work = work.then(async () => {
      const wanted = querySet ?? version.querySet;
      const modifications = [];
      for (const [queryId, { path, args }] of followed) {
        const value = convexToJson(await backend.query(refer(path), args));
        const text = JSON.stringify(value);
        if (told.get(queryId) !== text) {
          told.set(queryId, text);
          modifications.push({
            ...{ type: 'QueryUpdated', queryId, value },
            ...{ logLines: [], journal: null },
          });
        }
      }
      if (modifications.length > 0 || wanted !== version.querySet || least > 0) {
        clock = Math.max(clock + 1, least);
        const next = { ...version, querySet: wanted, ts: encodeTime(clock) };
        send({ type: 'Transition', startVersion: version, endVersion: next, modifications });
        version = next;
      }
    });
    work = work.catch((error) => console.error('a query failed:', error.message));
  };

  /**
   * Runs a mutation or an action for the page.
   *
   * @param {{ type: string, udfPath: string, args: unknown[], requestId: number }} asked - Which.
   */
  const run = async ({ type, udfPath, args, requestId }) => {
    const kind = type.toLowerCase();
    let reply;
    try {
      const result = await backend[kind](refer(udfPath), jsonToConvex(args[0]));
      reply = { success: true, result: convexToJson(result ?? null) };
    } catch (error) {
      console.error(`${udfPath} was refused:`, error.data ?? error.message);
      const { data } = error;
      const errorData = typeof data === 'string' && data.startsWith('"') ? JSON.parse(data) : data;
      reply = {
        ...{ success: false, result: 'Server Error' },
        ...(data !== undefined && { errorData }),
      };
    }
    clock += 1;
    const at = clock;
    const isDone = kind === 'mutation' && reply.success;
    send({
      ...{ type: `${type}Response`, requestId, ...reply, logLines: [] },
      ...(isDone && { ts: encodeTime(at) }),
    });
    push(undefined, at + 1);
  };

  const timer = setInterval(push, PUSH_MS);
  socket.on('close', () => clearInterval(timer));
  socket.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    if (message.type === 'ModifyQuerySet') {
      for (const { type, queryId, udfPath, args } of message.modifications) {
        if (type === 'Add') {
          followed.set(queryId, { path: udfPath, args: jsonToConvex(args[0]) });
        } else {
          followed.delete(queryId);
          told.delete(queryId);
        }
      }
      push(message.newVersion);
    } else if (message.type === 'Mutation' || message.type === 'Action') {
      void run(message);
    }
  });
}

const page = createServer((request, response) => {
  const path = decodeURIComponent((request.url ?? '/').split('?')[0]);
  const file = join(dist, path === '/' ? 'index.html' : path);
  if (!existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
});
const sockets = new WebSocketServer({ noServer: true });
const api = createServer((_request, response) => response.writeHead(404).end());
api.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, serve));

await new Promise((resolve) => page.listen(Number(webPort), '127.0.0.1', resolve));
await new Promise((resolve) => api.listen(Number(apiPort), '127.0.0.1', resolve));
console.log('ready');

process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
