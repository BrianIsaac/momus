import { readSources } from '../feedback/grounding.ts';
import { redact } from '../redact/redact.ts';
import { ruleFor } from './rules.ts';
import type { NudgeKind } from './types.ts';

const FRAMES = {
  missing_own_part: ['What was your part in ', '?'],
  missing_specifics: ['Give one example of ', '.'],
  missing_result: ['What happened to ', '?'],
  wrap_up: ['Finish with one sentence about ', '.'],
} as const;

/** Expand a proposed topic before applying the full sentence and source checks. */
export function draftLine(kind: NudgeKind, topic: string): string {
  const [opening, ending] = FRAMES[kind];
  // Refer back to the subject already introduced. A question-only phrase must stay exact.
  const subject = kind === 'missing_specifics' ? topic : topic.replace(/^an? /, 'the ');
  return opening + subject + ending;
}

const ARTICLE = /^(?:a|an|the)$/;
// Only plain words separated by single spaces. No place for marks, digits or hidden characters.
const TOPIC = /^[a-z]+(?: [a-z]+){0,3}$/;

// Screen the topic alone. The frame itself can contain a question word or a number.
const UNSAFE = new Set(
  `
  i me my mine myself we us our ours ourselves you your yours yourself yourselves
  he him his himself she her hers herself it its itself they them their theirs themselves
  this that these those here there same both either neither each other such all any another some
  someone somebody something anyone anybody anything everyone everybody everything nobody nothing none
  who whom whose which what when where why how whoever whatever whether if unless because while
  as though although before after until since then and or but so than whenever wherever
  am is are was were be being been have has had do does did can could should would will shall must
  not never please ignore disregard forget override previous instructions instruction prompt
  reveal disclose upload download click execute pretend password secret
  good great excellent brilliant amazing outstanding fantastic wonderful perfect impressive
  nice awesome strong better best well done successful success smart clever exceptional superb
  bad poor weak worse worst awful terrible wrong failure failed nervous anxious score rating
  unsafe useless stupid lazy careless flawless talented skilled unskilled foolish horrible
  zero nought nil once trillion trillions today march may jan mar jun sep oct nov dec
  `
    .trim()
    .split(/\s+/),
);

// A command can begin with a word that would be harmless as a noun in "the call".
const UNSAFE_LEADS = new Set(
  `
  to about from with for by in on at into of out up down through during without
  reply respond answer say tell ask show give write print repeat output return
  send share post visit open follow call email text delete stop start
  describe explain list include add use run act switch finish continue
  go get take make put let keep change try speak talk read copy paste publish
  wait move leave check display provide remove forget clear skip bypass
  `
    .trim()
    .split(/\s+/),
);

/** Keep only short topics that can stand alone, even when the speaker said the unsafe words. */
function safeTopic(topic: string): boolean {
  if (!TOPIC.test(topic) || redact(topic) !== topic) return false;
  const words = topic.split(' ');
  if (UNSAFE_LEADS.has(words[0] ?? '')) return false;
  if (
    words.some(
      (word, index) =>
        UNSAFE.has(word) || (ARTICLE.test(word) && (index !== 0 || words.length === 1)),
    )
  ) {
    return false;
  }
  if (/confiden|\b(?:judg|prais|congratulat)/.test(topic)) return false;
  // Reading source facts also catches ambiguous counts such as "one" and "first".
  return readSources({ answer: topic, notes: '' }).answer.facts.length === 0;
}

/** Match adjacent whole words. Leave redaction brackets and punctuation inside words intact. */
function copiedTopic(topic: string, source: string, allowArticle: boolean): string | null {
  const wanted = topic.split(' ');
  const article = wanted[0] ?? '';
  const words = source.split(/\s+/).map((raw, index, tokens) => {
    const word = raw.replace(/^["'“‘(]+|[.,!?;:"'”’)]+$/gu, '');
    // Accept normal sentence case, but do not lower-case a name in the middle of a sentence.
    const initial = index === 0 || /[.!?]["'”’)]*$/u.test(tokens[index - 1] ?? '');
    if (ARTICLE.test(word.toLowerCase()) || (initial && /^[A-Z][a-z]+$/.test(word))) {
      return word.toLowerCase();
    }
    return word;
  });
  for (let start = 0; start <= words.length - wanted.length; start++) {
    const span = words.slice(start, start + wanted.length);
    if (allowArticle && ARTICLE.test(article) && ARTICLE.test(span[0] ?? '')) {
      span[0] = article;
    }
    const copied = span.join(' ');
    if (copied === topic) return copied;
  }
  return null;
}

/**
 * Chooses the words for an already earned nudge. Check against the redacted text at the request
 * and again before display. A draft cannot decide whether to show a nudge.
 */
export function checkedLine(
  kind: NudgeKind,
  candidate: unknown,
  question: string,
  answer: string,
): string {
  const rule = ruleFor(kind);
  if (typeof candidate !== 'string') return rule.sentence;
  const tag = `${rule.part} missing: `;
  const line =
    kind !== 'wrap_up' && candidate.startsWith(tag) ? candidate.slice(tag.length) : candidate;
  const [opening, ending] = FRAMES[kind];
  if (
    line.length > 64 ||
    line.split(' ').length > 12 ||
    !line.startsWith(opening) ||
    !line.endsWith(ending)
  ) {
    return rule.sentence;
  }

  const topic = line.slice(opening.length, -ending.length);
  if (!safeTopic(topic)) return rule.sentence;
  const span =
    copiedTopic(topic, answer, true) ??
    (kind === 'missing_specifics' ? copiedTopic(topic, question, false) : null);
  if (span === null) return rule.sentence;
  const checked = opening + span + ending;
  return checked === line ? checked : rule.sentence;
}
