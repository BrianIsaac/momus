import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

/** The code the page is built from. `shared/` is searched too, because the page runs it. */
const FOLDERS = ['src', 'shared'];

/** A piece of parsed code. Only what the search reads is named. */
interface Node {
  readonly type: string;
  readonly start: number;
  readonly [key: string]: unknown;
}

/** One thing the page may not do, and where. */
interface Breach {
  readonly line: number;
  readonly why: string;
}

/** The names a page has for itself. Each of them holds `location` and `open`. */
const PAGE_NAMES = new Set(['window', 'globalThis', 'self', 'top', 'parent', 'opener', 'document']);
/** What may be read from `location`. Anything else done with it could send the page somewhere. */
const READABLE = new Set('href origin protocol host hostname port pathname search hash'.split(' '));
/** What opens storage on the device, not a window. */
const STORES = new Set(['indexedDB', 'caches']);
/** Ways to put text into the page as HTML, which can hold a link or an instruction to move on. */
const RAW_HTML = new Set([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'dangerouslySetInnerHTML',
  'srcdoc',
  'srcDoc',
  'setHTMLUnsafe',
  'createContextualFragment',
]);
const PEER = /^(?:webkit|moz)?RTC(?:PeerConnection|DataChannel)$/;

const WINDOW = 'opens a window';
const MOVE = 'sends the page to an address put together in code';
const PEER_CONNECTION = 'opens a peer connection';
const HTML = 'writes HTML into the page';

/**
 * Tells whether a value is a piece of parsed code.
 *
 * @param value - Anything found in one.
 */
function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value;
}

/**
 * Lists the pieces of code directly inside another.
 *
 * @param node - The piece to look in.
 */
function listParts(node: Node): Node[] {
  return Object.values(node).flat().filter(isNode);
}

/**
 * Takes away what changes the type of a value and not the value: `as`, `!`, brackets, `?.`.
 *
 * @param node - The value.
 */
function unwrap(node: unknown): Node | null {
  let inner = node;
  while (
    isNode(inner) &&
    /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion).*|ParenthesizedExpression|ChainExpression|JSXExpressionContainer)$/.test(
      inner.type,
    )
  ) {
    inner = inner.expression;
  }
  return isNode(inner) ? inner : null;
}

/**
 * Reads the name of a variable, a property or an attribute.
 *
 * @param node - The piece of code.
 * @returns The name, or null when it is worked out while the code runs.
 */
function readName(node: unknown): string | null {
  const inner = unwrap(node);
  if (inner?.type === 'Identifier' || inner?.type === 'JSXIdentifier') {
    return String(inner.name);
  }
  return readText(inner);
}

/**
 * Reads a text that is written out in full.
 *
 * @param node - The piece of code.
 * @returns The text, or null when it is anything else.
 */
function readText(node: unknown): string | null {
  const inner = unwrap(node);
  if (inner?.type === 'Literal' && typeof inner.value === 'string') {
    return inner.value;
  }
  if (inner?.type === 'TemplateLiteral' && (inner.expressions as Node[]).length === 0) {
    return String(((inner.quasis as Node[])[0]?.value as { cooked?: string } | undefined)?.cooked);
  }
  return null;
}

/**
 * Reads which property a piece of code takes from an object.
 *
 * @param node - The piece of code.
 * @returns The property, or null when it takes none or works its name out while it runs.
 */
function readProperty(node: Node | null): string | null {
  if (node?.type !== 'MemberExpression') {
    return null;
  }
  return node.computed ? readText(node.property) : readName(node.property);
}

/**
 * Searches one file for anything that sends the page away, opens a window or a peer connection.
 *
 * @param path - The name of the file, which says whether it may hold JSX.
 * @param code - Its text.
 * @returns What was found, in the order of the lines.
 * @throws Error when the file cannot be read as code.
 */
function findBreaches(path: string, code: string): Breach[] {
  const { program, errors } = parseSync(path, code);
  if (errors.length > 0) {
    throw new Error(`${path} cannot be read: ${errors[0]?.message}`);
  }
  const breaches: Breach[] = [];
  const parents = new Map<Node, Node>();
  const nodes: Node[] = [];
  const collect = (node: Node): void => {
    nodes.push(node);
    for (const part of listParts(node)) {
      parents.set(part, node);
      collect(part);
    }
  };
  collect(program as unknown as Node);

  /** Names that this file gives to something of its own, and the value when it can never change. */
  const own = new Map<string, Node | null>();
  const declare = (target: unknown, value: Node | null): void => {
    if (!isNode(target)) {
      return;
    }
    if (target.type === 'Identifier') {
      own.set(String(target.name), own.has(String(target.name)) ? null : value);
      return;
    }
    if (target.type === 'Property') {
      declare(target.value, null);
      return;
    }
    if (target.type === 'AssignmentPattern') {
      declare(target.left, null);
      return;
    }
    for (const part of listParts(target)) {
      declare(part, null);
    }
  };
  for (const node of nodes) {
    if (node.type === 'VariableDeclarator') {
      declare(node.id, parents.get(node)?.kind === 'const' ? unwrap(node.init) : null);
    } else if (/Function/.test(node.type)) {
      declare(node.id, null);
      for (const parameter of (node.params as Node[] | undefined) ?? []) {
        declare(parameter, null);
      }
    } else if (/^Import.*Specifier$/.test(node.type)) {
      declare(node.local, null);
    }
  }

  const report = (node: Node, why: string): void => {
    breaches.push({ line: code.slice(0, node.start).split('\n').length, why });
  };
  /** Follows a name to its value, when the file sets it once and for all. */
  const follow = (node: unknown): Node | null => {
    const inner = unwrap(node);
    return inner?.type === 'Identifier' ? (own.get(String(inner.name)) ?? null) : inner;
  };
  const isGlobal = (node: Node | null, names: ReadonlySet<string>): boolean =>
    node?.type === 'Identifier' && names.has(String(node.name)) && !own.has(String(node.name));
  /** The page itself, as in `window`, `window.top` or `frame.contentWindow`. */
  const isPage = (node: Node | null): boolean => {
    const property = readProperty(node);
    return (
      isGlobal(node, PAGE_NAMES) ||
      property === 'defaultView' ||
      property === 'contentWindow' ||
      (property !== null && PAGE_NAMES.has(property) && isPage(unwrap(node?.object)))
    );
  };
  const isLocation = (node: Node | null): boolean =>
    isGlobal(node, new Set(['location'])) ||
    (readProperty(node) === 'location' && isPage(unwrap(node?.object)));
  const isFixed = (node: unknown): boolean => readText(follow(node)) !== null;
  const isBlob = (node: unknown): boolean => {
    const value = follow(node);
    return (
      value?.type === 'CallExpression' && readProperty(unwrap(value.callee)) === 'createObjectURL'
    );
  };
  /** A link that saves a file has `download` set on it, somewhere in the same file. */
  const saves = (link: Node | null): boolean =>
    link?.type === 'Identifier' &&
    nodes.some(
      (node) =>
        node.type === 'AssignmentExpression' &&
        readProperty(unwrap(node.left)) === 'download' &&
        unwrap(unwrap(node.left)?.object)?.name === link.name,
    );

  for (const node of nodes) {
    const parent = parents.get(node);
    const isKey =
      (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) ||
      (/^(?:Property|JSXAttribute|TS.*Signature|PropertyDefinition)$/.test(parent?.type ?? '') &&
        parent?.key === node &&
        !parent.shorthand);

    if (node.type === 'Identifier' || node.type === 'JSXIdentifier' || node.type === 'Literal') {
      const name = String(node.type === 'Literal' ? node.value : node.name);
      if (PEER.test(name)) {
        report(node, PEER_CONNECTION);
      }
      if (RAW_HTML.has(name)) {
        report(node, HTML);
      }
      if (node.type === 'JSXIdentifier' ? name === 'httpEquiv' : /^refresh$/i.test(name)) {
        report(node, MOVE);
      }
    }

    if (isLocation(node) && !isKey) {
      const user = parents.get(node);
      const property =
        user?.type === 'MemberExpression' && user.object === node ? readProperty(user) : null;
      const outer = user && parents.get(user);
      const isWritten =
        (outer?.type === 'AssignmentExpression' && outer.left === user) ||
        outer?.type === 'UpdateExpression';
      const isCalled = outer?.type === 'CallExpression' && outer.callee === user;
      const goesTo =
        user?.type === 'AssignmentExpression' && user.left === node
          ? user.right
          : isWritten && property === 'href'
            ? outer?.right
            : isCalled && (property === 'assign' || property === 'replace')
              ? (outer.arguments as Node[])[0]
              : null;
      const isRead = property !== null && READABLE.has(property) && !isWritten;
      const isReload = property === 'reload' && isCalled;
      if (!isRead && !isReload && !isFixed(goesTo) && user?.type !== 'TSTypeQuery') {
        report(node, MOVE);
      }
    }

    if (node.type === 'MemberExpression') {
      const object = unwrap(node.object);
      const property = readProperty(node);
      if (property === 'open' && isPage(object)) {
        report(node, WINDOW);
      }
      if (
        property === 'navigate' &&
        (isGlobal(object, new Set(['navigation'])) || readProperty(object) === 'navigation')
      ) {
        report(node, MOVE);
      }
      if (
        (property === 'write' || property === 'writeln') &&
        isGlobal(object, new Set(['document']))
      ) {
        report(node, HTML);
      }
      if (node.computed && property === null && isPage(object)) {
        report(node, MOVE);
      }
    }

    if (node.type === 'CallExpression') {
      const callee = unwrap(node.callee);
      const property = readProperty(callee);
      const given = node.arguments as Node[];
      if (isGlobal(callee, new Set(['open']))) {
        report(node, WINDOW);
      }
      if (
        property === 'open' &&
        !isPage(unwrap(callee?.object)) &&
        !isGlobal(unwrap(callee?.object), STORES)
      ) {
        report(node, WINDOW);
      }
      if (property === 'setAttribute' || property === 'setAttributeNS') {
        const [name, value] = given.slice(-2);
        const attribute = readText(name);
        if (attribute === null || (/^(?:xlink:)?href$/i.test(attribute) && !isFixed(value))) {
          report(node, MOVE);
        }
      }
    }

    if (node.type === 'AssignmentExpression') {
      const target = unwrap(node.left);
      const object = unwrap(target?.object);
      if (readProperty(target) === 'href' && !isLocation(object)) {
        const isSaved = node.operator === '=' && isBlob(node.right) && saves(object);
        if (!isSaved && !(node.operator === '=' && isFixed(node.right))) {
          report(node, MOVE);
        }
      }
    }

    if (node.type === 'JSXOpeningElement') {
      const attributes = node.attributes as Node[];
      const names = attributes.map((attribute) => readName(attribute.name));
      const link = attributes[names.indexOf('href')];
      if (link && !isFixed(link.value) && !(isBlob(link.value) && names.includes('download'))) {
        report(link, MOVE);
      }
      const spread = attributes.find(({ type }) => type === 'JSXSpreadAttribute');
      if (spread && /^(?:a|area|base|link)$/.test(readName(node.name) ?? '')) {
        report(spread, MOVE);
      }
    }

    if (node.type === 'Property' && parent?.type === 'ObjectExpression') {
      if (readName(node.key) === 'href' && !node.computed && !isFixed(node.value)) {
        report(node, MOVE);
      }
    }

    if (node.type === 'VariableDeclarator' && isNode(node.id) && node.id.type === 'ObjectPattern') {
      if (isPage(unwrap(node.init))) {
        for (const { key } of node.id.properties as Node[]) {
          const name = readName(key);
          if (name === 'open' || name === 'location' || name === 'navigation') {
            report(node, name === 'open' ? WINDOW : MOVE);
          }
        }
      }
    }
  }
  return breaches.sort((one, other) => one.line - other.line);
}

/** Lists every file of code the page may be built from. */
function listCode(): string[] {
  return FOLDERS.flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => join(folder, name)),
  ).filter((path) => /\.[cm]?[jt]sx?$/.test(path) && !path.endsWith('.d.ts'));
}

/**
 * Searches a few lines as though they were a file of the page.
 *
 * @param code - The lines.
 * @returns Why each breach is one, without repeats.
 */
function search(code: string): string[] {
  return [...new Set(findBreaches('planted.tsx', code).map(({ why }) => why))];
}

describe("the page's code", () => {
  it('sends the page nowhere, and opens no window or peer connection', () => {
    const files = listCode();
    expect(files).toContain(join('src', 'App.tsx'));

    const found = files.flatMap((path) =>
      findBreaches(path, readFileSync(path, 'utf8')).map(
        ({ line, why }) => `${path}:${line} ${why}`,
      ),
    );

    expect(found).toEqual([]);
  });
});

describe('the search', () => {
  it.each([
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is code to search, not a template.
    'location.href = `https://example.com/?${text}`;',
    "window.location.href = 'https://example.com/?' + text;",
    'window.location = text;',
    'document.location = text;',
    'location = text;',
    'globalThis.location.assign(text);',
    'location.replace(text);',
    "window['location'].href = text;",
    'window.top?.location.replace(text);',
    'location!.search = text;',
    'location.hash += text;',
    'const here = window.location; here.href = text;',
    'const { location } = window; location.href = text;',
    'go(location);',
    'window[name](text);',
    'navigation.navigate(text);',
    'window.navigation.navigate(text);',
    'link.href = text;',
    "link.setAttribute('href', text);",
    'link.setAttribute(name, text);',
    'const link = <a href={text}>Read</a>;',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is code to search, not a template.
    'const link = <a href={`https://example.com/${text}`}>Read</a>;',
    'const link = <a {...given}>Read</a>;',
    "const link = createElement('a', { href: text });",
    'Object.assign(link, { href: text });',
    'const tag = <meta httpEquiv="refresh" content={text} />;',
    "tag.setAttribute('http-equiv', 'refresh');",
    'let url = URL.createObjectURL(file); url = text; link.download = name; link.href = url;',
  ])('finds the page sent away by "%s"', (code) => {
    expect(search(code)).toContain(MOVE);
  });

  it.each([
    'window.open(text);',
    "open('https://example.com');",
    'globalThis.open(text);',
    'self.open?.(text);',
    "window['open'](text);",
    'const { open } = window; open(text);',
    'const start = window.open;',
    'event.view.open(text);',
    'document.defaultView?.open(text);',
  ])('finds the window opened by "%s"', (code) => {
    expect(search(code)).toContain(WINDOW);
  });

  it.each([
    'new RTCPeerConnection();',
    'new window.RTCPeerConnection(servers);',
    "new window['RTCPeerConnection']();",
    'new webkitRTCPeerConnection();',
    'const Peer = RTCPeerConnection;',
  ])('finds the peer connection opened by "%s"', (code) => {
    expect(search(code)).toContain(PEER_CONNECTION);
  });

  it.each([
    'box.innerHTML = text;',
    'const box = <div dangerouslySetInnerHTML={{ __html: text }} />;',
    "box.insertAdjacentHTML('beforeend', text);",
    'document.write(text);',
    'const box = <iframe srcDoc={text} />;',
  ])('finds the HTML written by "%s"', (code) => {
    expect(search(code)).toContain(HTML);
  });

  it.each([
    "const url = URL.createObjectURL(file); link.href = url; link.download = 'answer.json'; link.click();",
    'link.download = name; link.href = URL.createObjectURL(file);',
    'const url = URL.createObjectURL(file); const link = <a href={url} download={name}>Save</a>;',
  ])('lets a blob address save a file on the device: "%s"', (code) => {
    expect(search(code)).toEqual([]);
  });

  it.each([
    'link.href = URL.createObjectURL(file); link.click();',
    'location.href = URL.createObjectURL(file);',
    'const link = <a href={URL.createObjectURL(file)}>Open</a>;',
    'window.open(URL.createObjectURL(file));',
  ])('does not let a blob address do anything else: "%s"', (code) => {
    expect(search(code)).not.toEqual([]);
  });

  it.each([
    'const link = <a href="https://example.com/terms" target="_blank" rel="noreferrer">Terms</a>;',
    "const TERMS = 'https://example.com/terms'; const link = <a href={TERMS}>Terms</a>;",
    "location.assign('/');",
    'location.reload();',
    'const here = location.pathname + window.location.hash;',
    "const store = indexedDB.open('momus');",
    'function show({ open }: Props) { open(); dialog.open = true; }',
    'const job = { location: text }; use(job.location);',
    'type Job = { location: string; open: boolean };',
    "window.addEventListener('pagehide', leave);",
  ])('leaves alone "%s"', (code) => {
    expect(search(code)).toEqual([]);
  });

  it('says on which line a breach is, and refuses code it cannot read', () => {
    expect(findBreaches('planted.ts', 'const one = 1;\n\nwindow.open();')).toEqual([
      { line: 3, why: WINDOW },
    ]);
    expect(() => findBreaches('planted.ts', 'const = ;')).toThrow('planted.ts');
  });
});
