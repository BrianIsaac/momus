# Handover: redaction settles, and the backend redacts every stored question (25 December 2026)

Status: complete. This branch carries the one of `backend-consent-2026-12-25.md` ("the first handover") and lands in its place.
What that handover says about the stated yes to the microphone holds as it stands.

## Replaced

| Fault | Old | New |
|---|---|---|
| 1 | Up to about 0.7 seconds, for a text made to be slow. | About 2 seconds, for a text built to be slow. That is more than the one second a mutation may run, so such a save would fail and keep nothing. No ordinary answer comes near it. |
| 1 | Convex allows a mutation one second of its own work. The slowest text found stays under that on a laptop. It was not measured on Convex. A save that takes too long there would fail, and nothing of it would be kept. | Convex allows a mutation one second of its own work. A text built to be slow (long runs of "-al-" and Chinese characters, then "com." 120 times) took about 2 seconds on a laptop, as it did before this change. A save that takes too long would fail, and nothing of it would be kept. Ordinary text of the same length takes under 50 ms. |

## Not replaced

| Fault | Old | Words that do not hold | Run |
|---|---|---|---|
| 2 | It takes a text of thousands of characters with a chain of about ten or more such links. | It takes a chain of more than ten such links, and the shorter the text the longer the chain must be: about ten links in 10,000 characters, and more than a hundred in 600. | `'I shipped it and it held. '` repeated and cut to 9,959 characters, a space, then `'@a_1'` 10 times (10,000 in all): `settle` gives `[contact]` |

It replaces these sentences of earlier handovers, which are not edited:

| Where | It said | Now read |
|---|---|---|
| The first handover, "What exists now" | "`answers.save` passes the words through `toRedacted`, which did not change, and keeps the result." | `toRedacted` itself did not change. The redaction it calls did: it now goes on until the text is settled |
| The same | "Text the page has redacted meets no new refusal, because it does not change." | The sentence was false there and is true now. A text with more than ten joined names could change again, grow and be refused |
| The same, "Redacting twice" | "The most rounds any text needed was 9, for a run of telephone numbers built to need many. The bound is 10." | A chain of eleven joined names with surnames needed more than ten rounds and kept a name. Such a chain now takes two rounds, whatever its length. Ten is no longer the bound: see "When a text is given up" |
| The same | "In the repository, that file holds the same for `redact`" | It holds it for the 301 sentences. For names with an own name it held the second pass for two sentences, not for all 17 |
| The same, "Every place that keeps a person's text" | `questions.write`: "No. Nothing calls it yet, and only the backend can" | Yes, now. Nothing on this branch calls it yet, and only the backend can |
| The same, "Checks" | "`pnpm test` (53 files, 1,399 tests)" | 53 files, 1,418 tests |
| The same, "Not proven" | "An answer of the longest kind took up to about a fifth of a second to redact on a laptop, over 14 texts, most of them made to be slow." | About 2 seconds, for a text built to be slow. That is more than the one second a mutation may run, so such a save would fail and keep nothing. No ordinary answer comes near it. See "How long it takes" |
| `join-3-5`, `unit-5b` and `unit-5c` | "**Nothing calls redaction yet**, in the page or in the backend" | The first handover replaced this sentence for `join-3-5b` only. It is replaced in these three as well: `answers.save` and `questions.write` call redaction. The page does not yet |
| `unit-5b` | "At most ten rounds are made." | As many as the text needs, up to the bound below |

## What exists now

**Redaction of a text is settled.** Doing it twice changes nothing more, for any text: what `redact` gives back is either a text that its
rules leave as it is, or a single mark. So words that the page has redacted are kept by the backend as they came.

**Joined names are found as one chain.** In "Mark Obi and May Okafor and Sarah" each name shows that the one before it is a name too. They
were found one a round, from the last to the first. Now the whole chain is found in one.

**No kind of text moved.** The new rules were compared with the old ones left to run until nothing changed. They gave the same words for
some 60,000 random joins of names, numbers, addresses and marks, some with an own name, and for 35,000 made-up chains of names, of which
1,700 needed more than ten of the old rounds. Every case that `tests/shared/redact/redact.test.ts` had passes unchanged. Every example in
the two lists of `join-3-5b-2026-12-25.md`, 82 of what redaction does not catch and 26 of what it takes by mistake, comes out as it did on
`main`, and where the list says what is left, as the list says.

**A person called "Name" or "Contact" is marked once.** Their name was found again inside the marks, in every round, and gave
"[[[name]]]". Without a fixed number of rounds that would not have ended.

**The backend redacts every stored question.** `questions.write` passes `text` and `because`, its two pieces of free text, through
`toRedacted`. A quote put together from two lines of a post can show a name or a number that neither line did.

## When a text is given up

Some other chains are still found one link a round: handles or addresses run together without a space ("@foo_1@foo_1"), numbers joined by full
stops ("91234567.91234567."), long runs of "com.com.", and firms run together with first names ("Sarah Mark Health and Sarah Mark Health
and"). They settle, but a long one would take too long.

So the work is bounded. Any text may have ten rounds. After that, a text that still changes is given up once the rules have read 100,000
characters of it in all. A text of 1,000 characters may have about 100 rounds and one of 10,000 about ten.

**Of a text that is given up, only `[contact]` is kept.** What is left of it could still hold a name, and one mark is settled. None of the
sentences of the tests comes near this. It takes a text of thousands of characters with a chain of about ten or more such links.

## How long it takes

For about 10,000 characters, on a laptop, the middle of three runs. "Before" is with at most ten rounds.

| Text | Before | Now |
|---|---|---|
| Ordinary sentences | 8 ms | 9 ms |
| Ordinary sentences full of names and numbers | 18 ms | 20 ms |
| "Mark Obi and", over and over, then "Sarah." | 72 ms, not settled | 18 ms |
| "Mark and", over and over, and no sign that a person is meant | 210 ms | 8 ms |
| Single digits, over and over | 58 ms | 61 ms |
| "Mark and", over and over, then 40 handles run together | 2,024 ms, not settled | 80 ms, given up |
| Single digits, over and over, then "com." 120 times | 614 ms, not settled | 701 ms, given up |

The last is the slowest that was found. It was looked for by hand and over some 7,000 repeated patterns for the time of one round of the
rules as they were, not exhaustively.

## Each new rule taken out alone

In a scratch copy, one change at a time.

| Taken out | Goes red |
|---|---|
| The rules go on past ten rounds | "settles every made-up chain, short or long", and the two of "keeps only a mark of a long text ..." |
| Of a text given up, one mark is kept | "keeps only a mark of a long text that is still changing after much work, as with ...", both |
| The work is bounded | The same two |
| Any text may have ten rounds, however long | "takes a whole chain at once, in a text as long as a web page" |
| A whole chain is found at once | The same |
| Chains by first names are found before lists | "takes from "I told May Okafor Rob Obi and I left." what it took link by link" |
| Chains with surnames are found after lists | "takes from "We met Sarah and May Okafor Rob S/O Kumar and Mark Obi and Sarah." what it took link by link" |
| The marks are never the person's own name | "marks a person who is called Name once", and the same for "Contact" |
| `questions.write` redacts `text` | "removes names and contact details itself from ...", both |
| `questions.write` redacts `because` | The same two |

Chains of eleven and of forty links are held by "leaves no name in ... times ..." for `redact` and by "keeps no name of a long
chain of joined names" for `answers.save`. The text of 9,999 characters is held by "settles a text of the longest kind that holds a
chain" and "does not refuse words that the page has redacted to just under the limit". All were red before the change.

## Checks

On a fresh clone, packages from a local store, 25 December 2026. Only this file changed after them.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` (53 files, 1,418 tests) | 0 |
| `pnpm build` | 0 |
| `pnpm codegen` | 0, and changes nothing |

## Not proven

- Convex allows a mutation one second of its own work. A text built to be slow (long runs of "-al-" and Chinese characters, then "com." 120 times) took about 2 seconds on a laptop, as it did before this change. A save that takes too long would fail, and nothing of it would be kept. Ordinary text of the same length takes under 50 ms.
- That no other kind of chain needs many rounds. Such a text would still come out settled or as one mark.
- Redaction does not find everything. What it misses is kept until the session is deleted.
- Nothing has run on a real Convex deployment.
- Nothing in the page calls `answers.save` yet, and nothing on this branch calls `questions.write`.
