import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

/**
 * The camera rule: a file that touches the camera does not send, only `src/camera/` asks
 * for video, and one door stands between the two.
 *
 * No test fails if a file holds a measure under another name. Whoever reads a change looks for that.
 */

/** All the code of the product. */
const FOLDERS = ['src', 'shared', 'convex'];
/** The files that hold a measure, or are where it is made, whatever they import. */
const CAMERA_FOLDERS = ['src/camera/', 'shared/gaze/'];
const CAMERA_FILES = ['src/review/BodyLanguage.tsx', 'src/session/cameraRecord.ts'];
/** The one file that touches the camera and that a file that sends may import. */
const DOOR = 'src/session/OnDevice.tsx';
/** Every name declared here is the name of a measure. */
const MEASURES = ['shared/gaze/summarise.ts', 'shared/gaze/live.ts'];

/**
 * The packages a file that touches the camera may use. None of them sends what it is given. `react-dom`
 * is not among them, because it can load from any address.
 */
const PACKAGES = new Set(['react', 'react-dom/client', '@mediapipe/tasks-vision']);

/** What sends, what loads from an address, and what runs a text as code. */
const SENDERS = new Set([
  'fetch',
  'fetchLater',
  'XMLHttpRequest',
  'sendBeacon',
  'WebSocket',
  'WebSocketStream',
  'WebTransport',
  'EventSource',
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'mozRTCPeerConnection',
  'RTCDataChannel',
  'Worker',
  'SharedWorker',
  'importScripts',
  'Image',
  'Audio',
  'FontFace',
  'caches',
  'BroadcastChannel',
  'postMessage',
  // Sent to momus's own host with every request.
  'cookie',
  'cookieStore',
  // Sentry sends what is written to the console, or reported, along with an error.
  'console',
  'reportError',
  'submit',
  'requestSubmit',
  'eval',
  'Function',
]);
/** What an element loads or sends by itself, once it is set. Only a fixed text may be. */
const ADDRESSES = new Set([
  'src',
  'srcset',
  'srcSet',
  'poster',
  'action',
  'formAction',
  'formaction',
  'ping',
  'data',
  'background',
  'xlinkHref',
  'xlink:href',
]);
/** Ways to ask the browser for a picture. */
const VIDEO =
  /^(?:getUserMedia|webkitGetUserMedia|mozGetUserMedia|getDisplayMedia|getViewportMedia)$/;
/** The names a page has for itself, from which anything can be taken by a name put together in code. */
const PAGE_NAMES = new Set([
  'window',
  'globalThis',
  'self',
  'top',
  'parent',
  'navigator',
  'document',
]);

/** The names that hold every other, so nobody may pass them on or give them another name. */
const WHOLE_PAGE = new Set(['window', 'globalThis', 'navigator']);

const SENDS = 'touches the camera and sends';
const LEADS = 'touches the camera and leads to what sends';
const PACKAGE = 'touches the camera and imports a package that may send';
const ASKS = 'asks the browser for video';
const NAMES = 'uses a measure by name';
const OPEN_DOOR = 'is a door that lets something through';
const UNSEEN = 'imports what cannot be followed';

/** A piece of parsed code. Only what the search reads is named. */
interface Node {
  readonly type: string;
  readonly start: number;
  readonly [key: string]: unknown;
}

/** What one file imports: the files, the packages, and what cannot be told. */
interface Code {
  readonly path: string;
  readonly text: string;
  readonly nodes: readonly Node[];
  readonly parents: ReadonlyMap<Node, Node>;
  readonly program: Node;
  readonly files: readonly { readonly path: string; readonly at: Node }[];
  readonly packages: readonly { readonly name: string; readonly at: Node }[];
  readonly unseen: readonly Node[];
}

/** Files read before, by their path and text: the product is searched again for every planted file. */
const READ_BEFORE = new Map<string, Pick<Code, 'nodes' | 'parents' | 'program'>>();

/** The text of every file by its path, from the root of the repository. */
type Files = ReadonlyMap<string, string>;

/**
 * Tells whether a value is a piece of parsed code.
 *
 * @param value - Anything found in one.
 */
function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value;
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
 * Reads the name of a variable, a property or an attribute.
 *
 * @param node - The piece of code.
 * @returns The name, or null when it is worked out while the code runs.
 */
function readName(node: unknown): string | null {
  const inner = unwrap(node);
  return inner?.type === 'Identifier' || inner?.type === 'JSXIdentifier'
    ? String(inner.name)
    : readText(inner);
}

/**
 * Finds the file that an import means.
 *
 * @param from - The file that imports.
 * @param source - What it names.
 * @param files - Every file there is.
 * @returns The path, `style` for what holds no code, or null when there is no such file.
 */
function resolve(from: string, source: string, files: Files): string | null {
  const bare = source.replace(/[?#].*$/, '');
  const path = bare.startsWith('/')
    ? posix.normalize(bare.slice(1))
    : posix.join(posix.dirname(from), bare);
  if (/\.(?:css|svg|png|json|task|wasm)$/.test(path)) {
    return 'style';
  }
  const stem = path.replace(/\.[cm]?jsx?$/, '');
  return (
    [
      path,
      ...[path, stem].flatMap((name) =>
        ['.ts', '.tsx', '.js', '.jsx', '.d.ts'].map((end) => name + end),
      ),
    ]
      .concat(['.ts', '.tsx', '.js'].map((end) => `${path}/index${end}`))
      .find((name) => files.has(name)) ?? null
  );
}

/**
 * Takes one file apart.
 *
 * @param path - Its path, which says what kind of code it holds.
 * @param text - Its text.
 * @throws Error when it cannot be read as code.
 */
function parse(path: string, text: string): Pick<Code, 'nodes' | 'parents' | 'program'> {
  const key = `${path}\n${text}`;
  const before = READ_BEFORE.get(key);
  if (before) {
    return before;
  }
  const { program, errors } = parseSync(path, text);
  if (errors.length > 0) {
    throw new Error(`${path} cannot be read: ${errors[0]?.message}`);
  }
  const nodes: Node[] = [];
  const parents = new Map<Node, Node>();
  const collect = (node: Node): void => {
    nodes.push(node);
    for (const part of Object.values(node).flat().filter(isNode)) {
      parents.set(part, node);
      collect(part);
    }
  };
  const whole = program as unknown as Node;
  collect(whole);
  const parsed = { nodes, parents, program: whole };
  READ_BEFORE.set(key, parsed);
  return parsed;
}

/**
 * Reads one file: its pieces, and everything it imports, a type included.
 *
 * @param path - Its path.
 * @param files - Every file there is.
 * @throws Error when it cannot be read as code.
 */
function readCode(path: string, files: Files): Code {
  const text = files.get(path) ?? '';
  const parsed = parse(path, text);
  const { nodes, parents } = parsed;

  const found = {
    files: [] as { path: string; at: Node }[],
    packages: [] as { name: string; at: Node }[],
    unseen: [] as Node[],
  };
  const follow = (at: Node, source: unknown): void => {
    const name = readText(source);
    if (name === null) {
      found.unseen.push(at);
    } else if (name.startsWith('#')) {
      found.unseen.push(at);
    } else if (/^[./]/.test(name)) {
      const file = resolve(path, name, files);
      if (file === null) {
        found.unseen.push(at);
      } else if (file !== 'style') {
        found.files.push({ path: file, at });
      }
    } else {
      found.packages.push({ name, at });
    }
  };
  for (const node of nodes) {
    const callee = node.type === 'CallExpression' ? unwrap(node.callee) : null;
    if (/^(?:Import|ExportNamed|ExportAll)Declaration$/.test(node.type) && node.source) {
      follow(node, node.source);
    } else if (node.type === 'ImportExpression' || node.type === 'TSImportType') {
      follow(node, node.source ?? node.argument);
    } else if (node.type === 'TSExternalModuleReference') {
      follow(node, node.expression);
    } else if (callee?.type === 'Identifier' && callee.name === 'require') {
      follow(node, (node.arguments as Node[])[0]);
    } else if (node.type === 'MetaProperty') {
      const user = parents.get(node);
      const property = user?.type === 'MemberExpression' ? readName(user.property) : null;
      const made = user && parents.get(user);
      if (property === 'glob' || property === 'globEager') {
        found.unseen.push(node);
      } else if (property === 'url' && made?.type === 'NewExpression') {
        // `new URL('./worker.ts', import.meta.url)` is how a worker is imported.
        follow(node, (made.arguments as Node[])[0]);
      } else if (property === null) {
        found.unseen.push(node);
      }
    }
  }
  return { path, text, ...parsed, ...found };
}

/**
 * Lists the names declared in the file of the measures: at its top level, and inside its types.
 *
 * @param code - The file.
 */
function listMeasures({ program, nodes, parents }: Code): string[] {
  const names = (program.body as Node[]).flatMap((statement) => {
    const declared = (unwrap(statement.declaration) ?? statement) as Node;
    const targets = (declared.declarations as Node[] | undefined) ?? [declared];
    return /^(?:Import|Export)/.test(declared.type) ? [] : targets.map(({ id }) => readName(id));
  });
  const members = nodes
    .filter(({ type }) => type === 'TSPropertySignature' || type === 'TSMethodSignature')
    .filter((member) => {
      // Only what belongs to a type at the top level, not to the type of something inside a function.
      let above = parents.get(member);
      while (above && !/^TS(?:Interface|TypeAlias)Declaration$/.test(above.type)) {
        above = parents.get(above);
      }
      return above !== undefined;
    })
    .map(({ key }) => readName(key));
  // Include the situation values themselves even if copied without importing the type.
  const situations = nodes
    .filter((node) => node.type === 'TSLiteralType')
    .map((node) => readText(node.literal));
  return [...names, ...members, ...situations].filter((name): name is string => name !== null);
}

/**
 * Writes a name without its marks and capitals, so that `faced_camera_percent` is the same name.
 *
 * @param name - Any name or text.
 */
function flatten(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Finds what a file does to send something, or to load it from an address put together in code.
 *
 * @param code - The file.
 */
function findSends({ nodes, parents }: Code): Node[] {
  const isFixed = (value: unknown): boolean => {
    const inner = unwrap(value);
    if (inner?.type !== 'Identifier') {
      return readText(inner) !== null;
    }
    const made = nodes.filter(
      ({ type, id }) => type === 'VariableDeclarator' && readName(id) === inner.name,
    );
    const [only] = made;
    return (
      made.length === 1 &&
      parents.get(only as Node)?.kind === 'const' &&
      readText(only?.init) !== null
    );
  };
  return nodes.filter((node) => {
    if (/^(?:JSX)?Identifier$/.test(node.type)) {
      const name = String(node.name);
      const user = parents.get(node);
      const isKey =
        (user?.type === 'MemberExpression' && user.property === node && !user.computed) ||
        (user?.type === 'Property' && user.key === node && !user.shorthand);
      if (WHOLE_PAGE.has(name) && !isKey) {
        const property = user?.type === 'MemberExpression' ? readName(user.property) : null;
        return property === null || (name === 'navigator' && property !== 'mediaDevices');
      }
      return SENDERS.has(name) || (isKey && name === 'navigator');
    }
    if (node.type === 'Literal' || node.type === 'TemplateElement') {
      const text = String(
        node.type === 'Literal' ? node.value : (node.value as { cooked?: string }).cooked,
      );
      return SENDERS.has(text) || /\burl\(/i.test(text);
    }
    if (node.type === 'MemberExpression') {
      const object = unwrap(node.object);
      return (
        node.computed === true &&
        readText(node.property) === null &&
        object?.type === 'Identifier' &&
        PAGE_NAMES.has(String(object.name))
      );
    }
    if (node.type === 'JSXAttribute') {
      return ADDRESSES.has(readName(node.name) ?? '') && !isFixed(node.value);
    }
    if (node.type === 'JSXSpreadAttribute') {
      const element = readName(parents.get(node)?.name);
      return element !== null && /^[a-z]/.test(element);
    }
    if (node.type === 'Property' && parents.get(node)?.type === 'ObjectExpression') {
      return ADDRESSES.has(readName(node.key) ?? '') && !isFixed(node.value);
    }
    if (node.type === 'AssignmentExpression') {
      const target = unwrap(node.left);
      return (
        target?.type === 'MemberExpression' &&
        ADDRESSES.has(readName(target.property) ?? '') &&
        !isFixed(node.right)
      );
    }
    if (node.type === 'CallExpression') {
      const callee = unwrap(node.callee);
      const [name, value] = (node.arguments as Node[]).slice(-2);
      const isSet = /^setAttribute(?:NS|Node)?$/.test(readName(callee?.property) ?? '');
      const attribute = isSet ? readText(name) : '';
      return attribute === null || (ADDRESSES.has(attribute) && !isFixed(value));
    }
    return false;
  });
}

/**
 * Finds where a file asks the browser for video. Asking for sound alone is let through when it is
 * written out where it is asked.
 *
 * @param code - The file.
 */
function findVideo({ nodes, parents }: Code): Node[] {
  return nodes.filter((node) => {
    if (node.type === 'JSXAttribute') {
      return readName(node.name) === 'capture';
    }
    const name = node.type === 'Identifier' || node.type === 'Literal' ? readName(node) : null;
    if (!name || !VIDEO.test(name)) {
      return false;
    }
    let user = parents.get(node);
    let used = node;
    while (user && (user.type === 'MemberExpression' || unwrap(user) !== user)) {
      used = user;
      user = parents.get(user);
    }
    const asked = unwrap((user?.arguments as Node[] | undefined)?.[0]);
    if (
      name !== 'getUserMedia' ||
      user?.type !== 'CallExpression' ||
      user.callee !== used ||
      asked?.type !== 'ObjectExpression'
    ) {
      return true;
    }
    return !(asked.properties as Node[]).every(
      (property) =>
        property.type === 'Property' &&
        !property.computed &&
        (readName(property.key) !== 'video' || unwrap(property.value)?.value === false),
    );
  });
}

/**
 * Finds what is wrong with the door: anything exported that is not a component, any prop that is not
 * text, a number, a yes or no, or a read-only list of these, and anything a component gives back or
 * carries besides what it draws.
 *
 * @param code - The file.
 */
function findGaps({ program, nodes, parents }: Code): Node[] {
  const body = program.body as Node[];
  const declared = new Map<string, Node[]>();
  for (const statement of body) {
    const inner = unwrap(statement.declaration) ?? statement;
    if (/^TS(?:Interface|TypeAlias)Declaration$/.test(inner.type)) {
      const name = String(readName(inner.id));
      declared.set(name, [...(declared.get(name) ?? []), inner]);
    }
  }
  /** Reads a type written here or named in this file, once: a name declared twice is not read. */
  const look = (type: unknown): Node | null => {
    let inner = isNode(type) ? type : null;
    for (let depth = 0; depth < 9; depth += 1) {
      if (inner?.type === 'TSParenthesizedType') {
        inner = inner.typeAnnotation as Node;
      }
      if (inner?.type !== 'TSTypeReference') {
        return inner;
      }
      const name = readName(inner.typeName) ?? '';
      const given = ((inner.typeArguments as Node | null)?.params as Node[] | undefined) ?? [];
      const [meant, again] = declared.get(name) ?? [];
      if (meant) {
        if (again || meant.typeParameters || (meant.extends as Node[] | undefined)?.length) {
          return null;
        }
        inner = (
          meant.type === 'TSInterfaceDeclaration' ? meant.body : meant.typeAnnotation
        ) as Node;
      } else if (name === 'Readonly' && given[0]?.type !== 'TSArrayType') {
        inner = given[0] ?? null;
      } else {
        return inner;
      }
    }
    return null;
  };
  const isPlain = (type: unknown): boolean => {
    const inner = look(type);
    if (inner?.type === 'TSUnionType') {
      return (inner.types as Node[]).every(isPlain);
    }
    return (
      /^TS(?:String|Number|Boolean|Undefined|Literal|TemplateLiteral)(?:Keyword|Type)$/.test(
        inner?.type ?? '',
      ) && inner?.type !== 'TSTypeLiteral'
    );
  };
  const isList = (type: unknown): boolean => {
    const inner = look(type);
    const given = ((inner?.typeArguments as Node | null)?.params as Node[] | undefined) ?? [];
    if (inner?.type === 'TSTypeOperator' && inner.operator === 'readonly') {
      const list = inner.typeAnnotation as Node;
      return list.type === 'TSArrayType'
        ? isPlain(list.elementType)
        : list.type === 'TSTupleType' && (list.elementTypes as Node[]).every(isPlain);
    }
    return (
      inner?.type === 'TSTypeReference' &&
      readName(inner.typeName) === 'ReadonlyArray' &&
      given.length === 1 &&
      isPlain(given[0])
    );
  };
  /** What a component may give back: something drawn, or nothing. */
  const isDrawn = (value: unknown): boolean => {
    const inner = unwrap(value);
    return inner?.type === 'ConditionalExpression'
      ? isDrawn(inner.consequent) && isDrawn(inner.alternate)
      : /^JSX(?:Element|Fragment)$/.test(inner?.type ?? '') ||
          (inner?.type === 'Literal' && inner.value === null);
  };
  const isDrawing = (made: Node): boolean => {
    const body = made.body as Node;
    if (body.type !== 'BlockStatement') {
      return isDrawn(body);
    }
    return nodes
      .filter(({ type }) => type === 'ReturnStatement')
      .filter((returned) => {
        let above = parents.get(returned);
        while (above && !/Function/.test(above.type)) {
          above = parents.get(above);
        }
        return above === made;
      })
      .every(({ argument }) => isDrawn(argument));
  };
  /** A component is only ever drawn, so that nothing can be hung on it for others to find. */
  const isOnlyDrawn = (name: unknown): boolean =>
    nodes.every(
      (node) => node === name || node.type !== 'Identifier' || node.name !== (name as Node).name,
    );
  const isComponent = (name: unknown, made: Node | null): boolean => {
    if (
      !/^[A-Z]/.test(readName(name) ?? '') ||
      !/^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
        made?.type ?? '',
      ) ||
      !made?.body ||
      !isDrawing(made) ||
      !isOnlyDrawn(name) ||
      made.async ||
      made.generator
    ) {
      return false;
    }
    const [props, ...more] = made.params as Node[];
    if (!props) {
      return true;
    }
    const type = look((props.typeAnnotation as Node | null)?.typeAnnotation);
    const members = (type?.type === 'TSInterfaceBody' ? type.body : type?.members) as
      | Node[]
      | undefined;
    return (
      more.length === 0 &&
      /^(?:TSInterfaceBody|TSTypeLiteral)$/.test(type?.type ?? '') &&
      (members ?? []).every((member) => {
        const given = (member.typeAnnotation as Node | null)?.typeAnnotation;
        return (
          member.type === 'TSPropertySignature' &&
          !member.computed &&
          (isPlain(given) || isList(given))
        );
      })
    );
  };
  return body.filter((statement) => {
    if (!/^(?:Export|TSExport|TSNamespaceExport)/.test(statement.type)) {
      return false;
    }
    const inner = unwrap(statement.declaration);
    if (inner?.type === 'VariableDeclaration') {
      return !(
        inner.kind === 'const' &&
        (inner.declarations as Node[]).every(
          ({ id, init }) => !(id as Node).typeAnnotation && isComponent(id, unwrap(init)),
        )
      );
    }
    return !isComponent(inner?.id, inner);
  });
}

/**
 * Searches all the code for breaches of the camera rule.
 *
 * @param files - Every file, by its path. What a file imports from elsewhere cannot be followed.
 * @returns Each breach with its file and line, in the order of the files.
 */
function findBreaches(files: Files): string[] {
  const codes = new Map([...files.keys()].map((path) => [path, readCode(path, files)]));
  const breaches = new Set<string>();
  const report = ({ path, text }: Code, at: Node, why: string): void => {
    breaches.add(`${path}:${text.slice(0, at.start).split('\n').length} ${why}`);
  };

  const touching = new Set(
    [...files.keys()].filter(
      (path) =>
        path === DOOR ||
        CAMERA_FILES.includes(path) ||
        CAMERA_FOLDERS.some((folder) => path.startsWith(folder)),
    ),
  );
  for (let before = -1; before !== touching.size; ) {
    before = touching.size;
    for (const { path, files: imported } of codes.values()) {
      if (imported.some((file) => file.path !== DOOR && touching.has(file.path))) {
        touching.add(path);
      }
    }
  }

  /** Files that send, or lead to one that does. The backend is reached by sending. */
  const sending = new Set<string>();
  for (const code of codes.values()) {
    if (
      code.path.startsWith('convex/') ||
      findSends(code).length > 0 ||
      code.packages.some(({ name }) => !PACKAGES.has(name))
    ) {
      sending.add(code.path);
    }
  }
  for (let before = -1; before !== sending.size; ) {
    before = sending.size;
    for (const { path, files: imported } of codes.values()) {
      if (imported.some((file) => sending.has(file.path))) {
        sending.add(path);
      }
    }
  }

  const measures = MEASURES.flatMap((path) => {
    const file = codes.get(path);
    return file ? listMeasures(file) : [];
  }).map(flatten);
  for (const code of codes.values()) {
    for (const at of code.unseen) {
      report(code, at, UNSEEN);
    }
    if (!code.path.startsWith('src/camera/')) {
      for (const at of findVideo(code)) {
        report(code, at, ASKS);
      }
    }
    if (code.path === DOOR) {
      for (const at of findGaps(code)) {
        report(code, at, OPEN_DOOR);
      }
    }
    if (touching.has(code.path)) {
      for (const at of findSends(code)) {
        report(code, at, SENDS);
      }
      for (const { name, at } of code.packages) {
        if (!PACKAGES.has(name)) {
          report(code, at, PACKAGE);
        }
      }
      for (const { path, at } of code.files) {
        if (sending.has(path)) {
          report(code, at, LEADS);
        }
      }
    } else {
      for (const node of code.nodes) {
        const text =
          node.type === 'TemplateElement'
            ? (node.value as { cooked?: string }).cooked
            : readName(node);
        const name = /^(?:Identifier|JSXIdentifier|Literal|TemplateElement)$/.test(node.type)
          ? flatten(text ?? '')
          : '';
        if (measures.some((measure) => name.includes(measure))) {
          report(code, node, NAMES);
        }
      }
    }
  }
  return [...breaches];
}

/** Reads every file of the product's code. */
function readProduct(): Map<string, string> {
  return new Map(
    FOLDERS.flatMap((folder) =>
      readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) =>
        posix.join(folder, name),
      ),
    )
      .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
      .sort()
      .map((path) => [path, readFileSync(path, 'utf8')]),
  );
}

const PRODUCT = readProduct();

/**
 * Searches the product's code with made-up files put into it, or over files of its own.
 *
 * @param planted - The text of each file, by its path.
 * @returns What is found, without the lines.
 */
function plant(planted: Readonly<Record<string, string>>): string[] {
  return findBreaches(new Map([...PRODUCT, ...Object.entries(planted)])).map((breach) =>
    breach.replace(/:\d+ /, ' '),
  );
}

const SCREEN = 'src/screens/Planted.tsx';
const HELPER = 'src/session/planted.ts';
const RECORD = 'src/session/cameraRecord.ts';
const USES_MUTATION =
  "import { useMutation } from 'convex/react'; import { api } from '../../convex/_generated/api'; export const useEnd = () => useMutation(api.retention.end);";

/** Files laid out as unit 13 will lay them out, each as short as it can be. */
const UNIT_13: Readonly<Record<string, string>> = {
  [RECORD]:
    'interface Kept { readonly question: number; readonly faced: number } const kept: Kept[] = []; export const keep = (one: Kept): void => void kept.push(one); export const list = (): readonly Kept[] => kept;',
  'src/session/tabRecord.ts': 'export const lines: string[] = [];',
  'src/report/buildReport.ts':
    "export function buildReport(lines: readonly string[], more: readonly string[]): string { return [...lines, ...more].join('\\n'); }",
  'src/report/download.ts':
    "export function download(text: string): void { const url = URL.createObjectURL(new Blob([text])); const link = document.createElement('a'); link.href = url; link.download = 'momus.txt'; link.click(); URL.revokeObjectURL(url); }",
  [DOOR]: `
    import type { ReactElement } from 'react';
    import { describeGaze, type GazeMeasures, type GazeGap } from '../../shared/gaze/summarise';
    import { CameraPreview } from '../camera/CameraPreview';
    import { useCamera } from '../camera/useCamera';
    import { buildReport } from '../report/buildReport';
    import { download } from '../report/download';
    import { BodyLanguage } from '../review/BodyLanguage';
    import { keep } from './cameraRecord';
    interface Props { readonly question: number; readonly isAnswering: boolean; readonly step?: 'asking' | 'reviewing'; readonly words: readonly string[]; readonly times: ReadonlyArray<number>; }
    export function OnDevice({ question, isAnswering, words }: Props): ReactElement {
      const camera = useCamera({ isWanted: true, answering: isAnswering ? question : null, onCounted: (_, counted: GazeMeasures | GazeGap) => { keep({ question, faced: 1 }); describeGaze(counted); } });
      return <><CameraPreview camera={camera} /><BodyLanguage counted="tooLittleSeen" /><button type="button" onClick={() => download(buildReport(words, []))}>Save</button></>;
    }
    export const Light = ({ isOn }: { isOn: boolean }): ReactElement => <p>{isOn ? 'On' : 'Off'}</p>;`,
  'src/screens/Interview.tsx':
    "import { useMutation } from 'convex/react'; import { api } from '../../convex/_generated/api'; import { lines } from '../session/tabRecord'; import { OnDevice } from '../session/OnDevice'; export function Interview() { const end = useMutation(api.retention.end); return <><OnDevice question={1} isAnswering words={lines} times={[]} /><button type=\"button\" onClick={() => void end}>Finish</button></>; }",
  'src/App.tsx':
    "import { Interview } from './screens/Interview'; import { useSession } from './session/useSession'; export function App() { useSession(); return <Interview />; }",
};

describe('the code', () => {
  it('keeps the camera rule', () => {
    for (const path of [
      'src/camera/useCamera.ts',
      ...MEASURES,
      'convex/answers.ts',
      'src/App.tsx',
    ]) {
      expect(PRODUCT.has(path)).toBe(true);
    }

    expect(findBreaches(PRODUCT)).toEqual([]);
  });

  it('names files of the rule that exist, or that unit 13 adds', () => {
    const later = [RECORD, DOOR];

    for (const path of [...CAMERA_FOLDERS, ...CAMERA_FILES, ...MEASURES, DOOR]) {
      expect(existsSync(join('.', path)) || later.includes(path)).toBe(true);
    }
  });
});

describe('files laid out as unit 13 will lay them out', () => {
  it('keep the rule: a screen that sends imports the door, and App imports that screen', () => {
    expect(plant(UNIT_13)).toEqual([]);
  });

  it('break it when the screen goes round the door, or the door sends', () => {
    const screen = `import { list } from '../session/cameraRecord'; ${UNIT_13['src/screens/Interview.tsx']} export const all = list;`;
    expect(plant({ ...UNIT_13, 'src/screens/Interview.tsx': screen })).toContain(
      `src/screens/Interview.tsx ${LEADS}`,
    );
    expect(
      plant({ ...UNIT_13, [DOOR]: `import { useSession } from './useSession'; ${UNIT_13[DOOR]}` }),
    ).toContain(`${DOOR} ${LEADS}`);
    expect(
      plant({
        ...UNIT_13,
        'src/report/download.ts':
          "export const download = (text: string) => navigator.sendBeacon('/x', text);",
      }),
    ).toContain(`${DOOR} ${LEADS}`);
  });
});

describe('a breach that the plan names is caught:', () => {
  it('a camera file that calls fetch', () => {
    expect(plant({ 'src/camera/planted.ts': "void fetch('/x');" })).toEqual([
      `src/camera/planted.ts ${SENDS}`,
    ]);
  });

  it('a screen that imports the measures and a Convex mutation', () => {
    expect(
      plant({
        [SCREEN]: `import type { GazeMeasures } from '../../shared/gaze/summarise'; ${USES_MUTATION}`,
      }),
    ).toEqual([`${SCREEN} ${PACKAGE}`, `${SCREEN} ${LEADS}`]);
  });

  it('the same screen reaching the measures through another file', () => {
    expect(
      plant({
        [HELPER]: "export type { GazeMeasures as Counted } from '../../shared/gaze/summarise';",
        [SCREEN]: `import type { Counted } from '../session/planted'; ${USES_MUTATION}`,
      }),
    ).toEqual([`${SCREEN} ${PACKAGE}`, `${SCREEN} ${LEADS}`]);
  });

  it('the same screen reaching the mutation through another file', () => {
    expect(
      plant({
        [HELPER]: USES_MUTATION,
        [SCREEN]:
          "import type { GazeMeasures } from '../../shared/gaze/summarise'; import { useEnd } from '../session/planted'; export const end = useEnd;",
      }),
    ).toEqual([`${SCREEN} ${LEADS}`]);
  });

  it('a screen that imports the record and sends, where the record imports nothing', () => {
    expect(
      plant({
        [RECORD]: String(UNIT_13[RECORD]),
        [SCREEN]:
          "import { list } from '../session/cameraRecord'; void fetch('/x', { body: String(list()) });",
      }),
    ).toEqual([`${SCREEN} ${SENDS}`]);
  });

  it('a file that is not on the list and uses a measure by name', () => {
    expect(plant({ [HELPER]: 'export const kept = { facedCameraPercent: 60 };' })).toEqual([
      `${HELPER} ${NAMES}`,
    ]);
  });

  it('a file outside src/camera that asks for video', () => {
    expect(
      plant({
        [HELPER]: 'void navigator.mediaDevices.getUserMedia({ audio: true, video: true });',
      }),
    ).toEqual([`${HELPER} ${ASKS}`]);
  });

  it.each([
    ['a function', '{ onDone }: { onDone: () => void }'],
    ['an object', '{ answer }: { answer: { words: string } }'],
  ])('a door that takes %s', (_what, props) => {
    expect(plant({ [DOOR]: `export function OnDevice(${props}) { return null; }` })).toEqual([
      `${DOOR} ${OPEN_DOOR}`,
    ]);
  });
});

describe('a file that touches the camera is caught when it sends by', () => {
  it.each([
    'new XMLHttpRequest();',
    'navigator.sendBeacon(address, text);',
    "new WebSocket('wss://example.com');",
    'new RTCPeerConnection();',
    "new EventSource('/x');",
    "new WebTransport('https://example.com');",
    "window['fetch']('/x');",
    'const { fetch: send } = window;',
    "window['fe' + 'tch']('/x');",
    'globalThis[name](text);',
    "Reflect.get(window, 'fetch');",
    'const picture = new Image();',
    'const picture = <img src={address} />;',
    'const sound = <audio {...given} />;',
    'video.src = address;',
    "video.setAttribute('src', address);",
    'video.setAttribute(name, address);',
    "createElement('img', { src: address });",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is code to search, not a template.
    'const box = <p style={{ backgroundImage: `url(/x?${text})` }} />;',
    "new Worker(new URL('./other.ts', import.meta.url));",
    'document.cookie = text;',
    'console.log(text);',
    'const page = window; page[name](text);',
    'send(globalThis);',
    'const { sendBeacon } = navigator;',
    'navigator.share({ text });',
    "navigator.serviceWorker.register('/x.js');",
    'window.navigator.share({ text });',
    "caches.open('x').then((store) => store.add(address));",
    "new BroadcastChannel('x').postMessage(text);",
    'const picture = <svg><image xlinkHref={address} /></svg>;',
    'form.submit();',
    "new Function('return 1');",
    'eval(text);',
  ])('%s', (code) => {
    expect(plant({ 'src/camera/planted.tsx': code })).toContain(`src/camera/planted.tsx ${SENDS}`);
  });

  it.each([
    "import * as Sentry from '@sentry/react';",
    "import { useMutation } from 'convex/react';",
    "import axios from 'axios';",
    "import { preload } from 'react-dom';",
    "import { request } from 'node:https';",
    "export * from '@sentry/react';",
    "const Sentry = await import('@sentry/react');",
    "const Sentry = require('@sentry/react');",
    "type Client = import('convex/react').ConvexReactClient;",
    "import Sentry = require('@sentry/react');",
  ])('%s', (code) => {
    expect(plant({ 'shared/gaze/planted.ts': code })).toContain(
      `shared/gaze/planted.ts ${PACKAGE}`,
    );
  });

  it.each([
    "import { api } from '../../convex/_generated/api';",
    "import type { Doc } from '../../convex/_generated/dataModel';",
    "import '../session/useSession';",
    "export { useSession } from '../session/useSession.ts';",
    "const session = await import('../session/useSession');",
    "import '/src/session/useSession.ts';",
    "import '../session/useSession?raw';",
  ])('%s', (code) => {
    expect(plant({ 'src/camera/planted.ts': code })).toContain(`src/camera/planted.ts ${LEADS}`);
  });

  it('a file three steps away', () => {
    expect(
      plant({
        'src/one.ts': "export * from './two';",
        'src/two.ts': "export * from './three';",
        'src/three.ts': "export const send = () => fetch('/x');",
        'src/camera/planted.ts': "import { send } from '../one'; send();",
      }),
    ).toEqual([`src/camera/planted.ts ${LEADS}`]);
  });
});

describe('a file that sends is caught when it reaches the camera by', () => {
  it.each([
    "import { useCamera } from '../camera/useCamera';",
    "import type { Camera } from '../camera/useCamera';",
    "export * from '../camera/useCamera';",
    "const camera = await import('../camera/useCamera');",
    "type Camera = import('../camera/useCamera').Camera;",
    "import { BodyLanguage } from '../review/BodyLanguage';",
    "import { classifyGaze } from '../../shared/gaze/classify';",
    "import '../camera/useCamera.js';",
    "const file = new URL('../camera/useCamera.ts', import.meta.url);",
  ])('%s', (code) => {
    expect(plant({ [SCREEN]: `${code} void fetch('/x');` })).toContain(`${SCREEN} ${SENDS}`);
  });

  it('the backend importing the measures', () => {
    expect(
      plant({
        'convex/planted.ts':
          "import type { GazeMeasures } from '../shared/gaze/summarise'; import { mutation } from './_generated/server'; export const keep = mutation;",
      }),
    ).toContain(`convex/planted.ts ${LEADS}`);
  });

  it.each([
    "const files = import.meta.glob('../camera/*.ts');",
    'const file = await import(name);',
    "import { gone } from './gone';",
    "import { camera } from '#camera';",
    "import { measure } from '../../harness/measure';",
    "const meta = import.meta['gl' + 'ob'];",
  ])('an import that cannot be followed: %s', (code) => {
    expect(plant({ [SCREEN]: code })).toEqual([`${SCREEN} ${UNSEEN}`]);
  });
});

describe('a measure used by name is caught in a file that does not touch the camera:', () => {
  it.each([
    'row.lookedAwayTimes;',
    'row.gazeSituation;',
    'row.gazeReminder;',
    'row.gazeRun;',
    'row.earlierLongAway;',
    "row['repeatedAway'];",
    "row['lateDrift'];",
    "row['outOfPicture'];",
    "row['outOfPicturePercent'];",
    'const { facedCameraPercent: value } = row;',
    'const shown = <Row facedCameraPercent={60} />;',
    'interface Row { outOfPicturePercent: number }',
    'interface GazeMeasures { faced: number }',
    "const column = 'faced_camera_percent';",
    'const lastFacedCameraPercent = 60;',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is code to search, not a template.
    'const text = `facedCameraPercent=${value}`;',
  ])('%s', (code) => {
    expect(plant({ [SCREEN]: code })).toContain(`${SCREEN} ${NAMES}`);
  });

  it('in the backend too', () => {
    expect(
      plant({
        'convex/planted.ts':
          "import { v } from 'convex/values'; export const row = { lookedAwayTimes: v.number() };",
      }),
    ).toEqual([`convex/planted.ts ${NAMES}`]);
  });

  it('by every name that the file of the measures declares', () => {
    const names = MEASURES.flatMap((path) => listMeasures(readCode(path, PRODUCT)));

    expect(names).toEqual(
      expect.arrayContaining([
        'GazeMeasures',
        'facedCameraPercent',
        'lookedAwayTimes',
        'outOfPicturePercent',
        'startGazeTally',
        'addGaze',
        'describeGaze',
        'GazeRun',
        'gazeReading',
        'gazeSinceMs',
        'gazeAtMs',
        'earlierLongAway',
        'continueGazeRun',
        'gazeSituation',
        'repeatedAway',
        'lateDrift',
        'outOfPicture',
      ]),
    );
    for (const name of names) {
      expect(plant({ [HELPER]: `export const ${name} = 1;` })).toEqual([`${HELPER} ${NAMES}`]);
    }
  });
});

describe('asking for video outside src/camera is caught:', () => {
  it.each([
    'navigator.mediaDevices.getUserMedia({ video: { width: 640 } });',
    "navigator.mediaDevices.getUserMedia({ 'video': true });",
    'navigator.mediaDevices.getUserMedia({ audio: true, video: wanted });',
    'navigator.mediaDevices.getUserMedia({ audio: true, ...more });',
    "navigator.mediaDevices.getUserMedia({ ['vid' + 'eo']: true });",
    'navigator.mediaDevices.getUserMedia(wanted);',
    "navigator.mediaDevices['getUserMedia'](wanted);",
    'const { getUserMedia } = navigator.mediaDevices;',
    'const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);',
    'navigator.mediaDevices?.getDisplayMedia();',
    'const box = <input type="file" accept="image/*" capture />;',
  ])('%s', (code) => {
    expect(plant({ [HELPER.replace('.ts', '.tsx')]: code })).toEqual([
      `${HELPER.replace('.ts', '.tsx')} ${ASKS}`,
    ]);
  });

  it('while asking for sound alone is let through', () => {
    expect(
      plant({
        [HELPER]:
          'void navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }); void navigator.mediaDevices?.getUserMedia({ audio: true, video: false });',
      }),
    ).toEqual([]);
  });
});

describe('the door', () => {
  it.each([
    'export function OnDevice({ box }: { box: RefObject<HTMLElement> }) { return null; }',
    'export function OnDevice({ words }: { words: string[] }) { return null; }',
    'export function OnDevice({ words }: { words: readonly { text: string }[] }) { return null; }',
    'export function OnDevice({ words }: { words: readonly string[][] }) { return null; }',
    'export function OnDevice({ any }: { any: unknown }) { return null; }',
    'export function OnDevice({ children }: { children: ReactNode }) { return null; }',
    'export function OnDevice({ step }: { step?: string | (() => void) }) { return null; }',
    'export function OnDevice({ done }: { done(): void }) { return null; }',
    'export function OnDevice({ kept }: { kept: Map<string, number> }) { return null; }',
    'export function OnDevice(props: { [name: string]: string }) { return null; }',
    'export function OnDevice(props) { return null; }',
    'export function OnDevice(props: any) { return null; }',
    'export function OnDevice(props: Given) { return null; }',
    'interface Given extends Other { a: string } export function OnDevice(props: Given) { return null; }',
    'type Done = () => void; export function OnDevice({ done }: { done: Done }) { return null; }',
    'export function OnDevice({ a }: { a: string }, ref: string) { return null; }',
    'export function OnDevice<T>({ a }: { a: T }) { return null; }',
    'export function OnDevice({ a }: { a: number }) { return kept[a]; }',
    'export const OnDevice = ({ a }: { a: number }) => kept[a];',
    'export function OnDevice() { if (kept) { return 1; } return null; }',
    'export function OnDevice() { return null; } OnDevice.kept = kept;',
    'export function OnDevice() { return null; } Object.assign(OnDevice, { kept });',
    'export const OnDevice = forwardRef(() => null);',
    'export const OnDevice: FC<Given> = () => null;',
    'export const kept = [];',
    'export let Shown = () => null;',
    'export function readKept() { return 1; }',
    'export class OnDevice {}',
    'export type Kept = number;',
    "export * from './planted';",
    "export { useCamera } from '../camera/useCamera';",
    'const kept = 1; export { kept };',
    'export default { kept: 1 };',
  ])('lets something through with %s', (code) => {
    expect(plant({ [DOOR]: code, [HELPER]: '' })).toContain(`${DOOR} ${OPEN_DOOR}`);
  });

  it.each([
    'export function OnDevice() { return null; }',
    'export default function OnDevice({ a }: { a: string }) { return null; }',
    'type Step = "asking" | "answering"; export function OnDevice({ a, b }: Readonly<{ a: Step; b?: number | undefined }>) { return null; }',
    'export function OnDevice({ a }: { readonly a: readonly [string, number] }) { return null; }',
    'export function OnDevice({ a }: { a: ReadonlyArray<string | boolean> }) { return a.length > 0 ? <p>{a.map((one) => { return String(one); })}</p> : null; }',
  ])('is kept shut by %s', (code) => {
    expect(plant({ [DOOR]: code })).toEqual([]);
  });

  it('is one file: another that touches the camera is not a door', () => {
    expect(
      plant({
        'src/session/OtherDoor.tsx': "export { CameraPreview } from '../camera/CameraPreview';",
        [SCREEN]: "import { CameraPreview } from '../session/OtherDoor'; void fetch('/x');",
      }),
    ).toEqual([`${SCREEN} ${SENDS}`]);
  });
});

describe('the search', () => {
  it('says on which line a breach is, and refuses code it cannot read', () => {
    expect(findBreaches(new Map([['src/camera/a.ts', "const one = 1;\n\nfetch('/x');"]]))).toEqual([
      `src/camera/a.ts:3 ${SENDS}`,
    ]);
    expect(() => findBreaches(new Map([['src/a.ts', 'const = ;']]))).toThrow('src/a.ts');
  });

  it('leaves alone a file that sends and one that touches the camera, side by side', () => {
    expect(
      plant({
        [HELPER]: "export const send = (text: string) => fetch('/x', { body: text });",
        'src/camera/planted.tsx':
          'export const Shown = () => <video src="/still.mp4" muted />; const STILL = \'/a.png\'; export const Still = () => <img src={STILL} alt="" />; export const show = (video: HTMLVideoElement, stream: MediaStream) => { video.srcObject = stream; };',
      }),
    ).toEqual([]);
  });
});
