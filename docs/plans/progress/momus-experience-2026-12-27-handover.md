# Handover: every screen laid out for its window, and the person can see themselves while they answer

## For his card

- Not finished: the art direction is written, the screens are next.

## Art direction

Skills used: `frontend-design` (read from the plugin marketplace's folder; the session does not list it as installed) for the
direction, and `web-design-guidelines` (offered by the session) as the last check. `unslop` is not installed here, so the list
of things to avoid in `docs/research/web-design-skills-2026-12-26.md` takes its place.

**The idea.** The first page is a table with two sides: the green wall is the interviewer's, the pale table is that of the person
who answers, and one card lies between them. Every other screen becomes the same room. The wall holds what momus says and asks,
and the button that answers it. The table holds what is the person's: their fields, their words, their picture, their review.
The card is for a nudge and for nothing else, so orange never means anything else.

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

**The primary action** is always the first and only filled button at the foot of the wall. On a wide window it stays in sight
while a long table scrolls.

**What stays the same from screen to screen:** the heading at the top left at one height, the action at the foot of the wall,
the two colours and what they mean, the card's place, one shape of button and field.

**Left out on purpose:** cards and shadows round every part, small capitals above headings, numbers that count nothing, motion
other than the nudge's own.

## State

- The first page's levelling (`757ae8a`) is merged in; it merged cleanly.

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

So the picture was there while answering, at the size of a stamp. His pictures 3 and 4 end at set-up, where no questions could
be written; whether he ever reached the answering screen, or means the sample, cannot be told from them.

## Calls

None yet.
