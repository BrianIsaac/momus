# Handover: the backend asks for the yes and redacts answers by itself (25 December 2026)

Status: complete. This branch is cut from `main` at `7b40787`.

It replaces these sentences of earlier handovers, which are not edited:

| Where | It said | Now read |
|---|---|---|
| `join-3-5b`, "What exists now" | "**Nothing calls redaction yet**, in the page or in the backend, and the backend checks neither consent nor redaction on its own." | `answers.save` calls redaction. The page does not yet. `sessions.start` refuses a call that states no yes to the microphone |
| `unit-5b` | "`sessions.start` can be called without the consent screen, and `answers.save` keeps the text it is given, unredacted." | `sessions.start` can still be called without the consent screen, by a program that states a yes. `answers.save` redacts the text before it keeps it |
| `unit-5` | "`answers.save` still keeps the text it is given. The page has to redact before it calls it." | `answers.save` redacts. The page still has to redact first, because only the page knows the person's own name |
| `unit-2` | "`answers.save` keeps the text it is given." | `answers.save` redacts it first |

## What exists now

**A session needs a stated yes.** `sessions.start` takes `microphone: true` and nothing else. A call with the field missing, with
`false`, with any other value or with one more field is refused by the validator, and no row is written. The yes is not stored. No
other function that can be called from outside makes a session.

**The yes is asked for before the sessions of the hour are counted.** A call without it takes no place among the 20 and gets the
validator's refusal even when the 20 are used up. With it, the 21st is refused as before.

**The page states the yes only while it holds.** `src/session/useSession.ts` reads the consent record at the moment it starts a
session. Without a yes to the microphone it asks the backend for nothing and shows the sentence it already had, "Something went wrong.
Try again." No path through the screens leads there: the consent screen writes the yes straight before it starts a session.

**The backend redacts an answer before it keeps it.** `answers.save` passes the words through `toRedacted`, which did not change, and
keeps the result. It finds what redaction finds without the person's own name, and misses what the lists in
`join-3-5b-2026-12-25.md` say.

**An answer may be refused as too long for its marks.** `[name]` is longer than "Tim". The words are measured as they arrive, as
before, and once more when they are redacted, so that nothing longer than the limit is kept. Text the page has redacted meets
no new refusal, because it does not change.

## Redacting twice

No case changes. Every sentence of `tests/shared/redact/redact.test.ts`, 301 of them, was sent through `answers.save` as it is given
and again as redaction leaves it: each was kept as that file says, and the second time as it came. So were its 17 sentences with a
person's own name, redacted with the name first and then saved without it. This was run once in a scratch copy, because that file
exports no lists. In the repository, that file holds the same for `redact`, and `tests/convex/answers.test.ts` holds one sentence through
`answers.save`.

Another 150,000 made-up joins of names, numbers and marks did not change the second time either, with an own name or without. The most
rounds any text needed was 9, for a run of telephone numbers built to need many. The bound is 10.

## Every place that keeps a person's text

| Where | What it keeps | Does it redact? |
|---|---|---|
| `answers.save` | The words of an answer | Yes, now |
| `questions.write` | A question, and the line of the job post behind it | No. Nothing calls it yet, and only the backend can |
| `questions.writePlaceholders` | Our own words | Not needed |
| `sessions`: `company`, `jobPost`, `facts` | A job post and notes | No function writes them yet |
| `answers`: `feedback` | Comments that quote the answer | No function writes it yet |

`convex/spend.ts` keeps no text of a person.

## Each new rule taken out alone

In a scratch copy, one change at a time.

| Taken out | Goes red |
|---|---|
| Only `true` is a yes (any yes or no is taken) | "refuses a no, and writes no row", and three more of the same list |
| The yes must be there | "refuses nothing stated, and writes no row" and "are counted after the yes is asked for, so a refused one takes no place" |
| No other field (no validator at all) | "refuses a field more than the yes, and writes no row", and the rest of the list |
| The yes comes before the count and the row | "are counted after the yes is asked for, so a refused one takes no place", and six of the list |
| The page asks its record, or it always states a yes | "asks the backend for no session when the yes has been taken back since" |
| The page reads the record at that moment, not when it is drawn | The same, and "takes a yes that was given after the page was drawn" |
| The page sends the yes to the microphone alone | "states the yes to the microphone, and nothing else, when it starts a session" |
| The backend redacts an answer | "removes names and contact details itself from ...", four sentences |
| The length is measured as the words arrive | "refuses words that are too long to keep until the marks are in them" |
| The length is measured once they are redacted | "refuses words that are too long to keep once the marks are in them" |

That an answer is refused once the interview is finished, deleted or two hours old was so before. It has a test of its own now.

Every other case of `tests/convex/sessions.test.ts`, `answers.test.ts`, `questions.test.ts` and `retention.test.ts` changed by the one
argument at most. `tests/convex/spend.test.ts` and `tests/src/App.test.tsx` did not change and pass.

## Checks

On a fresh clone, packages from a local store, 25 December 2026. Only this file changed after them.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` (53 files, 1,399 tests) | 0 |
| `pnpm build` | 0 |
| `pnpm codegen` | 0, and changes nothing |

## Not proven

- A program can still claim a yes; no backend can tell.
- Nothing has run on a real Convex deployment. The refusals were seen in `convex-test`, which has a validator of its own.
- The words of a program that skips the page still reach the backend as they were said, and are redacted there. What Convex itself
  records of a call was not looked at.
- Redaction does not find everything. What it misses is kept until the session is deleted.
- Convex limits how long a mutation may run. An answer of the longest kind took up to about a fifth of a second to redact on a laptop,
  over 14 texts, most of them made to be slow. It was not measured on Convex.
- Nothing in the page calls `answers.save` yet.
