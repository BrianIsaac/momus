const NAME_MARK = '[name]';
const CONTACT_MARK = '[contact]';

/**
 * How many times the rules may be applied to any text, however long it is. A name that is found can
 * show that its neighbour is one too, so they are applied until nothing changes. Ordinary text
 * settles in two or three.
 */
export const MAX_PASSES = 10;
/**
 * How many characters the rules may read in all before a text that has had `MAX_PASSES` and still
 * changes is given up. It bounds the time that a text made to be slow can take: one of 1,000
 * characters may have about 100 passes, and one of 10,000 about 10.
 */
const MAX_READ = 100_000;

/** What the page knows and the backend does not. */
export interface RedactOptions {
  /** The person's own name, as they typed it. It stays in the tab and is never sent. */
  readonly ownName?: string;
}

/** First names that are hardly ever anything else, so they are removed wherever they stand. */
const FIRST_NAMES = `
  aaron abdul abena abigail adam adaeze aditya adrian agnieszka ahmad ahmed aidan aiman aisha akira
  akua alan albert alejandro alessandro alex alexander alexandra alexis ali alice amanda amelia amelie
  amir amit amy ana ananya anders andrea andrew andy angela anil anita anjali ankit anna anne anthony
  antoine antonio aoife arjun arthur arun ashley astrid azlan barbara becky ben benjamin beth bethany
  betty bianca bjorn bob bobby brandon brenda brian bruce bryan callum camila camille carl carlos
  carolyn catherine charlie cheryl chidi chinedu chloe chris christina christine christopher cindy
  claire colin connor craig cynthia daniel danielle dan dave david debbie deborah debra declan deepak
  denise dennis derek diane diego dmitri dmitry donald donna douglas duncan dylan ebony edward eileen
  elaine elena elijah elizabeth ella ellen emeka emily emma eric erin esther ethan eugene evelyn ewan
  faizal farah fatima felix fernando fiona francesca francois fred freya gabriel gabriela gareth gary
  geoffrey george gerald giovanni giulia gordon graham greg gregory hafiz hamish hannah hans harold harry
  hassan heike helen henry hiroshi hussein ian ibrahim ifeoma imogen imran ingrid isaac isabella isabelle
  ivan jacob jacqueline jacques jake james jamie jane janet janice jason javier jeff jeffrey jen jennifer
  jenny jeremy jerry jesse jessica jim joan joanna joanne joao joe joel john jonathan jorge jose joseph
  josh joshua joyce juan judith julie jurgen justin karen karim karthik kate katarzyna katherine kathleen
  kathryn katie kavita kavya keith ken kenji kenneth kevin khalid kim kimberly klaus kofi kristen kwame
  kwesi kyle lakshmi lars laura lauren lawrence layla leah lee leo leon liam linda linh lisa liz lorenzo
  louis louise luca lucas lucia lucy luis luke magda malik manish marco margaret maria mariam mariana marie
  marina mario martha martin mary maryam matt matteo matthew meera mei megan melanie melissa michael michelle
  miguel mike mohamed mohammad mohammed monica muhammad mustafa nadia nancy naoko natalie natasha nathan
  neha neil ngozi niall niamh nicholas nick nicola nicole nigel nikhil njoroge noah nurul olga olivia
  oluwaseun omar pablo pamela patricia patrick paul paula pawel pedro peter phil philip phillip pierre
  piotr pooja priya rachel rafael rahul raj rajesh ralph ramesh raymond rebecca ricardo richard ritu
  robert roberto roger rohan ronald rosie russell ruth ryan samantha samir samuel sandeep sandra
  sanjay sara sarah scott sean sebastian sergei sergey sharon shirley shreya simon siobhan siti
  sneha sofia sophia sophie stephanie stephen steve steven stuart sunil suresh susan svetlana sven swati
  takeshi tariq tatiana teresa thabo theo theresa thiago thomas tim timothy toby tom tomasz tony trevor
  tuan tunde valentina vanessa vijay vikram vincent vivek vladimir walter wanjiku wayne wei wendy wolfgang
  xiaoming yasmin yetunde youssef yuki yusuf zachary zainab zanele zoe
`;

/** First names that are also words, places, products or firms. They need a sign that a person is meant. */
const DOUBTFUL_NAMES = `
  ada amber angel april art austin bill blake brook carol carter casey charles charlotte chase chelsea
  christian clara claude cliff cooper crystal daisy dawn dean drew earl eve faith florence frank gemma
  gene georgia glen grace grant harvey heather holly hope hugo hunter iris ivy jack jade jasmine jay jean
  jewel jordan joy julia june kai kelly kerry lance lily logan major marcus mark mason max may maya
  melody mercy miles ming morgan norm oscar paris parker pat patience pearl penny pierce poppy porter
  ray reed rich rob robin rose ruby sage sally sam scarlett shelly skip sky spencer stella sue summer
  sydney tanner taylor terry tracy travis tyler victor victoria violet virginia will woody young
`;

/** Words with a capital that are not names, though they may stand where a name would. */
const NOT_NAMES = `
  the an and but so then when while we he she they it you my our your his her this that these those there
  here in on at for from to with of if as because after before not also what which who how why yes no
  monday tuesday wednesday thursday friday saturday sunday january february march april may june july
  august september october november december christmas easter
  senior junior head lead chief director vice product software data engineering engineer marketing sales
  finance operations design designer project program programme manager technical principal staff full front
  back backend frontend legal support security research human people customer agile scrum
  british english scottish welsh irish french german spanish italian portuguese dutch belgian swiss swedish
  norwegian danish finnish polish czech greek turkish russian ukrainian romanian hungarian bulgarian
  american canadian mexican brazilian argentinian chilean colombian peruvian european african asian
  indian pakistani bangladeshi chinese japanese korean vietnamese thai malay malaysian indonesian
  singaporean filipino australian nigerian kenyan ghanaian egyptian iranian israeli arabic hindi mandarin
  mr mrs ms mx mdm dr prof
  cantonese tamil christian muslim jewish hindu buddhist catholic
`;

/**
 * Small words that are also names. In a person's own name they count beside the rest of it, or with a
 * capital inside a sentence.
 */
const SMALL_WORDS = `
  a an and are as at be but by can did do for go had has he her him his how i if in is it its long
  man me my no not now of on one or our out see she so the then they to too up us was we who you
`;

/** Web endings that may follow a dot anywhere. */
const ENDINGS =
  'com|org|net|edu|gov|info|biz|io|ai|dev|app|co|uk|sg|au|nz|ca|ie|eu|de|fr|es|nl|se|ch|dk|pl|pt|' +
  'jp|kr|cn|hk|tw|vn|ph|br|mx|za|ng|ke|gh|ae|tech|xyz|online|site';
/** Web endings that are also words, or parts of file names. They need a path after them. */
const WORDY_ENDINGS = 'me|in|is|it|to|us|be|so|no|at|my|gg|tv|ly|page|link|blog';
/** Software and firms that are named like a web address. With a path after it, it is an address. */
const NOT_ADDRESSES = new Set([
  ...['asp.net', 'ado.net', 'vb.net', 'ml.net', 'socket.io', 'draw.io', 'spring.io', 'fly.io'],
  ...['crates.io', 'web.dev', 'pkg.dev', 'booking.com', 'amazon.com', 'monday.com', 'crypto.com'],
]);
/** Parts of a program and files of settings, such as `java.io` and `config.dev`. */
const CODE = /^(?:java|system|config|settings|env|messages|locale|application|appsettings)\./i;

/**
 * Characters that are not drawn: Unicode's class Cf, those it says to ignore by default, and control
 * characters that end no line and are no tab. Inside a number, an address or a name they would hide
 * it from the rules.
 */
const UNSEEN = /(?:[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\s\u0085])\p{Cc})+/gu;
/** One that stands between a letter and its accent, which are then not read as one letter. */
const BEFORE_ACCENT = new RegExp(
  `(\\p{Script=Latin})(${UNSEEN.source})((?:(?!\\p{Default_Ignorable_Code_Point})\\p{M})+)`,
  'gu',
);
/** A blank of any width, for which the rules read a plain space. */
const BLANK = /[\p{Zs}\u2800]/gu;
/** Stands for a character that is not drawn while the copies of a text are made. */
const PARTER = '\u2060';
/** One with something drawn on either side of it. Any other says no more than the blank beside it. */
const BETWEEN = new RegExp(`(?<=[^\\s${PARTER}])${PARTER}+(?=[^\\s${PARTER}])`, 'gu');
/** One that parts an address of mail that is complete from a sentence that starts right after it. */
const AFTER_ADDRESS = new RegExp(
  `(?<=\\.\\p{Ll}{2,24})${PARTER}+(?=\\p{Lu})(?!\\S{0,64}(?:[@/]|\\.\\p{L}))`,
  'gu',
);
/** For how many of such characters in a row every choice between a blank and nothing is read. */
const NEIGHBOURS = 4;
/** How far apart two of them are at most that are read as blanks, with all between them as nothing. */
const FARTHEST = 6;
/**
 * Which of such characters are read as blanks, by their place among them. All others are read as
 * nothing, so that a number they stand in is one number.
 *
 * A detail needs the right choice for the few that stand in it and beside it, whatever is chosen for
 * those further off. So each choice for a few neighbours is made again and again along the text, and
 * what is found in any of the copies is taken. There are as many copies for a text with thousands of
 * them as for one with ten.
 */
const CHOICES: readonly ((place: number) => boolean)[] = [
  ...Array.from(
    { length: 2 ** NEIGHBOURS },
    (_, choice) => (place: number) => ((choice >> (place % NEIGHBOURS)) & 1) === 1,
  ),
  ...Array.from({ length: FARTHEST - NEIGHBOURS }, (_, more) => NEIGHBOURS + 1 + more).flatMap(
    (apart) =>
      Array.from({ length: apart }, (_, first) => (place: number) => place % apart === first),
  ),
];

/** A few spaces. Never a line break, because a name does not run on to the next line. */
const S = '[ \\t\\u00a0]{1,5}';
/** The same, or nothing. */
const S0 = '[ \\t\\u00a0]{0,5}';
const START = '(?<![\\p{L}\\p{N}_])';
const END = '(?![\\p{L}\\p{N}_])';
const APOSTROPHE = "['’]";

/**
 * Makes a pattern match in small letters and in capitals.
 *
 * A pattern has parts that need a capital and parts that do not, and browsers cannot yet switch
 * the case within one.
 *
 * @param words - Plain words and simple groups, without escapes.
 */
function anyCase(words: string): string {
  return words.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
}

/** Letters whose accent is a part of them, by the letter that people type instead. */
const OWN_LETTERS: Readonly<Record<string, string>> = {
  ...{ o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', d: 'đ', D: 'Đ', i: 'ı' },
};
/** Every Latin letter with an accent, by the letter without it. */
const ACCENTED = new Map<string, string>();
for (const [from, to] of [
  [0xc0, 0x24f],
  [0x1e00, 0x1eff],
] as const) {
  for (let code = from; code <= to; code += 1) {
    const letter = String.fromCodePoint(code);
    const plain = withoutAccent(letter);
    if (plain !== letter) {
      ACCENTED.set(plain, (ACCENTED.get(plain) ?? '') + letter);
    }
  }
}

/**
 * Takes the accent from a letter.
 *
 * @param letter - One letter.
 */
function withoutAccent(letter: string): string {
  const own = Object.entries(OWN_LETTERS).find(([, accented]) => accented === letter);
  return own ? own[0] : letter.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * Makes a pattern for a letter with or without an accent, whichever way it was typed.
 *
 * @param letter - One letter.
 */
function withAccents(letter: string): string {
  const plain = withoutAccent(letter);
  const accented = ACCENTED.get(plain);
  return accented === undefined ? letter : `[${plain}${accented}]`;
}

/** The words of a list by their letters: each letter leads to what may follow it. */
interface Letters extends Map<string, Letters> {}

/**
 * Turns a list of words into a pattern that matches one of them, for as long as no letter follows.
 *
 * The words are put together letter by letter, so that a word that none of them begins like is given
 * up at its first letter and not compared with every one of them.
 *
 * @param list - Words with white space between them, in small letters.
 * @param form - `capital` for a capital first letter only, `either` for that or small letters. Words
 *   all in capitals never match: they are mostly abbreviations.
 * @param spell - Makes the pattern of one letter. Without it, the letter stands for itself alone.
 */
function oneOf(
  list: string,
  form: 'capital' | 'either',
  spell = (letter: string): string => letter,
): string {
  const words: Letters = new Map();
  for (const word of list.trim().split(/\s+/)) {
    let place = words;
    for (const letter of `${word} `) {
      const next: Letters = place.get(letter) ?? new Map();
      place.set(letter, next);
      place = next;
    }
  }
  const spellRest = (letters: Letters): string =>
    letters.size === 1 && letters.has(' ')
      ? ''
      : `(?:${Array.from(letters, ([letter, rest]) => (letter === ' ' ? '' : spell(letter) + spellRest(rest))).join('|')})`;
  const start = form === 'capital' ? '(?=\\p{Lu})' : '';
  return `${start}(?:${Array.from(words, ([first, rest]) => {
    const capital = spell(first.toUpperCase());
    return (form === 'capital' ? capital : `(?:${spell(first)}|${capital})`) + spellRest(rest);
  }).join('|')})`;
}

/** A word with a capital, or in a script that has none, that could be a name. */
const CAPITAL =
  `(?!(?:${oneOf(NOT_NAMES, 'capital')}|\\p{Lu}{2,})${END})` +
  `(?:\\p{Lu}(?:${APOSTROPHE}\\p{Lu})?\\p{L}+(?:${APOSTROPHE}\\p{Lu}\\p{L}+|-\\p{L}+)*|\\p{Lo}[\\p{Lo}\\p{M}]*)${END}`;
/** A first name of either list, with or without its accents, as in "José" and "Chloë". */
const FIRST_NAME = oneOf(FIRST_NAMES, 'either', withAccents);
const DOUBTFUL_NAME = oneOf(DOUBTFUL_NAMES, 'capital', withAccents);
/** Small words that begin a surname, as in "de Souza", "s/o Kumar", "S/O Kumar" and "al-Sayed". */
const BEFORE_SURNAME = `(?:(?:van|von|der|den|de|da|del|dos|la|las|los|bin|binte|al|el|[SsDd]/[Oo])${S}|al-)*`;
const SURNAMES = `(?:${S}${BEFORE_SURNAME}${CAPITAL}){0,2}`;
const FULL_NAME = `(?:${CAPITAL}${SURNAMES})`;

/** What follows a first name when the two together are a firm or a place. */
const FIRM =
  '(?:Health|Bank|Banking|Inc|Ltd|Limited|LLC|Labs|Group|Capital|Insurance|Stanley|Systems|' +
  'Technologies|Partners|Foundation|Hospital|University|College|School|Airport)';
const NOT_FIRM = `(?!(?:${S}\\p{Lu}\\p{L}+)?${S}${FIRM}${END})`;
/** "At Dave" is a firm, but "looked at Dave" and "at Dave's desk" are a person. */
const NOT_EMPLOYER =
  `(?:(?<!${START}(?:(?<!(?:look|looked|looking|shouted|laughed|yelled|smiled)${S})at|join|joined|` +
  `joining)${S})|(?=\\p{L}+${APOSTROPHE}s))`;

const ROLE = anyCase(
  '(?:manager|boss|supervisor|mentor|mentee|colleague|coworker|co-worker|teammate|team-mate|' +
    'team lead|tech lead|team leader|director|cofounder|co-founder|founder|friend|neighbour|neighbor|wife|husband|brother|' +
    'sister|son|daughter|mother|father|mum|mom|dad|teacher|professor|tutor|intern|assistant|recruiter|' +
    'engineer|designer|developer|analyst|architect|accountant|nurse|consultant|ceo|cto|cfo|coo)',
);
const OWNER = `${START}${anyCase('(?:my|our|his|her|their)')}${S}(?:[\\p{L}-]+${S}){0,3}?`;
/** What may stand between "my manager" and "said" without being a name. */
const ADVERBS =
  'also|just|never|always|then|often|once|later|still|even|soon|had|has|have|who|and|or|there|here|back|' +
  'himself|herself|themselves|again|that|which';
const WITH_PERSON = anyCase(
  `(?:(?:work(?:ed|ing)?|pair(?:ed|ing)|spoke|talked|sat down|met)(?: closely)? (?:with|alongside|under)|` +
    `spoke to|talked to|thanks to|told|asked|helped|mentored|coached|` +
    `thanked|(?:mentored|managed|hired|coached|trained|interviewed) by)`,
).replaceAll(' ', S);

/** Small words that are neither a name nor the kind of a thing. */
const SMALL =
  'and|or|if|for|on|at|in|to|with|from|by|but|so|after|before|when|while|until|because|during|between|' +
  'within|outside|is|was|are|were|will|would|can|could|should|may|might|must|has|have|had|do|does|did|' +
  'the|a|an|my|your|our|his|her|their|its|it|he|she|they|we|you|that|this|these|those|who|which|what|' +
  'where|how|not|no|both|then|than|as|also|just|only|still|too|via|please|anytime';

const LABEL = '[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,62})';
const DOT = `(?:\\.|${S}${anyCase('dot')}${S})`;
const SPOKEN_DOT = `${S}${anyCase('dot')}${S}`;
/** A part of a domain as it is said, as in "acme dash labs". */
const SAID_LABEL = `${LABEL}(?:${S}${anyCase('(?:dash|hyphen|underscore)')}${S}${LABEL}){0,3}`;
const DOMAIN = `${SAID_LABEL}(?:${DOT}${SAID_LABEL}){0,4}?${DOT}${anyCase(`(?:${ENDINGS})`)}(?:${DOT}${anyCase('(?:uk|sg|au|nz|za|jp|kr|br)')})?`;
const LOCAL_JOIN = `(?:[._+-]|${S}${anyCase('(?:dot|underscore|dash|hyphen|plus)')}${S})`;
/** The rest of a web address, without the punctuation that ends a sentence. */
const PATH = '(?:[/?#](?:[^\\s<>"]*[^\\s<>".,;:!?)\\]\'’])?)?';

const STREET =
  '(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Court|Ct|Crescent|Way|Place|Square|Sq|Terrace|' +
  'Boulevard|Blvd|Parkway|Pkwy|Gardens|Grove|Hill|Row|Mews|Highway|Quay|Walk|Rise|Parade)';
const PLACE_WORD = "(?:\\p{Lu}[\\p{L}'’-]*|\\d{1,3}(?:st|nd|rd|th))";
const STREET_NAME = `(?!Google${S}Drive)(?:${PLACE_WORD}${S}){1,4}${STREET}${END}`;
/** A street that is named to say what kind of shop is meant. */
const NOT_SHOPS = `(?!${S}(?:shops?|stores?|branch|branches|brands?|retailers?|banks?|outlets?|chains?)${END})`;
/** States of the United States. `ID` is left out, because it stands before the number of a thing. */
const STATE =
  '(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ALN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])';
const ZIP = '\\d{5}(?:-\\d{4})?';
/** Postcodes that say enough alone: of the United Kingdom, and of Singapore with its name. */
const PLAIN_POSTCODE =
  `(?:${START}(?:[BEGLMNSW]|[A-PR-UWYZ][A-HK-Y])\\d[A-Z\\d]? ?\\d(?!GB|TB|FA)[ABD-HJLNP-UW-Z]{2}${END}|` +
  `${START}(?:Singapore \\d{6}${END}|S ?\\(\\d{6}\\)))`;
/** Two capitals and five digits may be the number of a thing, so they need a town before them. */
const POSTCODE = `(?:${PLAIN_POSTCODE}|(?<=\\p{Lu}\\p{L}+, )${STATE} ${ZIP}${END})`;
/** After a street the same letters can only be a state. */
const LAST_POSTCODE = `(?:${PLAIN_POSTCODE}|${START}[A-Z]{2} ${ZIP}${END})`;
const DWELLING = `(?:${anyCase('(?:flat|apartment|apt|unit|suite|block|blk|number|no)')}\\.?${S}\\p{L}?\\d{1,5}\\p{L}?|#\\d{1,3}-\\d{1,5})`;

const DIGIT_WORD = `(?:${anyCase('(?:double|triple)')}${S})?${anyCase(
  '(?:zero|nought|oh|one|two|three|four|five|six|seven|eight|nine)(?: hundred)?',
)}`;
/** Digits said one by one. */
const SPOKEN_RUN = new RegExp(
  `${START}(?:${anyCase('plus')}${S})?${DIGIT_WORD}(?:[ ,.-]{1,3}${DIGIT_WORD})*${END}`,
  'gu',
);
/** The same with a hesitation or a few written digits in it. It counts only where a number is due. */
const LOOSE_MARKS = '[ ,.;\u2026/\u2013\u2014-]{1,5}';
const LOOSE_GAP = `${LOOSE_MARKS}(?:${anyCase('(?:and|then|uh|um|er|erm)')}${LOOSE_MARKS}){0,2}`;
/**
 * What may stand beside written digits. A full stop, "and" or "then" may not, because what is counted
 * after it is mostly something else, as in "Our number was 4000. One, two, three months later".
 */
const CLOSE_MARKS = '[ ,/\u2013\u2014-]{1,5}';
const CLOSE_GAP = `${CLOSE_MARKS}(?:${anyCase('(?:uh|um|er|erm)')}${CLOSE_MARKS}){0,2}`;
const SAID = `(?:${DIGIT_WORD}|(?:${anyCase('(?:double|triple)')}${S})?[oO])`;
const LOOSE_SPOKEN_RUN = new RegExp(
  `${START}(?:${anyCase('plus')}${S})?(?:${SAID}|\\d{1,4})` +
    `(?:(?<=\\p{L})${LOOSE_GAP}${SAID}|${CLOSE_GAP}(?:${SAID}|\\d{1,4}))*${END}`,
  'gu',
);
/** What may stand in such a run and is no digit. */
const NO_DIGITS = new Set(['plus', 'hundred', 'and', 'then', 'uh', 'um', 'er', 'erm']);
/** The fewest digits that must be said in a run with written ones, or "100 000 one day" would do. */
const MIN_SPOKEN = 3;

/** A pattern, and what is put in its place. The first group, when there is one, is kept. */
interface Rule {
  readonly pattern: RegExp;
  readonly mark: string;
}

/**
 * Builds a rule.
 *
 * @param mark - What to leave.
 * @param found - The pattern of what is removed.
 * @param before - The pattern of what must stand before it, which is kept.
 */
function rule(mark: string, found: string, before = ''): Rule {
  return { pattern: new RegExp(`(${before})(?:${found})`, 'gu'), mark };
}

/** "At" and "dot" as they are written to keep an address from being found, as in "jane [at] example". */
const HIDDEN_AT = `(?:${S0}[\\[({<]${S0}${anyCase('at')}${S0}[\\])}>]${S0}|${S}@${S0}|@${S})`;
const HIDDEN_DOT = `(?:${S0}[\\[({<]${S0}${anyCase('dot')}${S0}[\\])}>]${S0}|${DOT})`;
/** An ending starts with a letter. After an `@`, digits are the version of a package. */
const ENDING = '\\p{L}[\\p{L}\\p{N}-]{1,62}';

/**
 * What may stand in an address of mail beside letters and digits: an underscore, an accent that is not
 * one with its letter, a hyphen, and the dashes that a program puts in the place of one.
 */
const MAIL_MARKS = '\\p{M}_\\u2010-\\u2014-';
const MAIL_LABEL = `[\\p{L}\\p{N}${MAIL_MARKS}]{1,63}`;
/** Where an address starts. An underscore may part it from another address before it. */
const FRONT = '(?<![\\p{L}\\p{N}])';
/** What stands before the "@". No long dash, because one mostly parts a word from the address. */
const MAILBOX = `${FRONT}[\\p{L}\\p{N}\\p{M}._%+'\u2019\\u2010-\\u2013-]{1,64}`;

/** What somebody may type in the place of a full stop: no letter, no figure, no blank and no "@". */
const SLIP = '[^\\s@.\\p{L}\\p{M}\\p{N}]';
/** The same without the marks that a path or the name of a machine holds, as in "ops@host:app". */
const PLAIN_SLIP = '[^\\s@.\\p{L}\\p{M}\\p{N}/\\\\:#=_\\u2010-\\u2015-]';
/** Where a domain ends. Another address of mail may follow it, with any mark between the two. */
const DOMAIN_END = `(?![\\p{L}\\p{N}@]|_(?![\\p{L}\\p{N}\\p{M}._%+'\u2019\\u2010-\\u2013-]{0,64}${S0}@))`;
const COUNTRY = anyCase('(?:uk|sg|au|nz|za|jp|kr|br)');
/** As in "acme.co,uk". */
const SLIPPED_COUNTRY =
  `(?:(?<=\\.${anyCase('co')})${SLIP}${anyCase('(?:uk|nz|za|jp|kr)')}|` +
  `(?<=\\.${anyCase('com')})${SLIP}${anyCase('(?:sg|au|br)')})`;
/** No price and no time, as in "4 boxes@$5,net 30 days". */
const NO_FIGURE = '(?!\\p{Sc}?\\d)';
/** What stands before the "@" has two parts, as "jo.smith" has. */
const TWO_PARTS = `(?<=\\p{L}\\p{N}{0,4}[._]\\p{L}[\\p{L}\\p{N}-]{0,62}${S0}@${S0})`;
/** "Com" is no word, so it ends a domain after any mark. */
const SLIPPED_COM = `[^\\s@]{0,255}${SLIP}${anyCase('com')}(?:(?:\\.|${SLIP})${COUNTRY})?${DOMAIN_END}`;
/**
 * A domain with a mark in the place of its last full stop, as in "gmail,com", whatever stands before
 * the "@". Most other endings are words or places as well, so they need two parts before the "@".
 */
const SLIPPED =
  `(?:${SLIPPED_COM}|${NO_FIGURE}[^\\s@]{0,255}${SLIP}(?:${anyCase('(?:org|edu|gov|biz)')}(?!/(?!\\S{0,64}@))|` +
  `${anyCase('co')}(?:\\.|${SLIP})${COUNTRY})${DOMAIN_END}|` +
  `${TWO_PARTS}${NO_FIGURE}[^\\s@]{0,255}${SLIP}${anyCase(`(?:${ENDINGS})`)}${DOMAIN_END})`;
/** The same after an "@" without a blank, where the other endings need only a mark of no path. */
const SLIPPED_WORD =
  `${NO_FIGURE}[^\\s@]{0,255}${PLAIN_SLIP}${anyCase(`(?:${ENDINGS})`)}${DOMAIN_END}` +
  '(?!-\\p{L}+(?![\\p{L}\\p{N}._%+@-]))';
/** A domain with a mark in it that no domain has, up to an ending that is well known. */
const MARKED =
  `(?!\\d+\\.\\d)[^\\s@]{0,255}\\.${anyCase(`(?:${ENDINGS})`)}` +
  `(?:\\.\\p{L}{2}|${SLIPPED_COUNTRY})?${DOMAIN_END}`;
const WRONG_DOMAIN = `(?:${MARKED}|${SLIPPED}|${SLIPPED_WORD})`;

/** A domain as it should be. After an "@", figures with a full stop are the version of a package. */
const RIGHT_DOMAIN = `(?:${MAIL_LABEL}\\.)+${ENDING}`;
/** The front of an address with blanks at its "@", or with "at" written to hide it. */
const APART = `${FRONT}[\\p{L}\\p{N}]+(?:(?:[_+-]|${HIDDEN_DOT})[\\p{L}\\p{N}]+){0,5}${HIDDEN_AT}`;

/**
 * What may follow it when a mark is wrong. It starts as a domain does, and not as a link. "Thanks
 * @jane,example.com is up" speaks to somebody and gives a web address, so there a word alone before
 * the "@" is not enough.
 */
const APART_WRONG =
  `(?=[\\p{L}\\p{N}])(?!${anyCase('(?:https?|ftp)')}:)` +
  `(?:(?<!(?<![\\p{L}\\p{N}._%+-])\\p{L}+${S}@)${NO_FIGURE}${MARKED}|${SLIPPED})`;

const EMAILS: readonly Rule[] = [
  // Not after another address, whose end the front of this one would take with it.
  rule(CONTACT_MARK, `(?<!@[^\\s@]{0,255})${APART}${APART_WRONG}`),
  rule(
    CONTACT_MARK,
    `${MAILBOX}@(?:${RIGHT_DOMAIN}(?:(?<!\\.${anyCase(`(?:${ENDINGS})`)})${WRONG_DOMAIN}|` +
      `(?:${MARKED}|${SLIPPED_COM}|${SLIPPED_COUNTRY})?${DOMAIN_END})|${WRONG_DOMAIN}|${RIGHT_DOMAIN})`,
  ),
  rule(CONTACT_MARK, `${APART}${APART_WRONG}`),
  rule(
    CONTACT_MARK,
    `${APART}${MAIL_LABEL}(?:${HIDDEN_DOT}${MAIL_LABEL}){0,3}${HIDDEN_DOT}${ENDING}${END}`,
  ),
  rule(
    CONTACT_MARK,
    `(?:[\\p{L}\\p{N}_-]+(?:${LOCAL_JOIN}|${S})){0,9}?[\\p{L}\\p{N}_-]+${S}${anyCase('at')}${S}${DOMAIN}${END}`,
    `${START}(?:${anyCase('e-?mail(?: address)?(?: is|:|')}${APOSTROPHE}${anyCase('s| me at| me on)')}|` +
      `${anyCase('(?:reach|contact|message) me (?:at|on)')})${S}`,
  ),
  rule(
    CONTACT_MARK,
    `${START}[\\p{L}\\p{N}]+(?:${LOCAL_JOIN}[\\p{L}\\p{N}]+){1,5}${S}${anyCase('at')}${S}${DOMAIN}${END}`,
  ),
];

/**
 * What follows the first slash of an address that was read as one of mail, as in "find me @
 * github.com/jane". Another address may follow a slash as well, and then has its own mark.
 */
const AFTER_MAIL = /\[contact\]\/(?!\[contact\])[^\s<>"]*[^\s<>".,;:!?)\]'’]/gu;

const HANDLE = '@[\\p{L}_][\\p{L}\\p{N}_.]*[\\p{L}\\p{N}_](?![\\p{L}\\p{N}_/(-])';
/** Names on other services. An `@` alone may be code, so it needs a digit, an underscore or words. */
const HANDLES: readonly Rule[] = [
  rule(CONTACT_MARK, `(?<![\\p{L}\\p{N}_./@])(?=@[\\p{L}.]*[\\d_])${HANDLE}`),
  rule(
    CONTACT_MARK,
    HANDLE,
    `${START}${anyCase('(?:find|follow|message|add|reach|contact|tag|dm) me')}${S}(?:${anyCase('(?:as|at|on|via|by)')}${S})?`,
  ),
  rule(
    CONTACT_MARK,
    `(?!(?:${SMALL})${END})@?[\\p{L}\\p{N}_][\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}_]`,
    `${START}${anyCase('(?:my|his|her|their)')}${S}(?:[\\p{L}-]+${S})?${anyCase('(?:handle|username|user name|screen name)')}(?:${S}is|:)${S}`,
  ),
];

const WEB: readonly Rule[] = [
  rule(CONTACT_MARK, `${START}(?:https?|ftp)://[^\\s<>"]*[^\\s<>".,;:!?)\\]'’]`),
  rule(CONTACT_MARK, `${START}${anyCase('www')}\\.[^\\s<>"]*[^\\s<>".,;:!?)\\]'’]`),
  rule(CONTACT_MARK, `${START}(?:${LABEL}\\.){1,5}(?:${WORDY_ENDINGS})(?=/)${PATH}`),
  rule(
    CONTACT_MARK,
    `(?!${anyCase('(?:the|a|an|this|that|used|use|using|in|on|of|and|dot)')}${END})` +
      `[\\p{L}\\p{N}-]+(?:${SPOKEN_DOT}[\\p{L}\\p{N}-]+){0,4}?${SPOKEN_DOT}` +
      `${anyCase('(?:com|org|io|co|edu|gov|ai|dev|app)')}(?:${SPOKEN_DOT}${anyCase('(?:uk|sg|au|nz|za)')})?${END}` +
      `(?:${S}${anyCase('(?:forward )?slash')}${S}[\\p{L}\\p{N}-]+)*` +
      `(?!${S}(?:bubble|boom|era|crash|bust|days))`,
    START,
  ),
];
/** Written without a scheme. The name is looked up first, because some software is named like this. */
const BARE_ADDRESS = new RegExp(
  `${START}((?:${LABEL}\\.){1,5}${anyCase(`(?:${ENDINGS})`)})${END}(?!\\.[\\p{L}\\p{N}])${PATH}`,
  'gu',
);

const ADDRESSES: readonly Rule[] = [
  rule(
    CONTACT_MARK,
    `(?:(?:${DWELLING},?${S})?(?<![\\p{L}\\p{N}_.,-])(?<!${START}[Ii]n${S})\\d{1,5}\\p{L}?(?:[-/]\\d{1,5})?|${DWELLING}),?${S}${STREET_NAME}${NOT_SHOPS}` +
      `(?:${S}\\d{1,3}${END})?(?:,?${S}${DWELLING})?` +
      `(?:,${S}${PLACE_WORD}(?:${S}${PLACE_WORD})?(?=[ \\t]*(?:$|[,.;!?\\n]|${LAST_POSTCODE})))?` +
      `(?:,?[ \\t]*${LAST_POSTCODE})?`,
    START,
  ),
  rule(
    CONTACT_MARK,
    `(?:${DWELLING},?${S})?\\d{1,5}\\p{L}?${S}(?:(?!(?:miles|minutes|mins|hours|years|months|km|metres|meters|down|the|from|on)${END})\\p{L}+${S}){1,3}?` +
      `(?:street|road|avenue|lane|close|crescent|drive|court|terrace|gardens|grove|way|place|square|hill)${END}`,
    `${START}(?:${anyCase('(?:live|lived|living|stay|staying|moved|address is)')})${S}(?:(?:at|on|to)${S})?`,
  ),
  rule(CONTACT_MARK, POSTCODE),
  rule(CONTACT_MARK, `${START}P\\.?O\\.?${S}Box${S}\\d+`),
];
/** Shows that a sentence is about where somebody lives. A street or a house number then counts alone. */
const HOME = new RegExp(
  `${START}(?:(?:[Ii]|[Ww]e)(?:${S}(?:am|are|also|still|currently)|${APOSTROPHE}(?:m|re))?${S}` +
    `(?:live|lived|living|stay|staying)|[Mm]y${S}(?:(?:home|postal|current)${S})?(?:address|house|flat))${END}`,
  'u',
);
const HOME_PARTS: readonly Rule[] = [
  rule(CONTACT_MARK, `${START}(?:${DWELLING}|${STREET_NAME}|${STATE} ${ZIP})${END}`),
  // A postcode as a transcript without capitals writes it.
  rule(CONTACT_MARK, `${START}[a-z]{1,2}\\d[a-z\\d]? ?\\d[a-z]{2}${END}`),
];

/** Numbers that show who somebody is. */
const OFFICIAL: readonly Rule[] = [
  rule(
    CONTACT_MARK,
    `${START}(?:[STFGMstfgm]\\d{7}[A-Za-z]|[A-CEGHJ-PR-TW-Z]{2} ?\\d{2} ?\\d{2} ?\\d{2} ?[A-D])${END}`,
  ),
  rule(
    CONTACT_MARK,
    `\\p{L}{0,3}\\d(?:[ -]?\\d){4,18}\\p{L}?${END}`,
    `${START}${anyCase('(?:my|his|her|their)')}${S}(?:[\\p{L}-]+${S}){0,2}?` +
      `${anyCase('(?:passport|nric|fin|id|ic|licence|license|account|tax|insurance|security|card)')}` +
      `(?:${S}${anyCase('(?:number|no)')}\\.?)?(?:${S}(?:is|was)|:|${APOSTROPHE}s|(?<=[rRoO.]))${S}`,
  ),
];

/**
 * What tells a telephone number from a figure. The words around a number are asked first and its
 * shape second:
 *
 * 1. The number of a thing, an amount of money, a date and the address of a machine are kept.
 * 2. A number that starts with `+`, `00` or `0`, as only a telephone number does, is removed.
 * 3. "Call me on", "my number is" and the like before it: removed.
 * 4. A counted thing or a unit after it: kept.
 * 5. "WhatsApp", "phone:" and the like before it: removed.
 * 6. "About", "revenue was", "range" and the like before it, or the look of a range, of a round
 *    number or of thousands in groups of three: kept.
 * 7. With no word to go by, it is removed when it is grouped as telephone numbers are. A number that
 *    has gone out cannot be called back, and a figure that was taken shows as `[contact]`.
 */
const GAP = '(?:[ \\u00a0]{1,2}|[ ]?[-\\u2010\\u2011\\u2013\\u2014][ ]?|\\.|[ ]?\\(|\\)[ -]?)';
/** A hyphen, or one of the dashes that a program puts in its place. */
const HAS_DASH = /[-\u2010\u2011\u2013\u2014]/;
/** Digits with a few marks between them, not a part of a word, a decimal, a time or a path. */
const DIGIT_RUN = new RegExp(
  `(?<![\\p{L}\\p{N}_]|(?<!\\d{4})/|\\p{L}-|\\d[.,:])(?:\\+[ (]{0,2}|\\((?=\\d{1,4}\\)))?\\d+(?:${GAP}\\d+)*` +
    `(?![\\p{L}\\p{N}_]|[.,:]\\d|/\\d{1,3}(?!\\d)|-\\p{L})`,
  'gu',
);
/** The fewest and the most digits of a telephone number that words announce. */
const MIN_DIGITS = 7;
const MAX_DIGITS = 15;

/** Small words that may stand between "call me" and the number itself. */
const TO_NUMBER =
  `(?:[\\s,:;=("'’-]+(?:is|was|are|s|it|its|this|on|at|via|through|using|or|and|now|still|also|again|` +
  'just|directly|please|any|time|anytime|today|tomorrow|tonight|after|before|here|the|number|no|phone|' +
  `mobile|cell|whatsapp|\\d{1,2}(?:am|pm)?|\\[contact\\])(?![\\p{L}\\p{N}]))*[\\s,:;=("'’.-]*$`;
/** Words that say how to reach somebody. */
const REACHES = new RegExp(
  `(?<![\\[\\p{L}])(?:(?:call|text|ring|reach|contact|phone|message|whatsapp) (?:me|us|him|her|them)|` +
    '(?:best|direct|contact|office|work|home) (?:contact |phone )?(?:number|line)|' +
    '(?:get|find|try|catch) (?:me|us) (?:on|at|via)|(?:hold of|touch with) (?:me|us)|' +
    '(?:my|our|his|her|their) (?:(?:work|home|personal|office|direct|new|old|other|contact|mobile|phone|' +
    'cell|telephone|whatsapp) )*(?:number|phone|mobile|cell|cellphone|landline|whatsapp|telegram|' +
    `telephone|tel|handphone|hp|fax|line))${TO_NUMBER}`,
  'iu',
);
/** The same without saying whom, so that a counted thing after the number outweighs them. */
const CALLS = new RegExp(
  `(?<![\\[\\p{L}])(?:(?<!(?<!\\p{L})(?:the|an?|each|every|per|one|this|that) )(?:call|text|cell|contact|ring)|dial|` +
    'phone|ph|mob|tel|telephone|mobile|cellphone|handphone|hp|landline|whatsapp|telegram|sms|fax|hotline|' +
    `helpline)${TO_NUMBER}`,
  'iu',
);
/** Before the number of a thing, or an amount of money. */
const THING = new RegExp(
  '(?:#|[$£€¥₹] ?|(?<![\\p{L}\\p{N}])(?:(?:usd|sgd|gbp|eur|inr|rs|rm)\\.? ?|' +
    '(?:orders?|tickets?|invoices?|prs?|crs?|mrs?|pull requests?|merge requests?|builds?|versions?|' +
    'revisions?|commits?|ports?|pages?|lines|rows|isbn|sku|batch|patent|transactions?|flight|seed|' +
    'offset|timestamp|checksum|room|code|' +
    '(?:serial|case|claim|part|issue|bug|job|model|reference|item|product|error|tracking) ' +
    '(?=(?:number|no|id|code)))(?: ?(?:number|no|id|code)\\.?(?::| is| was)?| is| was)? ))$',
  'iu',
);
/** Before a quantity. */
const MEASURES = new RegExp(
  '(?:[~≈<>=≤≥×] ?|(?<![\\p{L}\\p{N}])(?:(?:about|around|roughly|approximately|nearly|almost|over|under|' +
    'above|below|exactly|up to|at least|at most|than|of|by|times|equals|' +
    '(?:range|ranges|ranged|ranging)(?: is| was| of| from| between)?|' +
    '(?:from|between) [$£€]?\\d[\\d., -]*(?: \\p{L}+)? (?:to|and)|' +
    '(?:processed|handled|served|sold|reached|hit|grew|rose|fell|dropped|earned|raised|spent|saved|cost|' +
    'paid|totalled|averaged|peaked|generated|counted|shipped|scored|measured|revenue|profit|turnover|' +
    'budget|bill|arr|mrr|gmv|costs|expenses|income|total|count|sum|average|median|population|sales|volume|traffic|load|throughput|balance|' +
    'salary|price|score|value|figure|result|output|limit|maximum|minimum)' +
    '(?: (?:was|is|were|are|of|to|at|by|from|about|came|stood|hit|reached|over|up|down)){0,3}):? ))$',
  'iu',
);
/** Before a range only: "from 6000-8000" and "from 6000 to", but not "I wrote from 91234567". */
const STARTS_RANGE = /(?<![\p{L}\p{N}])(?:from|between) $/iu;
const ENDS_RANGE = /^ (?:to|and) [$£€]?\d/u;

/** Words that end the search for a counted thing. */
const NOT_ADJECTIVES =
  `${SMALL}|I|me|us|him|them|any|some|most|all|every|each|never|about|regarding|re|got|get|leave|ask|press|` +
  'call|text|say|send|try|office|working|business|opening';
/** Words that end in "s" and are not a counted thing: verbs, small words, and times to call. */
const NOT_COUNTED =
  'has|as|always|sometimes|perhaps|afterwards|besides|unless|towards|yes|plus|yours|ours|theirs|hers|does|' +
  'goes|gets|works|helps|lets|rings|reaches|stays|remains|means|answers|belongs|thanks|regards|cheers|' +
  'days|weekdays|weekends|mornings|afternoons|evenings|nights|hours|mondays|tuesdays|wednesdays|' +
  'thursdays|fridays|saturdays|sundays';
const UNITS =
  'percent|per|k|m|bn|km|kg|cm|mm|ms|[KMGT]B|kWh|QPS|RPS|TPS|IOPS|qps|rps|tps|MAU|DAU|USD|SGD|GBP|EUR|yen|yuan|won|baht|ringgit|thousand|million|billion|people|' +
  'staff|children|data|hours|days|an? (?:second|minute|hour|day|week|month|quarter|year)(?! \\p{L})|' +
  'in (?:revenue|sales|profit|savings|costs|funding|total|all)';
/** After a quantity: a unit, or a counted thing with at most two words before it. */
const COUNTS = new RegExp(
  `^(?: to [$£€]?\\d[\\d.,]*)?(?: ?%|\\+? (?:(?:${UNITS})${END}|(?:(?!(?:${NOT_ADJECTIVES})${END})\\p{L}[\\p{L}\\p{N}'’-]* ){0,2}` +
    `(?!(?:${NOT_ADJECTIVES}|${NOT_COUNTED})${END})\\p{Ll}[\\p{Ll}-]*(?<!ss|us|is)s${END}))`,
  'u',
);

/** How telephone numbers are grouped, as the number of digits in each group. */
const PHONE_GROUPS = new Set(
  '3-3-4 1-3-3-4 2-3-3-4 5-5 2-5-5 2-4-4 3-4-4 2-4-3-3 2-4-6'.split(' '),
);
/** How many groups the longest of them has. */
const MOST_GROUPS = 4;

/** One group of digits in a run, with what stands before it in the run. */
interface Digits {
  readonly gap: string;
  readonly digits: string;
}

/** What the words around a run of digits say it is. */
type Marked = 'contact' | 'figure' | 'nothing';

/** What stands between the names of a list. */
const NEXT = `(?:,${S}(?:and${S})?|${S}(?:and|&)${S})`;
const DOUBTFUL = `${DOUBTFUL_NAME}${END}${NOT_FIRM}${SURNAMES}`;

/** What follows the last of several joined names and shows that all of them are names. */
const JOINED_SIGN = `${S}(?:and${S}I|and${S}\\[name\\]|said|told|asked${S}me|suggested|agreed)(?![\\p{L}\\p{N}_])`;
/**
 * As in "Mark Obi and May and I": a name that is also a word, before a sure sign or before "and" and
 * another such name. The groups are its surnames and, when what follows is no sign by itself, the
 * "and".
 */
const JOINED_NAME = new RegExp(
  `${START}${DOUBTFUL_NAME}(${SURNAMES})(?=${JOINED_SIGN}|(${S}and${S})${DOUBTFUL_NAME}${END})`,
  'gu',
);

/** A stretch of a text that is replaced. */
interface Cut {
  readonly start: number;
  readonly end: number;
  readonly mark: string;
}

/** A stretch that was replaced: where its mark stands now, and where the stretch stood before. */
interface Taken extends Cut {
  readonly at: number;
}

/** A text on its way through the rules, and what they have taken from it, in order. */
interface Work {
  readonly text: string;
  readonly taken: readonly Taken[];
}

/** A text as the rules read it, and for each of its characters the place in the text it is made of. */
interface Reading {
  readonly text: string;
  readonly places: readonly number[];
}

/** Several names in a row. The first group is kept, and every name in the second is replaced. */
interface NameList {
  readonly list: RegExp;
  readonly name: RegExp;
}

/** As in "my colleagues Mei, Tom and Ravi". */
const COLLEAGUES: NameList = {
  list: new RegExp(
    `(${OWNER}${ROLE}s,?${S}(?:(?:were|are)${S})?)(${FULL_NAME}(?:${NEXT}${FULL_NAME})*)`,
    'gu',
  ),
  name: new RegExp(FULL_NAME, 'gu'),
};
/** As in "I told [name], Mark, May and Will": names that are also words, after a sure sign. */
const DOUBTFUL_LIST: NameList = {
  list: new RegExp(
    `((?:${START}${WITH_PERSON}${S}|\\[name\\]${NEXT}))(${DOUBTFUL}(?:${NEXT}(?:${DOUBTFUL}|\\[name\\]))*)`,
    'gu',
  ),
  name: new RegExp(`${START}${DOUBTFUL}`, 'gu'),
};

const NAMES: readonly Rule[] = [
  rule(
    NAME_MARK,
    FULL_NAME,
    `${OWNER}${ROLE}(?:,?${S}|${S}(?:is|was|called|named)${S}|${S}at(?:${S}\\p{Lu}\\p{L}+){1,3}(?:,|${S}(?:is|was))${S})`,
  ),
  rule(
    NAME_MARK,
    `(?!(?:${ADVERBS}|\\p{L}+ly)${END})\\p{Ll}[\\p{L}'’-]+(?=${S}(?:said|asked|told|wanted|thought|agreed|suggested|helped)${END})`,
    `${OWNER}${ROLE}${S}`,
  ),
  rule(
    NAME_MARK,
    FULL_NAME,
    `${START}(?:${anyCase('(?:(?:whose|his|her|their) name (?:is|was)|(?:he|she|they) (?:is|was|are|were) called|who (?:is|was) (?:called|named)|report(?:s|ed|ing)?(?: directly)? to)')}|` +
      `${OWNER}${ROLE}${APOSTROPHE}s${S}name${S}(?:is|was))${S}`,
  ),
  rule(
    NAME_MARK,
    FULL_NAME,
    `${START}${anyCase('(?:a|an|the|another|one|new|this)')}${S}(?:[\\p{L}-]+${S}){0,3}?${ROLE}${S}(?:called|named)${S}`,
  ),
  rule(
    NAME_MARK,
    `${FULL_NAME}(?!${S}(?:certified|trained|qualified|based|native)${END})`,
    `${START}(?:[Ii]${APOSTROPHE}?m|[Ii] am|${anyCase('(?:call|calls) me')}|${anyCase('my name')}${APOSTROPHE}s)${S}`,
  ),
  rule(
    NAME_MARK,
    `${FULL_NAME}|(?!(?:on|in|not|the|a|an|at|well|now|still|and|there|known)${END})[\\p{L}'’-]+` +
      `(?:${S}(?!(?:and|i)${END})\\p{L}+(?=$|[,.;!?\\n]|${S}(?:and|i|i${APOSTROPHE}m)${END}))?`,
    `${START}${anyCase('my name is')}${S}`,
  ),
  rule(
    NAME_MARK,
    `${BEFORE_SURNAME}${FULL_NAME}`,
    `${START}(?:Mr|Mrs|Ms|Miss|Mx|Mister|Dr|Doctor|Prof|Professor|Sir|Madam|Mdm|Uncle|Auntie|Aunt)\\.?${S}`,
  ),
  rule(
    NAME_MARK,
    `(?!(?:${SMALL}|said|asked|told|plan|drills?|sites?|tests?|failover|number|open|opened|merged|queue|reviews?)${END}|\\p{L}+ly${END})${BEFORE_SURNAME}\\p{Ll}{2,}${END}`,
    `${START}(?<!${START}(?:${anyCase('the|a|an|my|your|our|this|that|each|every')})${S})(?:[Mm]rs?|[Dd]r|[Pp]rof)\\.?${S}`,
  ),
  rule(NAME_MARK, `${FULL_NAME}(?=${S}and${S}I${END})`, `(?:^|[.!?]${S}|\\n)`),
  rule(NAME_MARK, FULL_NAME, `${START}${anyCase('(?:me|myself) and')}${S}`),
  rule(
    NAME_MARK,
    `${START}(?<!${START}(?:St|Saint|San|Santa|São|Sao)\\.?${S})${NOT_EMPLOYER}${FIRST_NAME}${END}${NOT_FIRM}${SURNAMES}`,
  ),
];

/**
 * Removes names and contact details from what a person said or typed, as far as they can be found.
 *
 * It goes by the words around a name, by a list of first names and by the shape of an address or a
 * number. It misses some: a rare name with nothing around it to announce it stays. Doing it twice
 * changes nothing more, so the page and the backend can both do it and hold the same words. A long
 * text made of links that are found one at a time is given up, and only `[contact]` is left of it.
 *
 * Characters that are not drawn hide nothing from it: it looks at copies of the text without them,
 * and takes what it finds there from the text itself. All that is not taken stays as it was written.
 *
 * @param text - What was said or typed.
 * @param options - What else is known.
 * @returns The text with `[name]` and `[contact]` in place of what was found.
 */
export function redact(text: string, options: RedactOptions = {}): string {
  return settle(text, options).text;
}

/**
 * Applies the rules until the text stops changing.
 *
 * Every pass that changes something removes a part of what was said, so it always ends. A text that
 * takes too much work is replaced as a whole, because what is left of it may still hold a name.
 *
 * @param text - What was said or typed.
 * @param options - What else is known.
 * @returns The text, which the rules leave as it is, and how many times they were applied.
 */
export function settle(
  text: string,
  { ownName = '' }: RedactOptions = {},
): { readonly text: string; readonly passes: number } {
  const own = ownNamePattern(ownName);
  let before = text.replace(BEFORE_ACCENT, '$1$3$2').normalize('NFC');
  let read = 0;
  for (let passes = 1; ; passes += 1) {
    const readings = readingsOf(before);
    const found = readings.flatMap((reading) => findIn(reading, own));
    const after = cutOut(before, joinCuts(found));
    if (after === before) {
      return { text: after, passes };
    }
    read += before.length * readings.length;
    if (passes >= MAX_PASSES && read >= MAX_READ) {
      return { text: CONTACT_MARK, passes };
    }
    before = after;
  }
}

/**
 * Makes the copies of a text that the rules read. There is one when every character of it is drawn.
 *
 * @param text - The text.
 */
function readingsOf(text: string): readonly Reading[] {
  // Whatever is replaced keeps its length, so that every place stays the same.
  const marked = text.replace(BLANK, ' ').replace(UNSEEN, (unseen) => PARTER.repeat(unseen.length));
  const parted = readAsBlanks(marked, AFTER_ADDRESS);
  const copies = CHOICES.map((isBlank) => readAsBlanks(parted, BETWEEN, isBlank));
  return Array.from(new Set(copies), (copy) => {
    const places: number[] = [];
    for (let place = 0; place < copy.length; place += 1) {
      if (copy[place] !== PARTER) {
        places.push(place);
      }
    }
    return { text: copy.replaceAll(PARTER, ''), places };
  });
}

/**
 * Puts blanks in the place of some characters that are not drawn.
 *
 * @param text - A copy of the text, with `PARTER` for each of them.
 * @param which - Which of them are looked at.
 * @param isBlank - Says for each, by its place among those, whether it is read as a blank.
 */
function readAsBlanks(
  text: string,
  which: RegExp,
  isBlank: (place: number) => boolean = () => true,
): string {
  let place = -1;
  return text.replace(which, (run) => {
    place += 1;
    return isBlank(place) ? ' '.repeat(run.length) : run;
  });
}

/**
 * Finds what is to be taken from a text by looking at one copy of it.
 *
 * @param reading - The copy.
 * @param own - The pattern of the person's own name, when it is known.
 * @returns The stretches of the text itself, in order.
 */
function findIn({ text, places }: Reading, own: RegExp | null): Cut[] {
  return applyAll(text, own).map(({ start, end, mark }) => ({
    start: places[start] ?? 0,
    end: (places[end - 1] ?? 0) + 1,
    mark,
  }));
}

/**
 * Joins stretches that overlap. The first of them gives the mark.
 *
 * @param cuts - The stretches, in any order.
 * @returns Stretches in order, none of which overlap.
 */
function joinCuts(cuts: readonly Cut[]): Cut[] {
  const joined: Cut[] = [];
  for (const cut of [...cuts].sort((one, other) => one.start - other.start)) {
    const last = joined.at(-1);
    if (last && cut.start < last.end) {
      joined[joined.length - 1] = { ...last, end: Math.max(last.end, cut.end) };
    } else {
      joined.push(cut);
    }
  }
  return joined;
}

/**
 * Replaces stretches of a text.
 *
 * @param text - The text.
 * @param cuts - The stretches, in order.
 */
function cutOut(text: string, cuts: readonly Cut[]): string {
  let left = '';
  let end = 0;
  for (const cut of cuts) {
    left += text.slice(end, cut.start) + cut.mark;
    end = cut.end;
  }
  return left + text.slice(end);
}

/**
 * Applies every rule once: contacts first, because a name in an address is part of the address.
 *
 * @param text - The text to look at.
 * @param own - The pattern of the person's own name, when it is known.
 * @returns What the rules take from it, in order.
 */
function applyAll(text: string, own: RegExp | null): readonly Taken[] {
  let left = applyRules({ text, taken: [] }, EMAILS);
  const mails = new Set(left.taken.map(({ start }) => start));
  left = applyRules(left, [...HANDLES, ...WEB]);
  left = take(left, findBareAddresses(left.text));
  left = applyRules(left, ADDRESSES);
  left = take(left, findHomes(left.text));
  left = applyRules(left, OFFICIAL);
  left = take(left, findLooselySpoken(left.text));
  left = take(left, findSpoken(left.text));
  left = take(
    left,
    matchesOf(left.text, DIGIT_RUN).flatMap(({ found, index }) =>
      findNumbers(found, index, left.text),
    ),
  );
  if (own) {
    left = take(left, findAll(left.text, own, NAME_MARK));
  }
  left = take(left, findListed(left.text, COLLEAGUES));
  left = applyRules(left, NAMES);
  left = take(left, findJoined(left.text, 'first names'));
  left = take(left, findListed(left.text, DOUBTFUL_LIST));
  left = take(left, findJoined(left.text, 'full names'));
  // Last, because a name, a street or a number after the slash may run on after a blank.
  return take(left, findAfterMail(left, mails)).taken;
}

/**
 * Replaces stretches of a text on its way, and keeps in mind where they stood at the start. A mark
 * that a stretch runs into goes with it.
 *
 * @param work - The text so far.
 * @param cuts - The stretches of the text so far, in order and apart from one another.
 */
function take(work: Work, cuts: readonly Cut[]): Work {
  if (cuts.length === 0) {
    return work;
  }
  const taken: Taken[] = [];
  let text = '';
  /** Where the text so far has been read to, and which mark in it comes next. */
  let done = 0;
  let next = 0;
  /** How far what is read stood from here at the start. */
  let shift = 0;
  const readTo = (end: number): void => {
    for (let mark = work.taken[next]; mark && mark.at < end; mark = work.taken[next]) {
      taken.push({ ...mark, at: text.length + mark.at - done });
      shift = mark.end - (mark.at + mark.mark.length);
      next += 1;
    }
    text += work.text.slice(done, end);
    done = end;
  };
  for (const cut of cuts) {
    readTo(cut.start);
    const start = cut.start + shift;
    let end = cut.end;
    for (let mark = work.taken[next]; mark && mark.at < cut.end; mark = work.taken[next]) {
      end = Math.max(end, mark.at + mark.mark.length);
      shift = mark.end - (mark.at + mark.mark.length);
      next += 1;
    }
    taken.push({ at: text.length, start, end: end + shift, mark: cut.mark });
    text += cut.mark;
    done = end;
  }
  readTo(work.text.length);
  return { text, taken };
}

/** A match of a pattern: all of it, its groups, and where it starts. */
interface Match {
  readonly found: string;
  readonly groups: readonly (string | undefined)[];
  readonly index: number;
}

/**
 * Lists the matches of a pattern. It goes through `replace`, which looks for all of them at once:
 * `matchAll` and `exec` make a pattern ready more than once, which for the long ones here takes three
 * times as long on the first text of a page.
 *
 * @param text - The text to look at.
 * @param pattern - A pattern that looks for every match, without names for its groups.
 */
function matchesOf(text: string, pattern: RegExp): Match[] {
  const matches: Match[] = [];
  text.replace(pattern, (found: string, ...rest: (string | number | undefined)[]) => {
    const groups = rest.slice(0, -2) as (string | undefined)[];
    matches.push({ found, groups, index: rest.at(-2) as number });
    return found;
  });
  return matches;
}

/**
 * Finds every match of a pattern.
 *
 * @param text - The text to look at.
 * @param pattern - The pattern.
 * @param mark - What to put in place of a match.
 */
function findAll(text: string, pattern: RegExp, mark: string): Cut[] {
  return matchesOf(text, pattern).map(({ found, index }) => ({
    start: index,
    end: index + found.length,
    mark,
  }));
}

/**
 * Finds web addresses that are written without a scheme.
 *
 * @param text - The text to look at.
 */
function findBareAddresses(text: string): Cut[] {
  return matchesOf(text, BARE_ADDRESS)
    .filter(
      ({ found, groups: [host = ''] }) =>
        found !== host || !(NOT_ADDRESSES.has(host.toLowerCase()) || CODE.test(host)),
    )
    .map(({ found, index }) => ({
      start: index,
      end: index + found.length,
      mark: CONTACT_MARK,
    }));
}

/**
 * Finds the marks of addresses of mail that a slash and more follow, each with what follows it. A
 * mark that the text came with is left alone, so that doing it twice changes nothing more.
 *
 * @param work - The text so far.
 * @param mails - Where the addresses of mail started in the text at the start.
 */
function findAfterMail({ text, taken }: Work, mails: ReadonlySet<number>): Cut[] {
  const marks = new Set(taken.filter(({ start }) => mails.has(start)).map(({ at }) => at));
  return findAll(text, AFTER_MAIL, CONTACT_MARK).filter(({ start }) => marks.has(start));
}

/**
 * Finds the parts of an address in the sentences that are about where somebody lives.
 *
 * @param text - The text to look at.
 */
function findHomes(text: string): Cut[] {
  return matchesOf(text, /[^.!?\n]+/g)
    .filter(({ found }) => HOME.test(found))
    .flatMap(({ found, index }) =>
      moveCuts(applyRules({ text: found, taken: [] }, HOME_PARTS).taken, index),
    );
}

/**
 * Tells where stretches of a part of a text stand in the whole of it.
 *
 * @param cuts - The stretches.
 * @param by - Where the part starts.
 */
function moveCuts(cuts: readonly Cut[], by: number): Cut[] {
  return cuts.map(({ start, end, mark }) => ({ start: start + by, end: end + by, mark }));
}

/**
 * Finds every name of each list.
 *
 * @param text - The text to look at.
 * @param names - What such a list looks like, and a name in it.
 */
function findListed(text: string, { list, name }: NameList): Cut[] {
  return matchesOf(text, list).flatMap(({ groups: [before = '', names = ''], index }) =>
    moveCuts(findAll(names, name, NAME_MARK), index + before.length),
  );
}

/**
 * Finds names that are also words and are joined to one another by "and" up to a sure sign. It goes
 * from the last to the first, so that a chain of any length is taken at once.
 *
 * @param text - The text to look at.
 * @param through - Which names a chain may run through. Lists are looked for between the two, because
 *   a name that stands in a list ends where the list says.
 */
function findJoined(text: string, through: 'first names' | 'full names'): Cut[] {
  const cuts: Cut[] = [];
  let sure = -1;
  for (const { found, groups, index } of matchesOf(text, JOINED_NAME).reverse()) {
    const [surnames, and] = groups;
    const end = index + found.length;
    if (and === undefined || end + and.length === sure) {
      cuts.push({ start: index, end, mark: NAME_MARK });
      sure = through === 'full names' || surnames === '' ? index : -1;
    }
  }
  return cuts.reverse();
}

/**
 * Applies rules one after another.
 *
 * @param work - The text so far.
 * @param rules - The rules, in order.
 */
function applyRules(work: Work, rules: readonly Rule[]): Work {
  return rules.reduce(
    (left, { pattern, mark }) =>
      take(
        left,
        matchesOf(left.text, pattern).map(({ found, groups: [before = ''], index }) => ({
          start: index + before.length,
          end: index + found.length,
          mark,
        })),
      ),
    work,
  );
}

/**
 * Finds telephone numbers whose digits are spoken as words, with a hesitation or a few written digits
 * among them, where a number is due. "Double two" is two digits.
 *
 * @param text - The text to look at.
 */
function findLooselySpoken(text: string): Cut[] {
  return findAll(text, LOOSE_SPOKEN_RUN, CONTACT_MARK).filter(({ start, end }) => {
    const run = text.slice(start, end);
    const said = countSpoken(run);
    const written = run.replace(/\D/g, '').length;
    return (
      said >= MIN_SPOKEN &&
      said + written >= MIN_DIGITS &&
      REACHES.test(text.slice(Math.max(0, start - 80), start))
    );
  });
}

/**
 * Finds telephone numbers whose digits are all spoken as words, wherever they stand.
 *
 * @param text - The text to look at.
 */
function findSpoken(text: string): Cut[] {
  return findAll(text, SPOKEN_RUN, CONTACT_MARK).filter(
    ({ start, end }) => countSpoken(text.slice(start, end)) >= MIN_DIGITS,
  );
}

/**
 * Counts the digits that are spoken as words. "Double" adds one to the digit after it and "triple"
 * two. "Hundred" adds none, or three round numbers would be enough.
 *
 * @param run - Words for digits, with what may stand between them.
 */
function countSpoken(run: string): number {
  const words = run.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.reduce(
    (total, word) => total + (NO_DIGITS.has(word) ? 0 : word === 'triple' ? 2 : 1),
    0,
  );
}

/**
 * Finds the telephone numbers in a run of digits, by the rule above `GAP`.
 *
 * @param run - The digits, with the marks between them.
 * @param at - Where the run starts.
 * @param text - The whole text, for the words around the run.
 */
function findNumbers(run: string, at: number, text: string): Cut[] {
  const before = text.slice(Math.max(0, at - 80), at);
  if (run.replace(/\D/g, '').length < MIN_DIGITS) {
    return [];
  }
  const groups = Array.from(run.matchAll(/(\D*)(\d+)/g), ([, gap = '', digits = '']) => ({
    gap,
    digits,
  }));
  if (THING.test(before)) {
    return findAfterFigure(groups, at);
  }
  const marked = readWords(before, text.slice(at + run.length, at + run.length + 80), groups);
  if (isMachine(groups) || (marked !== 'contact' && isThousands(groups))) {
    return [];
  }
  const afterFigure = marked === 'figure' ? findAfterFigure(groups, at) : [];
  if (afterFigure.length > 0) {
    return afterFigure;
  }
  const cuts: Cut[] = [];
  let place = at;
  for (let start = 0; start < groups.length; ) {
    const dated = isDate(groups.slice(start, start + 3)) ? 3 : 0;
    const taken = dated === 0 ? countTaken(groups, start, marked) : 0;
    const count = taken || dated || 1;
    const read = groups.slice(start, start + count);
    const end = read.reduce((sum, { gap, digits }) => sum + gap.length + digits.length, place);
    if (taken > 0) {
      // The mark at the front of a run belongs to the number. The one between two is kept.
      const kept = start === 0 ? 0 : (read[0]?.gap.length ?? 0);
      cuts.push({ start: place + kept, end, mark: CONTACT_MARK });
    }
    place = end;
    start += count;
  }
  return cuts;
}

/**
 * Finds a telephone number that stands after the figure that some words announce, as in "room 5 9123
 * 4567" and "about 5 9123 4567". What the words say is said of the first group alone.
 *
 * @param groups - The run, which starts with the figure.
 * @param at - Where the run starts.
 */
function findAfterFigure(groups: readonly Digits[], at: number): Cut[] {
  const [first, second] = groups;
  if (!first || !second || !/^[ \u00a0]/.test(second.gap)) {
    return [];
  }
  const count = countTaken(groups, 1, 'nothing');
  if (count === 0) {
    return [];
  }
  const ended = at + first.gap.length + first.digits.length;
  const end = groups
    .slice(1, 1 + count)
    .reduce((sum, { gap, digits }) => sum + gap.length + digits.length, ended);
  return [{ start: ended + second.gap.search(/[^ \u00a0]|$/), end, mark: CONTACT_MARK }];
}

/**
 * Asks the words around a run of digits what it is.
 *
 * @param before - The text before the run.
 * @param after - The text after it.
 * @param groups - The run.
 */
function readWords(before: string, after: string, groups: readonly Digits[]): Marked {
  if (REACHES.test(before)) {
    return 'contact';
  }
  if (COUNTS.test(after)) {
    return 'figure';
  }
  if (CALLS.test(before)) {
    return 'contact';
  }
  const isPair = groups.length === 2 && HAS_DASH.test(groups[1]?.gap ?? '');
  const isRange = STARTS_RANGE.test(before) && (isPair || ENDS_RANGE.test(after));
  return MEASURES.test(before) || isRange ? 'figure' : 'nothing';
}

/**
 * Counts how many groups, from one on, are a telephone number.
 *
 * @param groups - The run.
 * @param start - The group to start from.
 * @param marked - What the words around the run say.
 * @returns The number of groups, or 0 when none starts here.
 */
function countTaken(groups: readonly Digits[], start: number, marked: Marked): number {
  if (start > 0 && groups[start]?.gap === '.') {
    return 0;
  }
  let upToMost = 0;
  let total = 0;
  for (const { digits } of groups.slice(start, start + MAX_DIGITS + 2)) {
    total += digits.length;
    if (total > MAX_DIGITS + 2) {
      break;
    }
    upToMost += 1;
  }
  let left =
    total > MAX_DIGITS + 2 ? total - (groups[start + upToMost]?.digits.length ?? 0) : total;
  for (let count = upToMost; count > 0 && left >= MIN_DIGITS; count -= 1) {
    const some = groups.slice(start, start + count);
    left -= groups[start + count - 1]?.digits.length ?? 0;
    const looksRight =
      marked === 'figure'
        ? hasOwnSign(some)
        : hasOwnSign(some) ||
          (hasPhoneShape(some, count === groups.length) && !looksLikeFigure(some));
    if (looksRight) {
      return count;
    }
  }
  const announced = groups.slice(start, start + upToMost);
  return marked === 'contact' && joinDigits(announced).length >= MIN_DIGITS ? upToMost : 0;
}

/** Writes the digits of some groups without what stands between them. */
function joinDigits(groups: readonly Digits[]): string {
  return groups.map(({ digits }) => digits).join('');
}

/** Writes how many digits each group has, as in "3-3-4", or nothing for more groups than a number has. */
function sayLengths(groups: readonly Digits[]): string {
  return groups.length > MOST_GROUPS ? '' : groups.map(({ digits }) => digits.length).join('-');
}

/** Tells a number written as only a telephone or social security number is, whatever is around it. */
function hasOwnSign(groups: readonly Digits[]): boolean {
  const [first] = groups;
  if (first?.gap.includes('+') === true) {
    const { length } = joinDigits(groups);
    if (length >= 8 && length <= MAX_DIGITS) {
      return true;
    }
  }
  if (
    (first?.digits.length ?? 0) > 1 &&
    /^(?:00[1-9]\d{7,14}|0[1-9]\d{7,9})$/.test(joinDigits(groups))
  ) {
    return true;
  }
  const isPunctuated = groups.slice(1).some(({ gap }) => /[^\s]/.test(gap));
  return (
    /^(?:(?:1-)?3-3-4|3-2-4)$/.test(sayLengths(groups)) && isPunctuated && !looksLikeFigure(groups)
  );
}

/**
 * Tells whether digits are grouped as those of a telephone number, for want of any word.
 *
 * @param groups - The digits.
 * @param isAll - Whether nothing else is in the run. Digits one by one count only then, or a
 *   countdown would be taken.
 */
function hasPhoneShape(groups: readonly Digits[], isAll: boolean): boolean {
  const isEight = (): boolean => /^[689]\d{7}$/.test(joinDigits(groups));
  if (groups.length === 1) {
    return (
      isEight() ||
      /^(?:[2-9]\d{9}|[1-9]\d{10}|(?!(?:19|20)\d\d[01])[1-9]\d{11})$/.test(joinDigits(groups))
    );
  }
  if (groups.every(({ digits }) => digits.length === 1)) {
    return isAll && (isEight() || (groups.length >= 10 && groups.length <= 12));
  }
  const lengths = sayLengths(groups);
  return (
    (lengths === '4-4' && isEight()) ||
    (lengths === '3-4' && HAS_DASH.test(groups[1]?.gap ?? '')) ||
    PHONE_GROUPS.has(lengths)
  );
}

/** Tells a round number, several round numbers and a range such as 8000-8999. */
function looksLikeFigure(groups: readonly Digits[]): boolean {
  if (groups.length === 1) {
    return /000$/.test(joinDigits(groups));
  }
  const [low, high] = groups.map(({ digits }) => digits);
  const isRange =
    groups.length === 2 &&
    /00$/.test(low ?? '') &&
    /99$/.test(high ?? '') &&
    Number(low) < Number(high);
  return isRange || groups.every(({ digits }) => /(?:^\d{0,2}0|00)$/.test(digits));
}

/** Tells the address of a machine, such as 192.168.100.200. */
function isMachine(groups: readonly Digits[]): boolean {
  return (
    groups.length === 4 &&
    groups.slice(1).every(({ gap }) => gap === '.') &&
    groups.every(({ digits }) => Number(digits) <= 255 && !/^0\d/.test(digits))
  );
}

/** Tells thousands written in groups of three, such as 10 000 000. */
function isThousands(groups: readonly Digits[]): boolean {
  const [first, ...rest] = groups;
  return (
    rest.length > 0 &&
    first !== undefined &&
    /^[1-9]\d{0,2}$/.test(first.digits) &&
    first.gap === '' &&
    rest.every(({ gap, digits }) => digits.length === 3 && !/\S/.test(gap))
  );
}

/** Tells a date such as 2023-10-14 or 14.10.2023. */
function isDate(groups: readonly Digits[]): boolean {
  const [, second, third] = groups;
  const written = groups.map(({ digits }) => digits).join('-');
  return (
    second?.gap === third?.gap &&
    /^(?:(?:19|20)\d\d-[01]?\d-[0-3]?\d|[0-3]?\d-[0-3]?\d-(?:19|20)\d\d)$/.test(written)
  );
}

/**
 * Builds the pattern for the person's own name: any part of it, or several in a row.
 *
 * A part that is also a word, such as "Will", counts only with a capital. A part that is a small
 * word, such as "So", counts only with a capital inside a sentence, or within the whole name.
 * The marks are left alone, or somebody called "Name" would be marked again in every pass.
 *
 * @param ownName - The name as typed.
 * @returns The pattern, or null when no name was given.
 */
function ownNamePattern(ownName: string): RegExp | null {
  const parts = ownName.normalize('NFC').match(/[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu) ?? [];
  if (parts.length === 0) {
    return null;
  }
  const small = new Set(SMALL_WORDS.trim().split(/\s+/));
  const words = new Set([...DOUBTFUL_NAMES.trim().split(/\s+/), 'le', 'la']);
  const halves = parts.filter((part) => part.includes('-')).flatMap((part) => part.split('-'));
  const forms = [...parts, ...halves]
    .filter((part) => part.length > 1)
    .map((part) => {
      const word = part.toLowerCase();
      if (small.has(word)) {
        return `(?<=[\\p{L}\\p{N},;:]${S})${capitalise(part)}`;
      }
      return words.has(word) ? capitalise(part) : inAnyCase(part);
    });
  const whole = parts.map(inAnyCase).join('\\s+');
  const any = [whole, ...forms].join('|');
  return new RegExp(`${START}(?!(?:name|contact)\\])(?:${any})(?:${S}(?:${any}))*${END}`, 'gu');
}

/**
 * Makes a pattern for a name with a capital first letter.
 *
 * @param name - One part of a name.
 */
function capitalise(name: string): string {
  const [first = '', ...rest] = name;
  return (
    withAccents(first.toUpperCase()) +
    rest.map((letter) => withAccents(letter.toLowerCase())).join('')
  );
}

/**
 * Makes a pattern for a name in any mix of small letters and capitals, in any alphabet. A hyphen may
 * also be a space or left out, and an apostrophe may be left out.
 *
 * @param name - One part of a name, which holds letters, apostrophes and hyphens only.
 */
function inAnyCase(name: string): string {
  return Array.from(name, (letter) => {
    if (letter === '-') {
      return '[ -]?';
    }
    if (/['’]/.test(letter)) {
      return `${APOSTROPHE}?`;
    }
    const forms = new Set([letter, letter.toLowerCase(), letter.toUpperCase()].map(withAccents));
    return `(?:${[...forms].join('|')})`;
  }).join('');
}
