const NAME_MARK = '[name]';
const CONTACT_MARK = '[contact]';

/**
 * The most times the rules are applied. A name that is found can show that its neighbour is one too,
 * so they are applied until nothing changes. Ordinary text settles in two or three; the bound only
 * makes sure that it ends.
 */
export const MAX_PASSES = 10;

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
  mr mrs ms mx dr prof
  cantonese tamil christian muslim jewish hindu buddhist catholic
`;

/** Small words that are also names. In a person's own name they count only beside the rest of it. */
const SMALL_WORDS = `
  a an and are as at be but by can did do for go had has he her him his how i if in is it its la le long
  man me my no not now of on one or our out see she so the then they to too up us was we who you
`;

/** Web endings that may follow a dot anywhere. */
const ENDINGS =
  'com|org|net|edu|gov|info|biz|io|ai|dev|app|co|uk|sg|au|nz|ca|ie|eu|de|fr|es|nl|se|ch|dk|pl|pt|' +
  'jp|kr|cn|hk|tw|vn|ph|br|mx|za|ng|ke|gh|ae|tech|xyz|online|site';
/** Web endings that are also words, or parts of file names. They need a path after them. */
const WORDY_ENDINGS = 'me|in|is|it|to|us|be|so|no|at|my|gg|tv|ly|page|link|blog';
/** Names of software that look like web addresses. */
const SOFTWARE = new Set(['asp.net', 'ado.net', 'vb.net', 'ml.net', 'socket.io', 'draw.io']);

/** A few spaces. Never a line break, because a name does not run on to the next line. */
const S = '[ \\t]{1,5}';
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

/**
 * Turns a list of words into a pattern that matches one of them.
 *
 * @param list - Words with white space between them, in small letters.
 * @param form - `capital` for a capital first letter only, `either` for that or small letters. Words
 *   all in capitals never match: they are mostly abbreviations.
 */
function oneOf(list: string, form: 'capital' | 'either'): string {
  const words = list.trim().split(/\s+/);
  return `(?:${words
    .map((word) => {
      const first = word.charAt(0);
      const capital = first.toUpperCase();
      return (form === 'capital' ? capital : `[${first}${capital}]`) + word.slice(1);
    })
    .join('|')})`;
}

/** A word with a capital that could be a name. */
const CAPITAL =
  `(?!(?:${oneOf(NOT_NAMES, 'capital')}|\\p{Lu}{2,})${END})` +
  `\\p{Lu}\\p{L}+(?:${APOSTROPHE}\\p{Lu}\\p{L}+|-\\p{L}+)*${END}`;
const SURNAMES = `(?:${S}(?:(?:van|von|der|den|de|da|del|dos|bin|binte|al|el)${S})*${CAPITAL}){0,2}`;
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
    'team lead|tech lead|team leader|director|cofounder|co-founder|founder|friend|wife|husband|brother|' +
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

const LABEL = '[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,62})';
const DOT = `(?:\\.|${S}${anyCase('dot')}${S})`;
const SPOKEN_DOT = `${S}${anyCase('dot')}${S}`;
const DOMAIN = `${LABEL}(?:${DOT}${LABEL}){0,4}?${DOT}${anyCase(`(?:${ENDINGS})`)}(?:${DOT}${anyCase('(?:uk|sg|au|nz|za|jp|kr|br)')})?`;
const LOCAL_JOIN = `(?:[._+-]|${S}${anyCase('(?:dot|underscore|dash|hyphen|plus)')}${S})`;
/** The rest of a web address, without the punctuation that ends a sentence. */
const PATH = '(?:[/?#](?:[^\\s<>"]*[^\\s<>".,;:!?)\\]\'’])?)?';

const STREET =
  '(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Court|Ct|Crescent|Way|Place|Square|Sq|Terrace|' +
  'Boulevard|Blvd|Parkway|Pkwy|Gardens|Grove|Hill|Row|Mews|Highway|Quay|Walk|Rise|Parade)';
const PLACE_WORD = "(?:\\p{Lu}[\\p{L}'’-]*|\\d{1,3}(?:st|nd|rd|th))";
const STREET_NAME = `(?!Google${S}Drive)(?:${PLACE_WORD}${S}){1,4}${STREET}${END}`;
/** Postcodes of the United Kingdom, the United States with a state, and Singapore with its name. */
const POSTCODE =
  `(?:${START}[A-Z]{1,2}\\d[A-Z\\d]? ?\\d(?!GB|TB)[ABD-HJLNP-UW-Z]{2}${END}|` +
  `${START}[A-Z]{2} \\d{5}(?:-\\d{4})?${END}|${START}Singapore \\d{6}${END})`;
const DWELLING = `(?:${anyCase('(?:flat|apartment|apt|unit|suite|block|blk|number|no)')}\\.?${S}\\p{L}?\\d{1,5}\\p{L}?|#\\d{1,3}-\\d{1,5})`;

const DIGIT_WORD = `(?:${anyCase('(?:double|triple)')}${S})?${anyCase(
  '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?: hundred)?',
)}`;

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

const EMAILS: readonly Rule[] = [
  rule(CONTACT_MARK, `${START}[\\p{L}\\p{N}._%+'-]{1,64}@${LABEL}(?:\\.${LABEL})+`),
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
    `(?:(?:${DWELLING},?${S})?(?<![\\p{L}\\p{N}_.,-])(?<!${START}[Ii]n${S})\\d{1,5}\\p{L}?(?:[-/]\\d{1,5})?|${DWELLING}),?${S}${STREET_NAME}` +
      `(?:${S}\\d{1,3}${END})?(?:,?${S}${DWELLING})?` +
      `(?:,${S}${PLACE_WORD}(?:${S}${PLACE_WORD})?(?=[ \\t]*(?:$|[,.;!?\\n]|${POSTCODE})))?` +
      `(?:,?[ \\t]*${POSTCODE})?`,
    START,
  ),
  rule(
    CONTACT_MARK,
    `\\d{1,5}\\p{L}?${S}(?:(?!(?:miles|minutes|mins|hours|years|months|km|metres|meters|down|the|from|on)${END})\\p{L}+${S}){1,3}?` +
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
  rule(CONTACT_MARK, `${START}(?:${DWELLING}|${STREET_NAME})${END}`),
];

const NUMBER = '\\d(?:[ ().-]{0,3}\\d)';
const NOT_IN_NUMBER = '(?<![\\p{L}\\p{N}.,/-])(?<!\\d )';
const AFTER_NUMBER = '(?![\\p{L}\\p{N}]|[.,/-]\\d| \\d)';
const PHONES: readonly Rule[] = [
  rule(CONTACT_MARK, `(?<![\\p{L}\\p{N}])\\+[ (]{0,2}${NUMBER}{7,14}`),
  rule(CONTACT_MARK, `${NOT_IN_NUMBER}\\(?0\\d(?:[ ()-]{0,2}\\d){7,9}${AFTER_NUMBER}`),
  rule(
    CONTACT_MARK,
    `${NOT_IN_NUMBER}(?:1[ .-])?(?:\\(\\d{3}\\) ?|\\d{3}[ .-])\\d{3}[ .-]\\d{4}${AFTER_NUMBER}`,
  ),
  rule(CONTACT_MARK, `${NOT_IN_NUMBER}[689]\\d{3}[ -]\\d{4}${AFTER_NUMBER}`),
  rule(
    CONTACT_MARK,
    `${NUMBER}{6,14}${AFTER_NUMBER}`,
    `${START}${anyCase(
      '(?:my number|(?:phone|mobile|cell|whatsapp)(?: number)?|(?:call|text|ring|reach) me)',
    )}(?:${S}(?:is|was|on|at)|${APOSTROPHE}s|:)${S}`,
  ),
  rule(
    CONTACT_MARK,
    `${START}(?:${anyCase('plus')}${S})?${DIGIT_WORD}(?:[ ,-]{1,3}${DIGIT_WORD}){6,}${END}`,
  ),
];

/** What stands between the names of a list. */
const NEXT = `(?:,${S}(?:and${S})?|${S}(?:and|&)${S})`;
const DOUBTFUL = `${oneOf(DOUBTFUL_NAMES, 'capital')}${END}${NOT_FIRM}${SURNAMES}`;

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
    `${START}(?:${anyCase('(?:whose name (?:is|was)|who (?:is|was) (?:called|named)|report(?:s|ed|ing)?(?: directly)? to)')}|` +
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
    FULL_NAME,
    `${START}(?:Mr|Mrs|Ms|Miss|Mx|Mister|Dr|Doctor|Prof|Professor|Sir|Madam|Uncle|Auntie|Aunt)\\.?${S}`,
  ),
  rule(NAME_MARK, `${FULL_NAME}(?=${S}and${S}I${END})`, `(?:^|[.!?]${S}|\\n)`),
  rule(NAME_MARK, FULL_NAME, `${START}${anyCase('(?:me|myself) and')}${S}`),
  rule(
    NAME_MARK,
    `${START}(?<!${START}(?:St|Saint)\\.?${S})${NOT_EMPLOYER}${oneOf(FIRST_NAMES, 'either')}${END}${NOT_FIRM}${SURNAMES}`,
  ),
  rule(
    NAME_MARK,
    `${START}${oneOf(DOUBTFUL_NAMES, 'capital')}${SURNAMES}` +
      `(?=${S}(?:and${S}I|and${S}\\[name\\]|said|told|asked${S}me|suggested|agreed)(?![\\p{L}\\p{N}_]))`,
  ),
];

/**
 * Removes names and contact details from what a person said or typed, as far as they can be found.
 *
 * It goes by the words around a name, by a list of first names and by the shape of an address or a
 * number. It misses some: a rare name with nothing around it to announce it stays. Doing it twice
 * changes nothing more, so the page and the backend can both do it and hold the same words.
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
 * @param text - What was said or typed.
 * @param options - What else is known.
 * @returns The text, and how many times the rules were applied. The last time changed nothing, unless
 *   that was `MAX_PASSES` times.
 */
export function settle(
  text: string,
  { ownName = '' }: RedactOptions = {},
): { readonly text: string; readonly passes: number } {
  const own = ownNamePattern(ownName);
  let before = text.normalize('NFC');
  for (let passes = 1; ; passes += 1) {
    const after = applyAll(before, own);
    if (after === before || passes === MAX_PASSES) {
      return { text: after, passes };
    }
    before = after;
  }
}

/**
 * Applies every rule once: contacts first, because a name in an address is part of the address.
 *
 * @param text - The text to change.
 * @param own - The pattern of the person's own name, when it is known.
 */
function applyAll(text: string, own: RegExp | null): string {
  let left = applyRules(text, [...EMAILS, ...WEB]);
  left = left.replace(BARE_ADDRESS, (whole: string, host: string) =>
    SOFTWARE.has(host.toLowerCase()) ? whole : CONTACT_MARK,
  );
  left = applyRules(left, ADDRESSES);
  left = left.replace(/[^.!?\n]+/g, (sentence) =>
    HOME.test(sentence) ? applyRules(sentence, HOME_PARTS) : sentence,
  );
  left = applyRules(left, PHONES);
  if (own) {
    left = left.replace(own, NAME_MARK);
  }
  left = applyList(left, COLLEAGUES);
  left = applyRules(left, NAMES);
  return applyList(left, DOUBTFUL_LIST);
}

/**
 * Replaces every name of each list.
 *
 * @param text - The text to change.
 * @param names - What such a list looks like, and a name in it.
 */
function applyList(text: string, { list, name }: NameList): string {
  return text.replace(
    list,
    (_whole, before: string, found: string) => before + found.replace(name, NAME_MARK),
  );
}

/**
 * Applies rules one after another.
 *
 * @param text - The text to change.
 * @param rules - The rules, in order.
 */
function applyRules(text: string, rules: readonly Rule[]): string {
  return rules.reduce((left, { pattern, mark }) => left.replace(pattern, `$1${mark}`), text);
}

/**
 * Builds the pattern for the person's own name: any part of it, or several in a row.
 *
 * A part that is also a word, such as "Will", counts only with a capital. A part that is a small
 * word, such as "So", counts only within the whole name.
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
  const words = new Set(DOUBTFUL_NAMES.trim().split(/\s+/));
  const forms = parts
    .filter((part) => part.length > 1 && !small.has(part.toLowerCase()))
    .flatMap((part) => [part, part.normalize('NFD').replace(/\p{M}/gu, '')])
    .map((part) => (words.has(part.toLowerCase()) ? capitalise(part) : inAnyCase(part)));
  const whole = parts.map(inAnyCase).join('\\s+');
  const any = [whole, ...forms].join('|');
  return new RegExp(`${START}(?:${any})(?:${S}(?:${any}))*${END}`, 'gu');
}

/**
 * Writes a name with a capital first letter.
 *
 * @param name - One part of a name.
 */
function capitalise(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

/**
 * Makes a pattern for a name in any mix of small letters and capitals, in any alphabet.
 *
 * @param name - One part of a name, which holds letters, apostrophes and hyphens only.
 */
function inAnyCase(name: string): string {
  return Array.from(name, (letter) => {
    const forms = new Set([letter, letter.toLowerCase(), letter.toUpperCase()]);
    return forms.size === 1 ? letter : `(?:${[...forms].join('|')})`;
  }).join('');
}
