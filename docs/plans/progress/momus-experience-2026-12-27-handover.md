# Handover: every screen laid out for its window, and the person can see themselves while they answer

## For his card

- **The look:** every screen is now the first page's room. The green side holds what momus asks and the button that answers,
  the pale side holds what is yours, and the one card between them is for a nudge. Same colours, same typeface.
- **He sees himself while he answers:** 677 by 508 pixels at his window's size, where it was 112 by 84. Mirrored, beside the
  question, at the same place and size from the camera check to "Done". On a phone 158 by 119, beside its line.
- **Sample:** question left, answer right, the card across the middle. It still uses no camera, so it shows no face.
- **Consent:** where everything goes on the right, the two boxes and the buttons on the left, all in one window.
- **Set-up:** the job post beside the fields, both down to the foot. Each question beside the line of the post it comes from.
- **Review:** comments beside the better answer; "Next question" stays in sight. **Finished** also lists the questions.
- **Errors** stand in a strip along the foot of the window, at the top on a phone. Connecting, gone and error fill the window.
- **The pictures leave out:** a real camera, a real phone, Safari, and light at his size.
- **For his yes:** no new label. One addition: the list of his questions on the last screen.

## Art direction

Skills used: `frontend-design` (read from the plugin marketplace's folder; the session does not list it as installed) for the
direction, and `web-design-guidelines` (offered by the session) as the last check. `unslop` is not installed here, so the list
of things to avoid in `docs/research/web-design-skills-2026-12-26.md` takes its place.

**The idea.** The first page is a table with two sides: the green wall is the interviewer's, the pale table is that of the person
who answers, and one card lies between them. Every other screen becomes the same room. The wall holds what momus says and asks,
and the button that answers it. The table holds what is the person's: their fields, their words, their picture, their review.
The card is for a nudge and for nothing else. Its orange is used for one more thing, the ring around what the keyboard is on.

**Colour.** The first page's own: wall `#17483a`, table `#e3ebe6`, ink `#12261f`, card `#ffc27a`, card without a nudge `#c9d7ce`,
each with its dark one. Added: a quieter text and a quieter edge for the wall.

**Type.** Vollkorn everywhere, 400 and 600. Letters are 16.5 pixels on a phone, 17 from 640 and 18 from 960, as on the first page.
Four sizes: 1rem for text, 1.25rem for a lead, 1.5rem for a part's heading, and one large size for a screen's one big thing:
its heading, or in the interview the question. No text below 16 pixels.

**A wide window (from 960).** Two sides from the top of the window to its foot, whatever is on them, so no screen ends part way
down. Reading and filling in: a narrow wall and a wide table. The interview and the sample: two halves with the card
across the line, as on the first page. The text runs to 82rem, 1,476 pixels, before the edges grow.
From 1,360 the table has two columns of its own: the post beside the fields, the comments beside the better answer.

**A laptop.** The same two sides. The table keeps one column, and the picture gives way in height, so that the question, the
picture, the card, the words and "Done" stay in sight together.

**A phone.** One column: a band of wall with what is asked, the table, and a band of wall at the foot with the buttons.

**The primary action** is always the first and only filled button at the foot of the wall. From 960 wide and 608 high it stays
in sight while a long table scrolls; on the consent screen from 800 high, because its foot is a tall one.

**What stays the same from screen to screen:** the heading at the top left, the action at the foot of the wall, the two
colours and what they mean, the card's place, one shape of button and field. In the interview the heading is small and
starts 22 pixels higher, because the question is the large thing there. A screen with one thing to say (connecting, gone,
the error screen) is all wall, with its words and its button together in the middle of the height.

**Left out on purpose:** cards and shadows round every part, small capitals above headings, numbers that count nothing, motion
other than the nudge's own.

## What was built

- The colours, the typeface and the sizes moved from the first page's sheet to `src/styles.css`, with the two sides that every
  other screen uses: `.wall`, `.table` and `.foot`. The screens' own sheets hold only what is particular to them.
- Markup: parts were put inside those three, in the order they had. Three parts moved: in the interview "You have up to three
  minutes" stands before the buttons and no longer after them; on the last screen "Save the summary" and its line stand with
  "Back to the start"; the list of questions there is new.
- Nothing in `convex/`, `shared/` or `src/nudges/` changed. Of the camera only two style sheets did: no line of its code.

## When he could see himself on `main`

Walked in a headless Chromium at 1,654 by 1,030 with a made-up camera, on `main`'s own code (`8372d26`).

| Screen | His own picture on `main` |
|---|---|
| Consent, set-up, the questions | none |
| The camera check before the first question | 320 by 240, mirrored |
| The question while it is asked | 112 by 84 |
| **While he answers** | **112 by 84, below the question at the left of the column** |
| After "Done", the review | none, the camera is off |
| The sample | none, it uses no camera |

As built, at the same size: 677 by 508 at the check, while asked, and while answering. At 1,280 by 720 it is 290 by 218, and at
1,366 by 650 it is 272 by 205, because the question, the card, the words and "Done" have to stay in sight with it.

So the picture was there on `main` while answering, at the size of a stamp. His pictures 3 and 4 end at set-up, where no questions could
be written; whether he ever reached the answering screen, or means the sample, cannot be told from them.

## Pictures

One labelled sheet a screen or moment, in the `looks/momus-experience/` folder that the brief names, ONE as on `main` beside TWO
as built, at 1,654 by 1,030 and 390 wide, dark, as his browser is. The wide pictures show one window; a phone's show the whole page, but for
`04b`, which shows the window. The camera is a drawn person fed to the browser as its camera. What was seen in them:

- No screen ends part way down; the buttons stand on the wall in every one.
- The picture is mirrored (the plant is left in the camera's own picture and right on the page) and covers nothing.
- With the camera refused the words take the picture's place, and why there is no picture is said below the card. Before a word
  is heard, that side is mostly empty.
- Empty by nature at his size: the right side of "Loaded again" (one field), of "Finished" after one answer, and below "Give a
  link to it".
- The empty card before an answer has no words on it. It is the place where a nudge will come.
- The browser of these pictures has no voice, so "Try the voice again" shows where he sees "Hear it again".
- The pace of "6,000 words a minute" in the review is the stand-in's: it says the words far too fast.

## How it was checked

A headless Chromium on the development server, with the real `convex/` code run in memory by `convex-test`, the questions and
the review from the repository's own fixtures, and a made-up transcriber, microphone and camera. No request left the machine
and no paid service was called. For the pictures of a nudge the stand-in let nudges come from second 3 of an answer, not 25.

| Checked | Result |
|---|---|
| Words, `main` against this branch, 13 screens and moments, the consent screen with and without a tick, with both ticks, and starting with no connection | The same, but for the list of questions on the last screen and the pace, which is timed anew |
| Sideways scrolling at 17 widths from 320 to 2,560, 14 screens and moments | None |
| Tab order, the same 13 | The same as on `main`; every stop has a solid ring, and none is covered |
| Lowest contrast of text, dark | 7.34, where `main` has 7.24 |
| Lowest contrast of the edge of a button or field, dark | 3.62, where `main` has 1.46 |
| Lowest contrast of the quiet text, light, worked out from the colours | 6.85, where `main` has 6.50 |
| The first page at rest, 8 widths, light and dark, against the levelled page | The same pixels |
| `web-design-guidelines`, read against the changed files | Kept: focus, contrast, less motion, text that wraps. Not followed: a style for hovering, capitals in headings, "…" for "..." and changed words |

| Command, at the last commit of code | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the first page's levelling, tip `757ae8a`, with no conflict | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test`, 5,042 tests | 0 |
| `vite build`, into a folder outside the repository | 0 |

The built page was opened on the sample at 1,654 by 1,030 under its content policy, with no backend address: the typeface
loads, the two halves stand, nothing is refused. The interview was seen on the development server alone.

Tests: no new file and no new case but two rows in the contrast table of `tests/src/screens/Landing.test.tsx`, for the quiet
text and the edges on the wall. That file now reads the colours, sizes and typeface from `src/styles.css`, where they moved.
No test holds the layout: the tests run without one.

## Calls

1. **A list of the questions on the last screen.** Old: nothing there. New: the questions the person answered, in their order, with
   no heading, below "The summary holds your questions, your answers and their reviews." Recommended: keep it. It says what is
   saved, and fills a side that would hold one sentence.
2. **The sample shows no face.** It asks for no camera and says so. Recommended: leave it. A picture there would need consent
   first and would make its own words untrue.
3. **The typeface is cut to basic Latin.** An accented letter, in a name say, is drawn in a serif of the system. Recommended:
   a wider cut later. It makes the file larger, and a test holds its size.

## Not proven

- A real camera, a real face, a real phone, a screen reader, and any browser but a headless Chromium. Safari above all.
- The nudge while a real person speaks: its engine was not touched, and only its look was seen.
- The bench pages take the new colours and typeface. They were not looked at.
