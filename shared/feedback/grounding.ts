import { redact } from '../redact/redact.ts';

/** Where a sentence of the better answer can come from. */
export type SourceName = 'answer' | 'notes' | 'resume';

/** A sentence of the better answer, as it is shown. A `gap` holds nothing but what is missing. */
export interface GroundedSentence {
  readonly text: string;
  readonly source: SourceName | 'gap';
}

/** A number, a date or a name in a text that its sources do not hold. */
export interface Invention {
  readonly start: number;
  readonly end: number;
  /** The gap that takes its place. */
  readonly gap: string;
}

/** One source, read once. */
export interface Source {
  readonly text: string;
  readonly facts: readonly Fact[];
  readonly tokens: readonly Token[];
}

/** The answer, the notes and the résumé, each read once. One that was not given is empty. */
export type Sources = Readonly<Record<SourceName, Source>>;

/** The texts the sources are read from. */
export interface Given {
  readonly answer: string;
  readonly notes: string;
  readonly resume?: string;
}

/** Every source, in the order in which another is looked for when the named one does not hold a fact. */
const SOURCE_NAMES: readonly SourceName[] = ['answer', 'notes', 'resume'];

/** What stands for a gap whose own words cannot be shown. */
export const PLAIN_GAP = '[what is missing here?]';

const GAPS = {
  time: '[how long?]',
  amount: '[how much?]',
  change: '[by how much?]',
  count: '[how many?]',
  place: '[which one?]',
  date: '[when?]',
  name: '[who or what?]',
  owner: '[whose?]',
  currency: '[which currency?]',
} as const;

/** The longest question in a gap, in characters. */
const MAX_GAP_LENGTH = 80;
const MARK = /^\[(?:name|contact)\]$/i;
/** A gap asks, or it could tell. */
const ASKS =
  /^(?:(?:by|in|on|at|for|from|to|with|of) )?(?:how|what|when|where|who|whom|whose|which|why)\b.*\?$/i;
const BRACKETS = /\[[^[\]]*\]/g;
/** Characters nobody can see. They can hide a number or a name from every check here. */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

const DIGIT_WORDS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
  'sixteen seventeen eighteen nineteen';
const TEN_WORDS = 'twenty thirty forty fifty sixty seventy eighty ninety';
const UNITS = number(DIGIT_WORDS, (index) => index);
const TENS = number(TEN_WORDS, (index) => (index + 2) * 10);
const SCALES = new Map([
  ['thousand', 1e3],
  ['million', 1e6],
  ['billion', 1e9],
]);
/** What a letter after a figure multiplies it by. */
const SUFFIXES = new Map<string, number>([
  ...(['k', 'K'] as const).map((letter) => [letter, 1e3] as const),
  ...(['m', 'M', 'mn'] as const).map((letter) => [letter, 1e6] as const),
  ...(['b', 'B', 'bn'] as const).map((letter) => [letter, 1e9] as const),
]);
/** Places in a row. "First" and "second" are left out of a better answer's checks: see `isSure`. */
const PLACES = new Map([
  ...number(
    'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth ' +
      'thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth',
    (index) => index,
  ),
  ...number(
    'twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth hundredth',
    (index) => (index + 2) * 10,
  ),
]);

/** Words that say how much and are no number by themselves, by what they are compared as. */
const SHARES = listed({
  half: 'half halves halve halved halving',
  quarter: 'quarter quarters quartered',
  double: 'double doubles doubled doubling',
  triple: 'triple triples tripled tripling treble trebled',
  quadruple: 'quadruple quadrupled quadrupling',
  couple: 'couple',
  tens: 'tens',
  dozens: 'dozens',
  hundreds: 'hundreds',
  thousands: 'thousands',
  millions: 'millions',
  billions: 'billions',
});
const MANY = new Set(['tens', 'dozens', 'hundreds', 'thousands', 'millions', 'billions', 'couple']);
/** The shares that are said as something done. */
const CHANGES = /(?:ed|ing|ve|les)$/;

/** What is done twice for care and is no multiple, as in "double-checked". */
const DONE_TWICE = /^(?:check|click|book)/;

/** Units of time, each by what it is compared as. "Month" and "months" are one. */
const TIMES = listed({
  second: 'second seconds sec secs s',
  ms: 'ms millisecond milliseconds',
  minute: 'minute minutes min mins',
  hour: 'hour hours hr hrs h',
  day: 'day days',
  week: 'week weeks wk wks',
  fortnight: 'fortnight fortnights',
  month: 'month months mth mths',
  year: 'year years yr yrs',
  decade: 'decade decades',
});
/** Units of an amount. */
const AMOUNTS = listed({
  percent: 'percent percentage pct pc',
  p: 'pence penny',
  cent: 'cents cent',
  times: 'times time fold x',
  kb: 'kb',
  mb: 'mb',
  gb: 'gb',
  tb: 'tb',
  km: 'km kilometre kilometres',
  mile: 'mile miles',
  kg: 'kg kilo kilos',
});
/**
 * Currencies, by their names and codes. One of a country has the country before it, as `readMoney`
 * puts it. Codes that are more often something else are left out, such as "PHP" and "CAD".
 */
const CURRENCIES = listed({
  '£': 'pound pounds gbp quid sterling',
  $: 'dollar dollars bucks',
  'american $': 'usd',
  'singaporean $': 'sgd',
  'australian $': 'aud',
  'zealand $': 'nzd',
  'kong $': 'hkd',
  'taiwanese $': 'twd ntd',
  '€': 'euro euros eur',
  yen: 'yen jpy',
  yuan: 'yuan renminbi rmb cny',
  '₹': 'rupee rupees rs',
  'indian ₹': 'inr',
  '₩': 'won krw',
  '฿': 'baht thb',
  '₱': 'peso pesos',
  'mexican ₱': 'mxn',
  '₽': 'rouble roubles ruble rubles',
  '₺': 'lira liras lire',
  '₪': 'shekel shekels ils nis',
  '₫': 'dong vnd',
  '₦': 'naira ngn',
  '₵': 'cedi cedis ghs',
  '₴': 'hryvnia hryvnias uah',
  '₿': 'bitcoin bitcoins btc',
  '৳': 'taka bdt',
  franc: 'franc francs',
  'swiss franc': 'chf',
  kr: 'kr',
  krona: 'krona kronor',
  'swedish krona': 'sek',
  krone: 'krone kroner',
  'norwegian krone': 'nok',
  'danish krone': 'dkk',
  koruna: 'koruna korunas czk',
  zloty: 'zloty zlotys złoty złotych zł pln',
  forint: 'forint forints huf',
  leu: 'leu lei',
  ringgit: 'ringgit ringgits rm myr',
  rupiah: 'rupiah rupiahs rp idr',
  rand: 'rand rands zar',
  shilling: 'shilling shillings',
  'kenyan shilling': 'kes',
  dirham: 'dirham dirhams',
  'emirati dirham': 'aed',
  riyal: 'riyal riyals rial rials',
  'saudi riyal': 'sar',
  'qatari riyal': 'qar',
  dinar: 'dinar dinars',
  real: 'reais brl',
});
/** Codes of currencies, which are read before an amount as well, and against it, as in "RM40". */
const CODES = words(`
  gbp usd sgd aud nzd hkd twd ntd eur jpy rmb cny rs inr krw thb mxn ils nis vnd ngn ghs uah btc bdt
  chf sek nok dkk czk pln huf rm myr rp idr zar kes aed sar qar brl
`);
/** Names of currencies that are also words. They need an amount beside them. */
const DOUBTFUL_CURRENCIES = words('won sterling real');
/** What tells the dollars, pounds or francs of one country from those of another. */
const COUNTRIES = listed({
  american: 'us usa',
  singaporean: 's sg singapore',
  australian: 'a au',
  canadian: 'c ca',
  zealand: 'nz',
  kong: 'hk',
  taiwanese: 'nt taiwan',
  ...Object.fromEntries(
    (
      'jamaican egyptian lebanese syrian sudanese swiss swedish norwegian danish icelandic czech ' +
      'indian pakistani nepalese nepali lankan mauritian mexican philippine filipino argentine ' +
      'argentinian chilean colombian uruguayan turkish kenyan ugandan tanzanian emirati moroccan ' +
      'saudi qatari omani iranian kuwaiti jordanian bahraini iraqi serbian tunisian algerian'
    )
      .split(' ')
      .map((name) => [name, name]),
  ),
});
/** What is counted and does not end in "s", and the halves of a day. */
const COUNTED = listed({
  people: 'people person persons',
  men: 'men man',
  women: 'women woman',
  children: 'children child',
  staff: 'staff',
  am: 'am',
  pm: 'pm',
});
const KNOWN_UNITS = new Map([...TIMES, ...AMOUNTS, ...COUNTED]);

/** Words that end the search for what a number counts. */
const STOPS = words(`
  and or but nor so to from of in on at by for with without as than that which who whom when where while
  because if then until after before since out up down off over under into onto through per each every
  the a an my our his her its their your this these those is are was were be been being had has have did
  do does will would can could should may might must i we he she they it you me us him them not no later
  ago across between about around all both only just also still again
`);

const MONTHS = listed({
  1: 'january jan',
  2: 'february feb',
  3: 'march mar',
  4: 'april apr',
  5: 'may',
  6: 'june jun',
  7: 'july jul',
  8: 'august aug',
  9: 'september sept sep',
  10: 'october oct',
  11: 'november nov',
  12: 'december dec',
});
/** Months that are also words, or parts of them. Without a capital they need a sign beside them. */
const DOUBTFUL_MONTHS = words('march may mar jan jun dec sep oct nov');
const BEFORE_DATE = words(`
  in since by until till during from before after of last past previous this next following early late mid
  year around circa and to
`);
/** Before a figure such as 2021 these make it a year, whatever follows. */
const BEFORE_YEAR = words('in since until during year');
const WEEKDAYS = listed({
  monday: 'monday mondays',
  tuesday: 'tuesday tuesdays',
  wednesday: 'wednesday wednesdays',
  thursday: 'thursday thursdays',
  friday: 'friday fridays',
  saturday: 'saturday saturdays',
  sunday: 'sunday sundays',
});
const SEASONS = listed({
  summer: 'summer summers',
  autumn: 'autumn autumns',
  winter: 'winter winters',
  spring: 'spring springs',
  fall: 'fall',
});
/** Seasons that are also words. They need "last", "in the" and the like before them, or a year after. */
const DOUBTFUL_SEASONS = words('spring springs fall');
/** Days, times of day and decades that are said in one word. */
const MOMENTS = words(`
  yesterday tomorrow tonight noon midday midnight
  noughties twenties thirties forties fifties sixties seventies eighties nineties
`);
/** What turns a word such as "week" into a date, by what it is compared as. */
const NEARBY = listed({
  last: 'last past previous',
  this: 'this',
  that: 'that',
  same: 'same',
  next: 'next following',
});
const PERIODS = listed({
  day: 'day',
  week: 'week',
  weekend: 'weekend',
  month: 'month',
  quarter: 'quarter',
  year: 'year',
  decade: 'decade',
  morning: 'morning',
  afternoon: 'afternoon',
  evening: 'evening',
  night: 'night',
});

/**
 * Words that open a sentence with a capital and are no name. Any other word there has to be in the
 * source, in some form. Inside a sentence the same words count only as the source writes them, or
 * "IT" would pass for "it".
 */
const ORDINARY = words(`
  a about above according across actually additionally after afterwards again against all almost along
  already also alternatively although always am among an and another any anybody anyone anything anyway
  apart are around as aside asking at away back because been before beforehand behind being below besides
  best better between beyond both briefly building but by calling can cannot certainly changing checking
  clear clearly could currently despite did didn do does doesn doing don done down due during each earlier
  early either else equally especially even eventually every everybody everyone everything exactly except
  few fewer finally finding first firstly fixing following for fortunately from further furthermore getting
  give given giving go going good great had hadn half has hasn have haven having he hence her here his how
  however i if immediately in including indeed initially inside instead into is isn it its itself just
  keeping knowing last lastly late later leading learning less let like likewise listening little looking
  luckily mainly making many maybe me meanwhile might moreover more most mostly much must my myself naming
  nearly neither never nevertheless next no nobody none nor not nothing now of off often ok okay on once one only
  onto or originally other others otherwise our ours out outside over overall part particularly perhaps
  personally please previously putting quickly quite rather really right same say saying see second secondly
  seeing separately several she should showing similarly simply since so some somebody someone something
  sometimes soon specifically start starting still straight such suddenly sure taking talking telling than
  thankfully that the their them themselves then there thereafter therefore these they thing things think
  thinking third this those though through throughout to today together too towards trying two ultimately
  under understanding unfortunately unless unlike until up upon us using usually very was wasn we well went
  were weren what whatever when whenever where whereas wherever whether which while who whoever whole whom
  whose why with within without won working would wouldn writing yes yet you your yours
`);

/** Words after which a plain word such as "ship" is a verb. After "a" or "the" it can be a thing. */
const BEFORE_VERB = words(`
  i we you they he she it who to can could will would shall should may might must do does did don't
  doesn't didn't can't couldn't won't wouldn't never always
`);
/** Words of `ORDINARY` that are also verbs whose other forms are not on it. */
const ORDINARY_VERBS = words('back clear let like please start');
/** Words that can stand where a verb does, as in "to hard code" and "painted it brown", and are none. */
const NO_VERBS = words(`
  him home big black blue bold brave brief bright broad brown cheap cold dark deep fair fast full gold great
  green grey hard harsh high hot huge keen kind large late long loud low mad mild new nice odd old pale
  pink plain poor proud pure purple quick rare raw real red rich sad safe sharp short sick silver small
  soft sole sour strange strong sweet swift tall thick tight tiny tough vast weak white wide wild wise
  wrong young
`);
/**
 * Words after which "it" and "you" are followed by a verb, as in "when it ships" and "made it scale".
 * After any other word they are what something was done to, as in "sent it home".
 */
const BEFORE_DOER = words(`
  and or but so nor yet because since as if unless until when whenever while where wherever before after
  once than then though although whether that which what who how why now also still today soon
  make makes made making let lets letting help helps helped helping see sees saw watch watched
  think thought say says said know knew hope believe
`);

/** A piece of a text: a word, a figure, a date in figures, a time of day, or a pair of brackets. */
export interface Token {
  readonly kind: 'word' | 'figure' | 'date' | 'clock' | 'bracket';
  readonly text: string;
  /** The text in small letters. */
  readonly low: string;
  readonly start: number;
  readonly end: number;
  /** What stands between it and the token before it. */
  readonly between: string;
  /** Whether a sentence starts here, which gives any word a capital. */
  readonly opens: boolean;
}

/** A date, as far as it is said. */
interface When {
  readonly year?: number;
  readonly month?: number;
  readonly day?: number;
  /** "Last", "next" and the like. */
  readonly nearby?: string;
  /** A day of the week, a season, a time of day in figures, or a period such as "week". */
  readonly part?: string;
}

/** What was read of a number or a date, and where it stands. */
type Fact = {
  readonly start: number;
  readonly end: number;
  readonly gap: string;
  /** False for "one", "first" and "second", which mostly count nothing. Only a source keeps them. */
  readonly isSure: boolean;
} & (
  | {
      readonly kind: 'count';
      readonly value: number;
      /** Everything that can be what it counts. */
      readonly units: readonly string[];
      /** Where the first of them ends, or the number itself. */
      readonly unitEnd: number;
    }
  | { readonly kind: 'place'; readonly value: number }
  | { readonly kind: 'share'; readonly share: string }
  /** A currency that is named apart from an amount, by all it can be. */
  | { readonly kind: 'currency'; readonly units: readonly string[] }
  /** One date. In figures its day and month can be read both ways round. */
  | { readonly kind: 'date'; readonly readings: readonly When[] }
);

/** The currency of an amount, and where the amount starts and ends with it. */
interface Money {
  readonly units: readonly string[];
  readonly start: number;
  readonly end: number;
}

/** A number as it is written, before it is known what it counts. */
interface Phrase {
  readonly kind: 'count' | 'place';
  readonly value: number;
  /** The first token of it, and the first after it. */
  readonly from: number;
  readonly to: number;
  /** A unit written against it, as in "40ms". */
  readonly unit: string | null;
  /** The sign or the code of a currency beside it. */
  readonly money: Money | null;
  /** Whether it can be the year of a date by how it is written. */
  readonly isYear: boolean;
  readonly isSure: boolean;
}

const TOKEN = new RegExp(
  [
    '(?<bracket>\\[[^\\[\\]]*\\])',
    '(?<date>\\d{4}-\\d{1,2}-\\d{1,2}(?!\\d)|\\d{1,2}(?<mark>[./-])\\d{1,2}\\k<mark>(?:\\d{4}|\\d{2})(?!\\d)|\\d{1,2}/(?:19|20)\\d{2}(?!\\d))',
    '(?<clock>\\d{1,2}:\\d{2}(?!\\d)|\\d{1,2}\\.\\d{2}(?= ?[ap]m\\b))',
    `(?<![\\p{L}\\p{N}])(?:Rs|${[...CODES].join('|').toUpperCase()})(?=\\d)`,
    '(?<figure>\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:st|nd|rd|th|k|K|m|M|mn|b|B|bn|x|X|s|ms|h|hrs?|mins?|secs?|am|pm|[kKmMgGtT][bB]|km|kg)?(?![\\p{L}\\p{N}]))',
    '[\\p{L}\\p{N}][\\p{L}\\p{N}-]+(?:\\.\\p{L}[\\p{L}\\p{N}-]+)+(?:/[^\\s\\[\\]]*[\\p{L}\\p{N}])?',
    "[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}]*(?:['\u2019.&@_][\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}]*)*[+#]*",
  ].join('|'),
  'gu',
);
/** What stands before the first word of a sentence, of a quotation or of an aside. */
const OPENING =
  /[.!?:\u2026\n"\p{Pi}\u201a\u201e\u00bb\u203a\u2033\u3008\u300a\u300c\u300e\u301d\u27e8\u27ea\u2e42\u275b\u275d`<(]|(?:^|\s)['\u2013\u2014-]\s?/u;
/** Nothing but room or a hyphen between two words, so that they can belong together. */
const CLOSE = /^[\s\u2010\u2011-]*$/;

/**
 * Reads the answer, the notes and the résumé, to look things up in them.
 *
 * @param given - All that there is of them, with names and contact details removed.
 */
export function readSources({ answer, notes, resume = '' }: Given): Sources {
  const read = (written: string): Source => {
    const text = tidy(written);
    const tokens = tokenise(text);
    return { text, tokens, facts: readFacts(text, tokens) };
  };
  return { answer: read(answer), notes: read(notes), resume: read(resume) };
}

/**
 * Finds what a text says and none of the given sources does: numbers, dates and names with a capital.
 *
 * It knows no other kind of claim. "It was a great success" passes, whoever says it.
 *
 * @param text - What the model wrote.
 * @param sources - The sources any one of which is enough.
 * @returns The inventions from first to last, none over another.
 */
export function findInventions(text: string, sources: readonly Source[]): Invention[] {
  const tokens = tokenise(text);
  const facts = readFacts(text, tokens);
  const names = readNames(tokens, facts).filter(
    (name) => !sources.some((source) => holdsName(source, name)),
  );
  const found = [
    ...names,
    ...facts.filter((fact) => fact.isSure && !sources.some((source) => holds(source, fact))),
  ].sort((a, b) => a.start - b.start || b.end - a.end);
  const apart: Invention[] = [];
  for (const { start, end, gap } of found) {
    const last = apart.at(-1);
    if (last && start < last.end) {
      apart[apart.length - 1] = { ...last, end: Math.max(end, last.end) };
    } else {
      apart.push({ start, end, gap });
    }
  }
  return apart;
}

/**
 * Makes a sentence of the better answer safe to show: what it names that its source does not hold
 * becomes a gap.
 *
 * The sentence keeps the source it names, unless only another one holds every number, date and name in
 * it. Then it names that one.
 *
 * @param written - What the model wrote.
 * @param named - The source the model gave for it.
 * @param sources - The answer, the notes and the résumé.
 * @returns The sentence, or null when nothing of it can be shown.
 */
export function groundSentence(
  written: string,
  named: SourceName,
  sources: Sources,
): GroundedSentence | null {
  if (sources[named].tokens.length === 0) {
    return null;
  }
  const text = groundBrackets(tidy(written), sources);
  const inventions = findInventions(text, [sources[named]]);
  const other =
    inventions.length > 0
      ? SOURCE_NAMES.find(
          (name) => name !== named && findInventions(text, [sources[name]]).length === 0,
        )
      : undefined;
  const shown = joinGaps(redactAgain(fill(text, other ? [] : inventions), sources));
  if (!/[\p{L}\p{N}]/u.test(shown)) {
    return null;
  }
  const isGap = !/[\p{L}\p{N}]/u.test(
    shown.replace(BRACKETS, (found) => (MARK.test(found) ? 'x' : '')),
  );
  return { text: shown, source: isGap ? 'gap' : (other ?? named) };
}

/**
 * Makes a sentence that only asks for something safe to show. Nothing but the question is kept.
 *
 * @param written - What the model wrote, with the question in brackets or as all of it.
 * @param sources - The answer, the notes and the résumé.
 * @returns The gap, or null when nothing is asked.
 */
export function groundGap(written: string, sources: Sources): GroundedSentence | null {
  const text = tidy(written);
  const asked = (text.match(BRACKETS) ?? []).find((found) => !MARK.test(found));
  const question = asked ?? (ASKS.test(text) ? `[${text.replace(/[[\]]/g, '')}]` : null);
  return question === null ? null : { text: groundBrackets(question, sources), source: 'gap' };
}

/**
 * Tells whether a text is left as it is by redaction, by the check for inventions and by the rule
 * for brackets.
 *
 * @param written - What the model wrote.
 * @param sources - The answer, the notes and the résumé.
 */
export function isGrounded(written: string, sources: Sources): boolean {
  const text = tidy(written);
  return (
    (text.match(BRACKETS) ?? []).every((found) => MARK.test(found)) &&
    !/[[\]]/.test(text.replace(BRACKETS, '')) &&
    findInventions(text, Object.values(sources)).length === 0 &&
    redact(text) === text
  );
}

/**
 * Brings a text into one form, without characters nobody can see and on one line. A source keeps its
 * line ends.
 *
 * @param text - Any text.
 */
export function tidy(text: string): string {
  return (
    text
      .replace(/(\d) ?\u00bd/g, '$1.5')
      .replace(/\u00bd/g, 'half')
      // The next step would make it a space and an accent.
      .replace(/\u00b4/g, "'")
      .normalize('NFKC')
      .replace(UNSEEN, '')
      .replace(/[^\S\n]+/g, ' ')
      .trim()
  );
}

/**
 * Looks at every pair of brackets in a text. A mark of the redaction stays. A question stays when it
 * says nothing that no source says. Anything else becomes a plain gap, and a bracket without its
 * other half is taken out.
 *
 * @param text - What the model wrote.
 * @param sources - The answer, the notes and the résumé.
 */
function groundBrackets(text: string, sources: Sources): string {
  let shown = '';
  let at = 0;
  for (const { 0: found, index } of text.matchAll(BRACKETS)) {
    shown += text.slice(at, index).replace(/[[\]]/g, '');
    shown += MARK.test(found) ? found.toLowerCase() : groundQuestion(found.slice(1, -1), sources);
    at = index + found.length;
  }
  return shown + text.slice(at).replace(/[[\]]/g, '');
}

/**
 * Keeps the question of a gap, or puts the plain one in its place.
 *
 * @param written - What stood in the brackets.
 * @param sources - The answer, the notes and the résumé.
 */
function groundQuestion(written: string, sources: Sources): string {
  const question = written.replace(/\s+/g, ' ').trim();
  const isSafe =
    question.length <= MAX_GAP_LENGTH &&
    ASKS.test(question) &&
    findInventions(question, Object.values(sources)).length === 0 &&
    redact(question) === question;
  return isSafe ? `[${question}]` : PLAIN_GAP;
}

/**
 * Puts gaps in the place of inventions.
 *
 * @param text - What the model wrote.
 * @param inventions - What to replace, from first to last.
 */
function fill(text: string, inventions: readonly Invention[]): string {
  let shown = '';
  let at = 0;
  for (const { start, end, gap } of inventions) {
    shown += text.slice(at, start) + gap;
    at = end;
  }
  return shown + text.slice(at);
}

/**
 * Redacts a sentence of the model as if a person had written it, for a name in small letters is not
 * found otherwise. A mark is left only when a source has it too. Without one the model made the name
 * up, and it is a gap.
 *
 * @param text - The sentence, with its gaps.
 * @param sources - The answer, the notes and the résumé.
 */
function redactAgain(text: string, sources: Sources): string {
  const redacted = redact(text);
  if (redacted === text) {
    return text;
  }
  return redacted.replace(/\[(?:name|contact)\]/g, (mark) =>
    Object.values(sources).some((source) => source.text.includes(mark)) || text.includes(mark)
      ? mark
      : mark === '[name]'
        ? GAPS.name
        : PLAIN_GAP,
  );
}

/**
 * Leaves one of several gaps that stand side by side, and one of a range whose ends are both gaps.
 *
 * @param text - The sentence, with its gaps.
 */
function joinGaps(text: string): string {
  return text
    .replace(/(\[[^[\]]*\?\])(?:[\s,-]*\[[^[\]]*\?\])+/g, '$1')
    .replace(/(\[[^[\]]*\?\])(?: (?:to|or) \1)+/g, '$1');
}

/**
 * Cuts a text into tokens.
 *
 * @param text - The text, tidied.
 */
function tokenise(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const [found] = match;
    const { bracket, date, clock, figure } = match.groups ?? {};
    const last = tokens.at(-1);
    const between = text.slice(last?.end ?? 0, match.index);
    tokens.push({
      kind: bracket ? 'bracket' : date ? 'date' : clock ? 'clock' : figure ? 'figure' : 'word',
      text: found,
      low: found.toLowerCase().replace(/\u2019/g, "'"),
      start: match.index,
      end: match.index + found.length,
      between,
      opens: !last || OPENING.test(between) || (last.kind === 'bracket' && !MARK.test(last.text)),
    });
  }
  return tokens;
}

/**
 * Reads every number and date of a text.
 *
 * @param text - The text.
 * @param tokens - Its tokens.
 */
function readFacts(text: string, tokens: readonly Token[]): Fact[] {
  const phrases = readPhrases(text, tokens);
  const used = new Set<number>();
  const dates = readDates(tokens, phrases, used);
  const others = phrases
    .filter(({ from }) => !used.has(from))
    .map((phrase) => readCount(text, tokens, phrase));
  shareUnits(text, others);
  const shares = tokens.flatMap((token, index): Fact[] => {
    const isRead = used.has(index) || phrases.some(({ from, to }) => from <= index && index < to);
    const share = token.kind === 'word' && !isRead ? SHARES.get(token.low) : undefined;
    const { low } = token;
    const before = tokens[index - 1];
    const next = tokens[index + 1];
    if (share === undefined || (low === 'double' && DONE_TWICE.test(next?.low ?? ''))) {
      return [];
    }
    const isMany = MANY.has(share);
    const start = /^an?$/.test(before?.low ?? '') ? (before?.start ?? token.start) : token.start;
    return [
      {
        kind: 'share',
        share,
        start,
        end: isMany && next?.low === 'of' ? next.end : token.end,
        gap: isMany ? GAPS.count : CHANGES.test(low) ? GAPS.change : GAPS.amount,
        isSure: true,
      },
    ];
  });
  return [...dates, ...others, ...shares, ...readCurrencies(text, tokens, others)];
}

/**
 * Finds the currencies that a text names apart from an amount, as in "millions of yen".
 *
 * @param text - The text.
 * @param tokens - Its tokens.
 * @param amounts - Its numbers. A sign that belongs to one is passed over.
 */
function readCurrencies(text: string, tokens: readonly Token[], amounts: readonly Fact[]): Fact[] {
  const named = tokens.flatMap(({ low, start, end }) => {
    const unit = CURRENCIES.get(low);
    const isPlain = unit !== undefined && !CODES.has(low) && !DOUBTFUL_CURRENCIES.has(low);
    return isPlain ? [{ units: moneyOf(unit), start, end }] : [];
  });
  const signs = Array.from(text.matchAll(/\p{Sc}(?!\p{L})/gu), ({ 0: sign, index }) => ({
    units: moneyOf(sign),
    start: index,
    end: index + 1,
  })).filter(({ start }) => !amounts.some((one) => one.start <= start && start < one.end));
  return [...named, ...signs].map((money) => ({
    kind: 'currency',
    ...money,
    gap: GAPS.currency,
    isSure: true,
  }));
}

/**
 * Lists all that a currency can be, itself first. "¥" is yen or yuan, and "S$" is also "$".
 *
 * @param unit - A currency as `CURRENCIES` has it, or a sign.
 * @param country - The country it is of, as `COUNTRIES` has it.
 */
function moneyOf(unit: string, country?: string): string[] {
  if (unit === '¢') {
    return ['cent'];
  }
  const [plain = unit] = unit.split(' ').slice(-1);
  const others = plain === '¥' ? ['yen', 'yuan'] : /^yu?[ea]n$/.test(plain) ? ['¥'] : [];
  return [country ? `${country} ${plain}` : unit, plain, ...others];
}

/**
 * Reads the sign or the code of a currency beside a number: "£5", "US$5", "5 €", "CHF 5" and "RM5".
 *
 * @param text - The text.
 * @param tokens - Its tokens.
 * @param phrase - The number.
 */
function readMoney(
  text: string,
  tokens: readonly Token[],
  { from, to }: Pick<Phrase, 'from' | 'to'>,
): Money | null {
  const start = tokens[from]?.start ?? 0;
  const end = tokens[to - 1]?.end ?? start;
  const lead = text.slice(Math.max(0, start - 8), start);
  const [, letters = '', sign = '', room = ''] =
    /(?:(?<![\p{L}\p{N}])(\p{Lu}{1,3}|\p{Lu}{2} ))?(\p{Sc})( ?)$/u.exec(lead) ?? [];
  if (sign !== '') {
    const country = COUNTRIES.get(letters.trim().toLowerCase());
    const length = sign.length + room.length + (country ? letters.length : 0);
    return { units: moneyOf(sign, country), start: start - length, end };
  }
  const [after = '', last = ''] = /^ ?(\p{Sc})(?!\d)/u.exec(text.slice(end)) ?? [];
  if (after !== '') {
    return { units: moneyOf(last), start, end: end + after.length };
  }
  const code = tokens[from - 1];
  const unit = CODES.has(code?.low ?? '') ? CURRENCIES.get(code?.low ?? '') : undefined;
  return code && unit && /^(?:\p{Lu}+|Rs|\p{L}{3})$/u.test(code.text) && isBesideCode(tokens[from])
    ? { units: moneyOf(unit), start: code.start, end }
    : null;
}

/** Tells whether nothing but room or a full stop stands before a token, as in "Rs. 5". */
function isBesideCode(token: Token | undefined): boolean {
  return /^\.? ?$/.test(token?.between ?? '');
}

/**
 * Finds the numbers of a text, in figures and in words.
 *
 * @param text - The text.
 * @param tokens - Its tokens.
 */
function readPhrases(text: string, tokens: readonly Token[]): Phrase[] {
  const phrases: Phrase[] = [];
  for (let at = 0; at < tokens.length; ) {
    const phrase = readPhrase(tokens, at);
    if (phrase) {
      const money = readMoney(text, tokens, phrase);
      phrases.push({ ...phrase, money, isYear: phrase.isYear && money === null });
    }
    at = phrase?.to ?? at + 1;
  }
  return phrases;
}

/**
 * Reads one number, as far as it goes: "2.5 million", "a hundred and six", "twenty twenty-one",
 * "3rd".
 *
 * @param tokens - The tokens of the text.
 * @param from - Where to start.
 * @returns The number, or null when none starts there.
 */
function readPhrase(tokens: readonly Token[], from: number): Phrase | null {
  const first = tokens[from];
  if (!first || (first.kind !== 'word' && first.kind !== 'figure')) {
    return null;
  }
  const next = (at: number): string => {
    const token = tokens[at];
    return token?.kind === 'word' && CLOSE.test(token.between) ? token.low : '';
  };
  const phrase = { from, unit: null, money: null, isYear: false, isSure: true };
  let total = 0;
  let current: number | null = null;
  /** The last word read, which decides what may follow it. */
  let last: 'unit' | 'ten' | 'hundred' | 'scale' | 'figure' | null = null;
  let at = from;

  if (first.kind === 'figure') {
    const [, digits = '', suffix = ''] = /^([\d,.]+)(\D*)$/.exec(first.text) ?? [];
    current = Number(digits.replaceAll(',', ''));
    if (/^(?:st|nd|rd|th)$/.test(suffix)) {
      return { ...phrase, kind: 'place', value: current, to: from + 1 };
    }
    const times = SUFFIXES.get(suffix);
    const isYear = suffix === '' && /^(?:19|20)\d\d$/.test(digits);
    at += 1;
    if (suffix !== '' && times === undefined) {
      const unit = KNOWN_UNITS.get(suffix.toLowerCase()) ?? suffix.toLowerCase();
      return { ...phrase, kind: 'count', value: current, to: at, unit };
    }
    current *= times ?? 1;
    last = 'figure';
    if (isYear && !SCALES.has(next(at)) && next(at) !== 'hundred') {
      return { ...phrase, kind: 'count', value: current, to: at, isYear };
    }
  } else if (
    /^an?$/.test(first.low) &&
    /^(?:hundred|thousand|million|billion|dozen)$/.test(next(at + 1))
  ) {
    at += 1;
  } else if (/^an?$/.test(first.low) && TIMES.has(next(from + 1).replace(/'s?$/, ''))) {
    // "A second" is mostly one more of something.
    return next(from + 1) === 'second'
      ? null
      : { ...phrase, kind: 'count', value: 1, to: from + 1 };
  } else if (first.low === 'half' && /^an?$/.test(next(from + 1)) && TIMES.has(next(from + 2))) {
    return { ...phrase, kind: 'count', value: 0.5, to: from + 2 };
  } else {
    const fold = /^(\p{L}+)fold$/u.exec(first.low)?.[1] ?? '';
    const value = UNITS.get(fold) ?? TENS.get(fold) ?? (fold === 'hundred' ? 100 : undefined);
    if (value !== undefined || first.low === 'twice' || first.low === 'thrice') {
      const times = value ?? (first.low === 'twice' ? 2 : 3);
      return { ...phrase, kind: 'count', value: times, to: from + 1, unit: 'times' };
    }
  }

  let isYear = false;
  for (; ; at += 1) {
    const word: string = at === from ? first.low : next(at);
    const unit = UNITS.get(word);
    const ten = TENS.get(word);
    const place = PLACES.get(word);
    if (
      place !== undefined &&
      (at === from || (last === 'ten' && place < 10 && word !== 'second') || last === 'hundred')
    ) {
      const isSure = at !== from || place > 2;
      return {
        ...phrase,
        kind: 'place',
        value: total + (current ?? 0) + place,
        to: at + 1,
        isSure,
      };
    }
    const isCentury = (last === 'ten' || last === 'unit') && (current === 19 || current === 20);
    if (unit !== undefined && (last === null || last === 'hundred' || last === 'scale')) {
      current = (current ?? 0) + unit;
      last = 'unit';
    } else if (unit !== undefined && last === 'ten' && unit > 0 && unit < 10) {
      current = (current ?? 0) + unit;
      last = 'unit';
    } else if (ten !== undefined && (last === null || last === 'hundred' || last === 'scale')) {
      current = (current ?? 0) + ten;
      last = 'ten';
    } else if (isCentury && !isYear && ((unit ?? 0) >= 10 || ten !== undefined)) {
      current = (current ?? 0) * 100 + (unit ?? ten ?? 0);
      last = ten === undefined ? 'unit' : 'ten';
      isYear = true;
    } else if (word === 'hundred' && last !== 'hundred') {
      current = (current ?? 1) * 100;
      last = 'hundred';
    } else if (word === 'dozen') {
      current = (current ?? 1) * 12;
      last = 'figure';
    } else if (SCALES.has(word)) {
      total += (current ?? 1) * (SCALES.get(word) ?? 1);
      current = null;
      last = 'scale';
    } else if (
      word === 'and' &&
      (last === 'hundred' || last === 'scale') &&
      (UNITS.has(next(at + 1)) || TENS.has(next(at + 1)))
    ) {
      // "And" belongs to the number, as in "a hundred and six".
    } else {
      break;
    }
  }
  if (last === null) {
    return null;
  }
  // Rounded, because 1.1 million is not quite 1,100,000 in a computer's arithmetic.
  let value = Math.round((total + (current ?? 0)) * 1e6) / 1e6;
  if (next(at) === 'point' && UNITS.has(next(at + 1))) {
    let digits = '';
    for (at += 1; (UNITS.get(next(at)) ?? 10) < 10; at += 1) {
      digits += UNITS.get(next(at));
    }
    value += Number(`0.${digits}`);
  } else if (next(at) === 'and' && next(at + 1) === 'a' && next(at + 2) === 'half') {
    value += 0.5;
    at += 3;
  }
  const isYearSaid =
    isYear || (Number.isInteger(value) && value >= 1900 && value < 2100 && total > 0);
  const isSure = !(at === from + 1 && first.low === 'one');
  return { ...phrase, kind: 'count', value, to: at, isYear: isYearSaid, isSure };
}

/**
 * Finds the dates of a text.
 *
 * @param tokens - The tokens of the text.
 * @param phrases - Its numbers.
 * @param used - Filled with the places of the tokens that belong to a date.
 */
function readDates(
  tokens: readonly Token[],
  phrases: readonly Phrase[],
  used: Set<number>,
): Fact[] {
  const dates: Fact[] = [];
  const keep = (from: number, to: number, ...readings: When[]): void => {
    for (let at = from; at < to; at += 1) {
      used.add(at);
    }
    const start = tokens[from]?.start ?? 0;
    const end = tokens[to - 1]?.end ?? start;
    dates.push({ kind: 'date', readings, start, end, gap: GAPS.date, isSure: true });
  };
  const phraseAt = (at: number): Phrase | undefined => phrases.find(({ from }) => from === at);
  const yearAt = (at: number): Phrase | undefined => {
    const phrase = phraseAt(at);
    return phrase?.isYear && /^[\s,]*$/.test(tokens[at]?.between ?? '.') ? phrase : undefined;
  };
  const isDay = (phrase: Phrase | undefined): phrase is Phrase =>
    phrase !== undefined && phrase.unit === null && phrase.value >= 1 && phrase.value <= 31;

  for (const [at, token] of tokens.entries()) {
    if (used.has(at)) {
      continue;
    }
    const before = tokens[at - 1];
    if (token.kind === 'date') {
      keep(at, at + 1, ...readFigures(token.text));
      continue;
    }
    if (token.kind === 'figure' && /^(?:19|20)\d0s$/.test(token.text)) {
      keep(at, at + 1, { part: token.text });
      continue;
    }
    if (token.kind === 'clock') {
      const half = tokens[at + 1];
      const isHalf = half !== undefined && /^[ap]m$/.test(half.low) && CLOSE.test(half.between);
      const time = token.text.replace('.', ':');
      keep(at, isHalf ? at + 2 : at + 1, { part: isHalf ? `${time} ${half.low}` : time });
      continue;
    }
    if (token.kind !== 'word') {
      continue;
    }
    const month = readMonth(tokens, at, phrases);
    if (month !== null) {
      const ofBefore = before?.low === 'of' ? at - 1 : at;
      const dayBefore = phrases.find(({ to }) => to === ofBefore);
      const isNear = CLOSE.test(token.between) && CLOSE.test(tokens[ofBefore]?.between ?? '');
      const dayAfter = phraseAt(at + 1);
      const isAfter = CLOSE.test(tokens[at + 1]?.between ?? '.') && !dayAfter?.isYear;
      const day =
        isNear && isDay(dayBefore) ? dayBefore : isAfter && isDay(dayAfter) ? dayAfter : null;
      const end = day && day === dayAfter ? day.to : at + 1;
      const year = yearAt(tokens[end]?.low === 'of' ? end + 1 : end);
      const nearby = day ? undefined : nearbyAt(tokens, at - 1);
      keep(day && day === dayBefore ? day.from : nearby ? at - 1 : at, year?.to ?? end, {
        month,
        ...(day && { day: day.value }),
        ...(year && { year: year.value }),
        ...(nearby && { nearby }),
      });
      continue;
    }
    if (MOMENTS.has(token.low)) {
      keep(at, at + 1, { part: token.low });
      continue;
    }
    const nearby = nearbyAt(tokens, at - 1);
    const season = SEASONS.get(token.low);
    const year = season === undefined ? undefined : yearAt(at + 1);
    const isSeason =
      season !== undefined &&
      (!DOUBTFUL_SEASONS.has(token.low) ||
        nearby !== undefined ||
        year !== undefined ||
        (before?.low === 'the' && BEFORE_DATE.has(tokens[at - 2]?.low ?? '')) ||
        /^(?:in|early|late)$/.test(before?.low ?? ''));
    const part =
      WEEKDAYS.get(token.low) ??
      (isSeason ? season : undefined) ??
      (nearby ? PERIODS.get(token.low) : undefined);
    if (part !== undefined) {
      keep(nearby ? at - 1 : at, year?.to ?? at + 1, {
        part,
        ...(nearby && { nearby }),
        ...(year && { year: year.value }),
      });
    }
  }
  for (const phrase of phrases) {
    const { from, to, isYear, value } = phrase;
    const isDated =
      readUnits(tokens, phrase).units.length === 0 ||
      (tokens[from]?.kind === 'figure' && BEFORE_YEAR.has(tokens[from - 1]?.low ?? ''));
    if (isYear && !used.has(from) && isDated) {
      keep(from, to, { year: value });
    }
  }
  return dates;
}

/**
 * Reads "last", "next" and the like.
 *
 * @param tokens - The tokens of the text.
 * @param at - The place to look at.
 */
function nearbyAt(tokens: readonly Token[], at: number): string | undefined {
  const next = tokens[at + 1];
  return next && CLOSE.test(next.between) ? NEARBY.get(tokens[at]?.low ?? '') : undefined;
}

/**
 * Reads the name of a month. "May" and "march" without a capital need a sign of a date beside them.
 *
 * @param tokens - The tokens of the text.
 * @param at - The place to look at.
 * @param phrases - The numbers of the text.
 * @returns The month, from 1, or null when it is none.
 */
function readMonth(
  tokens: readonly Token[],
  at: number,
  phrases: readonly Phrase[],
): number | null {
  const token = tokens[at];
  const month = MONTHS.get(token?.low ?? '');
  if (!token || month === undefined) {
    return null;
  }
  const hasSign =
    BEFORE_DATE.has(tokens[at - 1]?.low ?? '') ||
    phrases.some(({ from, to, value }) => (to === at && value <= 31) || from === at + 1);
  const isPlain = !DOUBTFUL_MONTHS.has(token.low) || (/^\p{Lu}/u.test(token.text) && !token.opens);
  return isPlain || hasSign ? Number(month) : null;
}

/**
 * Reads a date in figures. The day may stand before the month or after it, or be left out.
 *
 * @param text - Such as `14/03/2021`, `2021-03-14` or `03/2021`.
 */
function readFigures(text: string): When[] {
  const [first = 0, second = 0, third] = text.split(/[./-]/).map(Number);
  if (third === undefined) {
    return [{ month: first, year: second }];
  }
  if (first > 31) {
    return [{ year: first, month: second, day: third }];
  }
  const year = third < 100 ? 2000 + third : third;
  return [
    { year, month: second, day: first },
    { year, month: first, day: second },
  ];
}

/**
 * Reads what a number counts.
 *
 * @param text - The text.
 * @param tokens - Its tokens.
 * @param phrase - The number.
 */
function readCount(text: string, tokens: readonly Token[], phrase: Phrase): Fact {
  const { from, to, value, isSure } = phrase;
  const start = tokens[from]?.start ?? 0;
  const end = tokens[to - 1]?.end ?? start;
  if (phrase.kind === 'place') {
    const isPart = tokens[to]?.low === 'of';
    const article = tokens[from - 1];
    return {
      kind: 'place',
      value,
      start: isPart && article && /^an?$/.test(article.low) ? article.start : start,
      end,
      gap: isPart ? GAPS.amount : GAPS.place,
      isSure,
    };
  }
  const number = tokens[from - 1];
  if (number?.text === 'No' && !number.opens && /^\. ?$/.test(tokens[from]?.between ?? '')) {
    // "No. 7" is a place in a row.
    return { kind: 'place', value, start: number.start, end, gap: GAPS.place, isSure: true };
  }
  if (phrase.money !== null) {
    const { units, ...place } = phrase.money;
    return { ...countOf(units, place.start, place.end, place.end), value, isSure: true };
  }
  const [sign = ''] = /^ ?%/.exec(text.slice(end)) ?? [];
  if (sign !== '') {
    const unitEnd = end + sign.length;
    return { ...countOf(['percent'], start, unitEnd, unitEnd), value, isSure: true };
  }
  if (phrase.unit !== null) {
    return { ...countOf([phrase.unit], start, end, end), value, isSure: true };
  }
  const { units, first, isNext } = readUnits(tokens, phrase);
  const [unit] = units;
  const isKnown = unit !== undefined && (TIMES.has(unit) || isAmount(unit));
  const unitEnd = first?.end ?? end;
  return {
    ...countOf(units, start, isNext && isKnown ? unitEnd : end, unitEnd),
    value,
    isSure: isSure || Boolean(isKnown),
  };
}

/**
 * Builds the parts of a counted number that follow from its unit.
 *
 * @param units - What it can count, the likeliest first.
 * @param start - Where it starts.
 * @param end - Where it ends, with a unit that is replaced along with it.
 * @param unitEnd - Where the first unit ends.
 */
function countOf(units: readonly string[], start: number, end: number, unitEnd: number) {
  const [unit = ''] = units;
  const gap =
    unit === 'am' || unit === 'pm'
      ? GAPS.date
      : TIMES.has(unit)
        ? GAPS.time
        : isAmount(unit)
          ? GAPS.amount
          : GAPS.count;
  return { kind: 'count', units, start, end, unitEnd, gap } as const;
}

/** Tells whether a unit is one of an amount: of money, of weight, of length and the like. */
function isAmount(unit: string): boolean {
  return AMOUNTS.has(unit) || CURRENCIES.has(unit.replace(/^\S+ /, '')) || /\p{Sc}/u.test(unit);
}

/**
 * Finds what the words after a number say that it counts: a unit, or a word in the plural.
 *
 * @param tokens - The tokens of the text.
 * @param phrase - The number.
 * @returns All that can be it among the next three words, with the token of the first, and whether
 *   that one follows the number at once.
 */
function readUnits(
  tokens: readonly Token[],
  { to, value }: Pick<Phrase, 'to' | 'value'>,
): { readonly units: string[]; readonly first?: Token; readonly isNext: boolean } {
  const units: string[] = [];
  let first: Token | undefined;
  let isNext = false;
  const isMoney = (at: number): boolean =>
    CURRENCIES.has(tokens[at]?.low ?? '') &&
    CLOSE.test(tokens[at]?.between ?? '.') &&
    // "Of the twelve, three won" is no money.
    (tokens[at]?.low !== 'won' || value >= 100);
  let country: string | undefined;
  for (let at = to; at < to + 3; at += 1) {
    const token = tokens[at];
    if (token && isMoney(at)) {
      const isIn = tokens[to]?.low === 'in';
      const isNamed = /^(?:new|hong)$/.test(tokens[to]?.low ?? '') || country !== undefined;
      units.push(...moneyOf(CURRENCIES.get(token.low) ?? '', country));
      return { units, first: first ?? token, isNext: isNext || at === to || isIn || isNamed };
    }
    if (token?.kind === 'word' && CLOSE.test(token.between) && isMoney(at + 1)) {
      country = COUNTRIES.get(token.low);
      if (country !== undefined || (at === to && token.low === 'in')) {
        continue;
      }
    }
    const isPerCent = token?.low === 'per' && tokens[at + 1]?.low === 'cent';
    if (
      token?.kind !== 'word' ||
      !CLOSE.test(token.between) ||
      (STOPS.has(token.low) && !isPerCent)
    ) {
      break;
    }
    const isJoined = at === to && /[-\u2010\u2011]/.test(token.between);
    const word = token.low.replace(/'s?$/, '');
    const unit = isPerCent
      ? 'percent'
      : (KNOWN_UNITS.get(word) ?? (isJoined || isPlural(word) ? singular(word) : undefined));
    if (unit !== undefined) {
      units.push(unit);
      if (!first) {
        first = isPerCent ? tokens[at + 1] : token;
        isNext = at === to;
      }
    }
    if (isPerCent) {
      break;
    }
  }
  return { units, ...(first && { first }), isNext };
}

/**
 * Gives a number without a unit the one of its neighbour, as in "from 50 minutes to 4" and "5 to 7
 * weeks".
 *
 * @param text - The text.
 * @param facts - Its numbers, from first to last. They are changed in place.
 */
function shareUnits(text: string, facts: Fact[]): void {
  const joins =
    /^\s*(?:[-\u2013\u2014]|to|and|or)\s*(?:(?:about|around|just|only|nearly|almost|roughly|under|over)\s*)?$/;
  for (const [index, left] of facts.entries()) {
    const right = facts[index + 1];
    if (left.kind !== 'count' || right?.kind !== 'count') {
      continue;
    }
    if (left.units.length === 0 && joins.test(text.slice(left.end, right.start))) {
      facts[index] = { ...left, units: right.units, gap: right.gap };
    } else if (right.units.length === 0 && joins.test(text.slice(left.unitEnd, right.start))) {
      facts[index + 1] = { ...right, units: left.units, gap: left.gap };
    }
  }
}

/** A run of words with a capital. */
interface Name {
  readonly start: number;
  readonly end: number;
  readonly gap: string;
  /** Letters and digits of all its words, in small letters. */
  readonly bare: string;
  /** The one word it is, when that word is also an ordinary one. It is then looked for as it stands. */
  readonly exact: string | null;
  /** The word, when it is one that opens a sentence. Another form of a verb is then enough. */
  readonly opens: string | null;
}

/**
 * Finds the names of a text: words with a capital, a digit or a dot inside. Words with nothing but
 * room, a hyphen, "of" or "&" between them are one name.
 *
 * @param tokens - The tokens of the text.
 * @param facts - Its numbers and dates, whose words are no part of a name.
 */
function readNames(tokens: readonly Token[], facts: readonly Fact[]): Name[] {
  const isName = (token: Token | undefined): token is Token =>
    token?.kind === 'word' &&
    !facts.some(({ start, end }) => start < token.end && token.start < end) &&
    (/\p{Lu}/u.test(token.text) ||
      /\p{N}/u.test(token.text) ||
      /\p{L}{2}\.\p{L}{2}/u.test(token.text)) &&
    !/^(?:I(?:['\u2019]\p{L}+)?|The)$/u.test(token.text) &&
    !(token.opens && isOpener(token.text));
  const names: Name[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const first = tokens[at];
    if (!isName(first)) {
      continue;
    }
    let last = at;
    for (;;) {
      const next = tokens[last + 1];
      const after = tokens[last + 2];
      const isOf = next?.low === 'of' && CLOSE.test(next.between) && isName(after);
      if (
        isName(next) &&
        /^(?:[\s-]*|\s*&\s*|\. ?)$/.test(next.between) &&
        !isEnd(tokens[last], next)
      ) {
        last += 1;
      } else if (isOf && CLOSE.test(after?.between ?? '.')) {
        last += 2;
      } else {
        break;
      }
    }
    const run = tokens.slice(at, last + 1);
    const end = tokens[last]?.end ?? first.end;
    const isOwner = /['\u2019]s$|s['\u2019]$/.test(tokens[last]?.text ?? '');
    const word = withoutOwner(first.text);
    names.push({
      start: first.start,
      end,
      gap: isOwner ? GAPS.owner : GAPS.name,
      bare: run.map(({ text }) => bare(text)).join(''),
      exact: run.length === 1 && ORDINARY.has(word.toLowerCase()) ? word : null,
      opens: run.length === 1 && first.opens ? word : null,
    });
    at = last;
  }
  return names;
}

/**
 * Tells whether a full stop between two words with a capital ends a sentence. After one letter, as in
 * "J. P. Morgan", it does not.
 *
 * @param before - The word before it.
 * @param after - The word after it.
 */
function isEnd(before: Token | undefined, after: Token): boolean {
  return after.between.includes('.') && (before?.text.length ?? 0) > 1;
}

/**
 * Tells whether a word that opens a sentence is an ordinary one, written as a sentence writes it.
 *
 * @param text - The word.
 */
function isOpener(text: string): boolean {
  const [word = ''] = text.split(/['\u2019]/);
  return ORDINARY.has(word.toLowerCase()) && /^\p{Lu}\p{Ll}*$/u.test(word);
}

/**
 * Tells whether a source holds a number or a date.
 *
 * @param source - The source.
 * @param fact - What to look for.
 */
function holds({ facts }: Source, fact: Fact): boolean {
  return facts.some((said) => {
    if (fact.kind === 'count' && said.kind === 'count') {
      const [unit] = fact.units;
      return fact.value === said.value && (unit === undefined || said.units.includes(unit));
    }
    if (fact.kind === 'count' && said.kind === 'date') {
      return fact.units.length === 0 && said.readings.some(({ year }) => year === fact.value);
    }
    if (fact.kind === 'date' && said.kind === 'count') {
      return (
        said.units.length === 0 &&
        fact.readings.some((wanted) => covers({ year: said.value }, wanted))
      );
    }
    if (fact.kind === 'place' && said.kind === 'place') {
      return fact.value === said.value;
    }
    if (fact.kind === 'share' && said.kind === 'share') {
      return fact.share === said.share;
    }
    if (fact.kind === 'currency') {
      const [unit = ''] = fact.units;
      return (said.kind === 'currency' || said.kind === 'count') && said.units.includes(unit);
    }
    return (
      fact.kind === 'date' &&
      said.kind === 'date' &&
      fact.readings.some((wanted) => said.readings.some((known) => covers(known, wanted)))
    );
  });
}

/**
 * Tells whether a date says everything that another says.
 *
 * @param known - The date of the source.
 * @param wanted - The date to look for.
 */
function covers(known: When, wanted: When): boolean {
  return (Object.keys(wanted) as (keyof When)[]).every((key) => known[key] === wanted[key]);
}

/**
 * Tells whether a source holds a name: its letters and digits, in any case, from the start of a word
 * to the end of one. The words of one name may be written together, apart, with a hyphen or over the
 * end of a line, and nothing else may stand between them.
 *
 * @param source - The source.
 * @param name - What to look for.
 */
function holdsName({ tokens }: Source, { bare: wanted, exact, opens }: Name): boolean {
  const said = tokens.map((token) => (token.kind === 'bracket' ? '' : bare(token.text)));
  if (exact !== null) {
    return tokens.some((token) => !token.opens && withoutOwner(token.text) === exact);
  }
  if (opens !== null && hasVerb(tokens, opens)) {
    return true;
  }
  return tokens.some((_, from) => {
    let run = '';
    for (let to = from; to < tokens.length && run.length < wanted.length; to += 1) {
      const token = tokens[to];
      const isApart = to > from && !/^(?:[\s-]*|\s*&\s*|\.\s?)$/.test(token?.between ?? '.');
      // Short words run into one another easily: "a I" is no "AI".
      const isSmall = wanted.length < 5 && to > from && !/^\p{Lu}/u.test(token?.text ?? '');
      if (
        !token ||
        said[to] === '' ||
        isApart ||
        isSmall ||
        (to > from && isEnd(tokens[to - 1], token))
      ) {
        return false;
      }
      run += said[to];
    }
    return run === wanted;
  });
}

/**
 * Leaves the letters and digits of a word in small letters, with the signs that tell "C++" and "C#"
 * from "C".
 *
 * @param word - The word.
 */
function bare(word: string): string {
  return withoutOwner(word)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]/gu, '');
}

/**
 * Takes the ending of a possessive from a word.
 *
 * @param word - The word.
 */
function withoutOwner(word: string): string {
  return word.replace(/['\u2019]s?$/, '');
}

/**
 * Tells whether a word in "ing" or "ed" is a form of a verb that a source has in another form: in
 * "ing" or "ed" too, or plain where `plainVerbsAt` takes it for one. No other form counts, because
 * "Bolt", "Banks" and "Parker" are names as well.
 *
 * @param tokens - The tokens of the source.
 * @param word - The word, which opens a sentence.
 */
function hasVerb(tokens: readonly Token[], word: string): boolean {
  const wanted = verbsOf(word);
  return (
    wanted.length > 0 &&
    tokens.some(({ kind, low }, at) => {
      if (kind !== 'word') {
        return false;
      }
      return [...verbsOf(low), ...plainVerbsAt(tokens, at)].some((verb) => wanted.includes(verb));
    })
  );
}

/**
 * Lists the verbs that a word of a source can be in its plain form. It has to stand where a verb does:
 * in small letters, right after a word such as "we" or "to", with no hyphen after it. An "s" is taken
 * from it only where a verb has one, as in "she ships" and not in "to clients".
 *
 * @param tokens - The tokens of the source.
 * @param at - The place of the word.
 * @returns The verbs, or none when it stands elsewhere or is on a list of words that are no verbs.
 */
function plainVerbsAt(tokens: readonly Token[], at: number): string[] {
  const [earlier, before, word, next] = [at - 2, at - 1, at, at + 1].map((place) => tokens[place]);
  if (!before || !word || !BEFORE_VERB.has(before.low) || !CLOSE.test(word.between)) {
    return [];
  }
  const isDoer =
    !/^(?:it|you)$/.test(before.low) ||
    !CLOSE.test(before.between) ||
    !earlier ||
    BEFORE_DOER.has(earlier.low);
  const { low } = word;
  const isNone =
    [NO_VERBS, BEFORE_VERB, UNITS, TENS].some((list) => list.has(low)) ||
    (ORDINARY.has(low) && !ORDINARY_VERBS.has(low));
  const isWritten = !/\p{Lu}/u.test(word.text) && !/^[-\u2010\u2011]/.test(next?.between ?? '');
  if (!isDoer || isNone || !isWritten) {
    return [];
  }
  return /^(?:he|she|it|who)$/.test(before.low) ? [low, singular(low)] : [low];
}

/**
 * Lists the verbs that a word in "ing" or "ed" can be a form of, as they are spelled: "shipping" is
 * from "ship", "striping" from "stripe" and not from "strip".
 *
 * @param word - Any word.
 * @returns The verbs, or none when the word has another ending.
 */
function verbsOf(word: string): string[] {
  const low = word.toLowerCase();
  const [, before = ''] = /^(\p{L}*[aeiouy]\p{L}*)(?:ing|ed)$/u.exec(low) ?? [];
  if (before === '') {
    return [];
  }
  if (/([^aeiou])\1$/.test(before)) {
    return [before, before.slice(0, -1)];
  }
  if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(before)) {
    return [`${before}e`];
  }
  return low.endsWith('ied')
    ? [`${before}e`, before.replace(/i$/, 'y')]
    : [before, `${before}e`, before.replace(/y$/, 'ie')];
}

/** Tells whether a word looks like a plural. */
function isPlural(word: string): boolean {
  return /(?:[^suia']|[ei]e)s$/.test(word);
}

/**
 * Takes a word out of the plural, as far as comparing it needs.
 *
 * @param word - The word in small letters.
 */
function singular(word: string): string {
  return word.replace(/ies$/, 'y').replace(/(?<=ch|sh|x|ss|z)es$|s$/, '');
}

/**
 * Numbers the words of a list.
 *
 * @param list - Words with a space between them.
 * @param value - Gives the number for a place in the list.
 */
function number(list: string, value: (index: number) => number): Map<string, number> {
  return new Map(list.split(' ').map((word, index) => [word, value(index)]));
}

/** Makes a set of the words of a list. */
function words(list: string): ReadonlySet<string> {
  return new Set(list.trim().split(/\s+/));
}

/**
 * Makes a table from each of several words to the one they are compared as.
 *
 * @param lists - The words, by what they are compared as.
 */
function listed(lists: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(lists).flatMap(([key, list]) => [
      [key, key] as const,
      ...list.split(' ').map((word) => [word, key] as const),
    ]),
  );
}
