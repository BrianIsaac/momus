import { type RedactOptions, redact } from '../redact/redact.ts';

const NAME_MARK = '[name]';
const CONTACT_MARK = '[contact]';

/** How many lines with words in them the head of a résumé has at most. */
const HEAD_LINES = 8;
/** What a résumé may be called above the name. */
const TITLE = /^\W*(?:curriculum vitae|c\.?v\.?|r[eé]sum[eé])\W*$/iu;
/** The heading of the first part after the head. */
const HEADING =
  /^\W*(?:(?:professional|work|career|personal|key|core|technical|relevant|executive) )?(?:summary|profile|objective|statement|about(?: me)?|experience|employment(?: history)?|history|education|skills|projects|achievements|highlights|competencies)\W*$/iu;
/** What parts one detail from the next on a line. It is kept. */
const BETWEEN = /([|\u2022\u00b7\u25cf\u25aa\u25e6\u2219;\t]|\s{2,})/u;

const WORD = "[\\p{Lu}\\p{Lo}][\\p{L}\\p{M}'\u2019-]*\\.?";
const SMALL = '(?:(?:van|von|der|den|de|da|del|dos|la|bin|binte|al|el|[sd]/o) )*';
/** Two words or more with capitals at the start of a line, up to its end or a mark. */
const NAME = new RegExp(
  `^(\\s*(?:[Nn]ame\\s*:\\s*)?)(${WORD}(?: ${SMALL}${WORD}){1,4})` +
    '(?=\\s*(?:$|[,(|\u2022\u00b7\u2013\u2014;]|-\\s)|\\t|\\s{2})',
  'u',
);
/** Words of a job, of a heading or of a firm. A first line with one of them is not read as a name. */
const NOT_NAME = new RegExp(
  `(?<!\\p{L})(?:${[
    'about|academic|accountant|administrator|advis[eo]r|analyst|architect|artist|assistant|associate|bank',
    'business|careers?|chef|chief|coach|company|confidential|consultant|contact|coordinator|customer|cv',
    'data|details|design(?:er)?|developer|digital|director|driver|editor|education|engineer(?:ing)?',
    'executive|experience|finance|founder|full|graduate|group|head|human|information|inc|intern|junior',
    'lawyer|lead(?:er)?|limited|llc|ltd|machine|manager|marketing|nurse|officer|operations|owner|partner',
    'personal|pharmacist|physician|planner|president|principal|producer|product|profile|professional',
    'professor|program(?:me)?|project|recruiter|registered|representative|researcher|resources|r[eé]sum[eé]',
    'sales|school|scientist|secretary|senior|software|solutions|specialist|staff|stack|student|summary',
    'supervisor|support|teacher|technical|technician|technology|trainer|university|vitae|writer',
  ].join('|')})(?!\\p{L})`,
  'iu',
);

/** Services on which a person has a page. What follows the label is the name of that page. */
const ACCOUNT =
  'linked ?in|git ?hub|git ?lab|bitbucket|twitter|instagram|facebook|telegram|skype|we ?chat|whatsapp|' +
  'discord|medium|behance|dribbble|kaggle|stack ?overflow|mastodon|bluesky|youtube|orcid';
/** As in "LinkedIn: jane-example". One word alone, or a sentence after a label would lose its first. */
const LABELLED_ACCOUNT = new RegExp(
  `^(\\s*(?:${ACCOUNT})(?: (?:profile|id|handle))?\\s*[:\uff1a]\\s*)\\S+(?=\\s*$)`,
  'iu',
);
/** As in "GitHub janeex", in the head alone. "GitHub Actions" has a capital, so it is a tool. */
const NAMED_ACCOUNT = new RegExp(`^(\\s*(?:${ACCOUNT})\\s+)(\\S+)(?=\\s*$)`, 'iu');
const ACCOUNT_NAME = /^[\p{Ll}\p{N}[]\S*$/u;
const LABELLED_SITE =
  /^(\s*(?:(?:personal )?(?:web ?)?site|portfolio|web|home ?page|blog|url)\s*[:\uff1a]\s*)(\S+)(?=\s*$)/iu;
/** As in "Address: 7 Rue des Lilas, 75011 Paris". */
const LABELLED_ADDRESS =
  /^(\s*(?:(?:home|postal|mailing|residential|current|permanent) )?address\s*[:\uff1a]\s*)\S.*?(?=\s*$)/iu;

/** A web address without a scheme, whatever it ends in. Some endings are of software and of files. */
const SITE =
  /^(?:[\p{L}\p{N}-]{2,63}\.)+(?!(?:js|ts|jsx|tsx|py|net|md|pdf|docx?|txt)$)[a-z]{2,24}(?:\/\S*)?$/u;
/** As in "@janeex" and "in/jane-example", of which redaction may have marked a part. */
const HANDLE = /^(?:@[\p{L}\p{N}_.-]{2,}|\/?in\/[\p{L}\p{N}[\]-]{3,}\/?)$/u;
/** The signs of a postal address in one detail of the head. */
const POSTAL: readonly RegExp[] = [
  // A postcode of five or six digits, or one of four before a town that is no year.
  /(?<!\p{N})(?:\d{5,6}(?!\p{N})|(?!(?:19|20)\d\d)\d{4} \p{Lu})/u,
  /^\s*\d{1,4}\p{L}?,? (?!(?:Years?|Yrs?|Months?)(?!\p{L}))\p{Lu}/u,
  /^\s*\p{Lu}[\p{L}\p{M}'\u2019. -]* \d{1,4}\p{L}?, \S/u,
  /^\s*(?:flat|apartment|apt|unit|block|blk|suite)\s.*\d/iu,
];

/**
 * Removes names and contact details from a résumé: all that `redact` finds, and what it leaves of the
 * details that stand at the head of every résumé.
 *
 * Those are the name on the first line, which `redact` finds only by a list of first names and never
 * in capitals; the name of a page on LinkedIn and the like, written without its address; a site of
 * the person's own, whatever it ends in; and a postal address in a form that `redact` does not know.
 * Away from the head such a word can be a tool, a firm or a figure, so there it needs a label.
 *
 * A name that is not on the first line stays when `redact` does not know it, and so do a town, a date
 * of birth and a nationality. Doing it twice changes nothing more.
 *
 * @param text - The résumé.
 * @param options - What else is known.
 */
export function redactResume(text: string, options: RedactOptions = {}): string {
  const lines = redact(text, options).split('\n');
  const head = findHead(lines);
  const cleared = lines.map((line, index) =>
    line
      .split(BETWEEN)
      .map((detail) => clearDetail(detail, index < head.end))
      .join(''),
  );
  const name = readName(lines[head.start] ?? '');
  if (name !== null) {
    cleared[head.start] = (lines[head.start] ?? '').replace(NAME, `$1${NAME_MARK}`);
  }
  const whole = cleared.join('\n');
  // What a mark stands beside can show that it is a name too.
  return redact(name === null ? whole : takeOut(whole, name), options);
}

/**
 * Finds the head of a résumé: its lines up to the first heading, and no more than a few.
 *
 * @param lines - The résumé.
 * @returns The first line with words in it that is no title, and the line after the last of the head.
 */
function findHead(lines: readonly string[]): { readonly start: number; readonly end: number } {
  const drawn = lines.flatMap((line, index) =>
    /\S/.test(line) && !TITLE.test(line) ? [index] : [],
  );
  const start = drawn[0] ?? 0;
  const heading = drawn.find((index) => HEADING.test(lines[index] ?? ''));
  const end = Math.min(heading ?? lines.length, (drawn[HEAD_LINES - 1] ?? lines.length) + 1);
  return { start, end };
}

/**
 * Reads the name on the first line of a résumé.
 *
 * @param line - The line.
 * @returns The name, or null when the line does not read as one.
 */
function readName(line: string): string | null {
  const name = NAME.exec(line)?.[2];
  return name === undefined || NOT_NAME.test(name) ? null : name;
}

/**
 * Takes a whole name out of a text, as at the top of a second page. A part of it stays, because it
 * can be a word.
 *
 * @param text - The text.
 * @param name - The name, which holds letters, blanks and the marks of a name.
 */
function takeOut(text: string, name: string): string {
  const pattern = name
    .split(' ')
    .map((word) => word.replaceAll('.', '\\.'))
    .join('\\s+');
  return text.replace(new RegExp(`(?<!\\p{L})${pattern}(?!\\p{L})`, 'giu'), NAME_MARK);
}

/**
 * Takes the contact details out of one detail of a line.
 *
 * @param detail - What stands between two marks.
 * @param isHead - Whether the line is in the head.
 */
function clearDetail(detail: string, isHead: boolean): string {
  if (LABELLED_ADDRESS.test(detail)) {
    return detail.replace(LABELLED_ADDRESS, `$1${CONTACT_MARK}`);
  }
  if (isHead && POSTAL.some((sign) => sign.test(detail))) {
    return detail.replace(/\S(?:.*\S)?/u, CONTACT_MARK);
  }
  return detail
    .split(/(,\s+)/)
    .map((part) => clearPart(part, isHead))
    .join('');
}

/**
 * Takes a page or a site of the person out of a part of a detail.
 *
 * @param part - What stands between two commas.
 * @param isHead - Whether the line is in the head.
 */
function clearPart(part: string, isHead: boolean): string {
  const labelled = part
    .replace(LABELLED_ACCOUNT, `$1${CONTACT_MARK}`)
    .replace(LABELLED_SITE, (whole, label: string, site: string) =>
      SITE.test(site) ? label + CONTACT_MARK : whole,
    );
  if (!isHead) {
    return labelled;
  }
  return labelled
    .replace(NAMED_ACCOUNT, (whole, label: string, page: string) =>
      ACCOUNT_NAME.test(page) ? label + CONTACT_MARK : whole,
    )
    .replace(/[^\s()]+/g, (word) => (SITE.test(word) || HANDLE.test(word) ? CONTACT_MARK : word));
}
