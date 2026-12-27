# The first page's heading and its example start level again, 26 December 2026

This is the third pass's handover and the one to read for this work. It is the first pass's text with the corrections listed under 'Sentences the later passes correct', and with that table, each later pass's own checks and the readings' smaller notes added. Where the text copied from the first pass's handover says 'this pass', it means the first pass, whose runs those were. The second and third passes changed no line of code, style or test.

Status: built. From 960 wide, where the two sides stand beside each other, the example starts level with the heading again.
Only the style sheet changed, and the picture beside a shared link that is drawn from it. No word, markup or class changed.

This does what call 2 of `landing-words-b-2026-12-26.md` recommended, and replaces what that file says under "How it looks" about the
example standing lower than the heading at 1,280 and 1,920.

"Measured" means in a headless Chromium on the page built without a backend address, in pixels from the top of the page.

## What "level" means here

The first line box of the heading and the first line box of the example's question start at the same height. That is how the sheet was
drawn: both sides have the same room above their words. The letters agree with it: the first row of pixels with ink in it is at 70 or 71
for the heading and at 72 for the question, at 960, 1,280, 1,440 and 1,920.

## What was measured

Light and dark gave the same figures at every width.

| Width | Heading, first line: `main`, now | Question, first line: `main`, now | Question too low: `main`, now |
|---|---|---|---|
| 960 | 67.5, 67.5 | 67.5, 67.5 | 0, 0 |
| 1,280 | 67.5, 67.5 | 118.2, 67.5 | 50.7, 0 |
| 1,440 | 67.5, 67.5 | 124.7, 67.5 | 57.2, 0 |
| 1,920 | 67.5, 67.5 | 124.7, 67.5 | 57.2, 0 |

- **What moved:** the question, the label, the small button, the answer and the line under it, all by the last column's figure and
  together, so the distances between them are those of `main`.
- **What did not:** the heading, the two buttons, the card, "What happens" and the length of the page have the same figures as on `main`
  at the four widths.
- **What follows from it:** the room between the line under the answer and the card grows from 40.5 to 91.3 at 1,280, and to 97.8 at 1,440 and
  1,920. At 960 it is unchanged. See call 1.
- **Between those widths:** at 44 widths from 960 to 1,920, in light, the question is 0.0 off the heading, the card is at least 40.5
  below the two buttons, and nothing scrolls sideways. This was measured at rest, with the nudge on the card, and with the notice of a
  missing backend. With that notice the example on `main` stood up to 115.1 lower than the heading; now it stays level.

**Narrow widths.** The whole page at 390, 640 and 768, and at 959, the last width before the two sides, has the same pixels as on `main`,
in light and in dark: at rest, with the notice, and with the nudge. A first run with the nudge showed a difference in 4 of 8 pairs,
because the clock of the page ran on between the two pictures. With the clock held still all 8 are the same, and so are 8 pairs of `main`
against itself.

## How

`src/screens/Landing.css`, inside the rules for 960 and wider. The example stood at the foot of its side, so a taller heading pushed all of
it down. Now it fills its side: the question is at the top, and the card stays at the foot.

`public/preview.png` was taken again at 1,200 by 630. The earlier file had the same pixels as a picture taken from `main`; the new one
differs only in the example, which is 29.9 pixels higher at that width.

## Checks

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `tests/src/screens/Landing.test.tsx` alone (50 tests) | 0 |
| `tests/index.test.ts` alone (4 tests), which reads the size of the preview | 0 |
| `pnpm exec biome format src/screens/Landing.css` | 0 |
| `pnpm exec biome lint --error-on-warnings src/screens/Landing.css` | 0 |
| `pnpm exec vite build`, into a folder outside the repository | 0 |

`git diff main HEAD --stat` lists `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/`. The type check and the whole
test run were not made: they were not part of this work.

## What the picture for the owner leaves out

It shows the first screen at 1,280 and 1,920, light, with the nudge on the card, as on `main` and levelled. It leaves out:

- dark;
- a real phone or tablet;
- the widths not shown: 390, 640 and 768, where nothing changed, and 960 and 1,440;
- the page below the first screen;
- the example at rest, and the notice of a missing backend;
- every other moment of the replay;
- any other browser.

## For his card

On a wide screen the example on the first page starts level with the heading again. The card and the two buttons are where they
were, so there is a little more room between the answer and the card. On a phone, and on a tablet held
upright that is narrower than 960, nothing changed. A tablet held sideways shows the levelled page, as a laptop does; so do the
largest tablets held upright, 1,024 wide or a little more, where the difference is a few pixels.

## Calls

1. **The card stays where it is, and the room left over is above it.** Recommended: moved up with the rest, the card would lie over the
   lower edge of the second button at 1,280, 1,440 and 1,920. The other choice: a heading short enough for five lines, which closes that room.

## Not proven

- A real phone, and any browser but a headless Chromium.
- **No test holds the levelling.** The page's tests run without a layout, and the test files were not among this work's files. It was
  measured only.

## Sentences the later passes correct

| Where | As written | The true words | How it was checked |
|---|---|---|---|
| "For his card" | "On a phone and a tablet nothing changed." | "On a phone, and on a tablet held upright that is narrower than 960, nothing changed. A tablet held sideways shows the levelled page, as a laptop does; so do the largest tablets held upright, 1,024 wide or a little more, where the difference is a few pixels." | Read in `src/screens/Landing.css`: the two halves, and every line the first pass changed, are inside `@media (min-width: 60rem)`, which is 960 wide. The reading measured the question moved up by 42.8 at 1,180 and 57.2 at 1,366. One limit: the largest tablets are 1,024 wide or a little more when held upright, which is past 960, and at 1,024 the reading measured 2.3 |
| "What the picture leaves out" | "a real phone;" | "a real phone or tablet;" | The reading's list of what the picture leaves out |
| "What the picture leaves out" | not there | "every other moment of the replay;" and "any other browser." | The same list, and its smaller note: "'What the picture leaves out' could also name the other moments of the replay. It shows one, second 49." |
| "For the landing" | "Nothing was merged into it" | "Nothing else was merged into it", after the sentence on the first pass's tip | `git log --merges main..HEAD` lists one merge, of `bf3a242a1b16` |
| The opening paragraph, second pass | "It is the first pass's text with one sentence replaced, listed under 'Sentences the second pass corrects'." | "It is the first pass's text with the corrections listed under 'Sentences the later passes correct', and with that table, each later pass's own checks and the readings' smaller notes added." | `diff` of the first two handovers: more than one sentence differs, and three sections are added |
| "For his card", second pass | "On a phone, and on a tablet held upright, nothing changed. A tablet held sideways shows the levelled page, as a laptop does." | "On a phone, and on a tablet held upright that is narrower than 960, nothing changed. A tablet held sideways shows the levelled page, as a laptop does; so do the largest tablets held upright, 1,024 wide or a little more, where the difference is a few pixels." | Read in `src/screens/Landing.css`: the rules begin at `@media (min-width: 60rem)`, 960 wide, whichever way the screen is held. "A few pixels" rests on the first reading's 2.3 at 1,024. The widths of tablets are from general knowledge, not from a maker's page |
| "For his card" | "The orange card" | "The card" | Read in `src/screens/Landing.css`: the card takes its orange only while a nudge shows. So the second note under "Noted by the reading and not applied" is now applied in this one place |
| "Checks" | "lists `src/screens/Landing.css`, `public/preview.png` and this file." | "lists `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/`." | `git diff main HEAD --stat` |
| "The second pass's own checks" | "`src/screens/Landing.css`, `public/preview.png`, the first pass's handover and this file" | "`src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/`" | The same command. The words were true of the second pass, and a third handover would have made them false |
| "For the landing" | "Files: `src/screens/Landing.css`, `public/preview.png` and this file." | "Files: `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/`." | The same command |
| "For the landing" | "It holds the first pass's tip, `bf3a242a1b16`, brought in by a merge, with the first pass's handover, and lands in its place." | The branch to land is the third pass's, named there, in the place of both earlier passes | `git log --merges main..HEAD` now lists two merges: the third pass's, of `4e950bb165e5`, and inside it the second pass's, of `bf3a242a1b16` |

## The second pass's own checks

| Command | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the first pass's branch, with no conflict | 0 |
| `git diff 2a53f8c HEAD -- src public tests`, from the merge commit: shows nothing | 0 |
| `git diff bf3a242 HEAD -- src public tests`: shows nothing | 0 |
| `git diff --quiet bf3a242 HEAD -- docs/handover/first-page-level-2026-12-26.md`: the first pass's handover is as it was | 0 |
| `git diff main HEAD --stat`: `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/` | 0 |
| `git merge-tree --write-tree main HEAD`: no conflict | 0 |
| `grep -n -i tablet` on the first pass's handover: one line, the sentence replaced above | 0 |
| `grep` of this pass's added lines and commit messages for home and data paths, names, emails, keys, costs and attribution lines: no match | 1 |
| The type check, the linter, the format check, the tests and the build | not run |

## The third pass's own checks

| Command | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the second pass's branch, with no conflict | 0 |
| `git diff bed82b9 HEAD -- src public tests`, from the merge commit: shows nothing | 0 |
| `git diff --stat main HEAD`: `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/` | 0 |
| `git diff --quiet bed82b9 HEAD -- docs/handover/first-page-level-2026-12-26.md docs/handover/first-page-level-b-2026-12-26.md`: both earlier handovers are as they were | 0 |
| `git merge-base --is-ancestor 4e950bb165e5 HEAD`: the branch holds the second pass's tip | 0 |
| `git merge-tree --write-tree main HEAD`: no conflict | 0 |
| `grep` of this pass's added lines and commit messages for home and data paths, names, emails, keys, costs and attribution lines: no match | 1 |
| The type check, the linter, the format check, the tests and the build | not run |

No width was measured again: the figures in the corrections are the first reading's, as the second pass's handover and its reading quote them.

## Noted by the reading and not applied

- "'For his card': 'there is a little more room' understates it. True words: 'the room between the answer and the card has more than
  doubled on a wide laptop screen, from about 40 pixels to about 90 to 100.'"
- "'For his card': 'The orange card' is orange only while the nudge shows. At rest it is pale grey-green. 'The card' is enough."
- "'What was measured': 'At 960 it is unchanged' holds at rest and with the nudge, not with the missing-backend notice, where the room goes
  from 40.5 to 143.3 at 960 (and is 79.5 to 155.7 across 960 to 1,920). Add 'without the notice'. Only a build with no backend address
  shows that notice."
- "'Not proven': Firefox now has the limited pass above. WebKit still has none."
- "Every other handover sentence I checked holds, including 115.1 for main with the notice, the ink rows, the 29.9 and the check table. The
  '4 of 8 pairs' and '8 pairs of main against itself' history I only **read** [...]."
- From the reading of the second pass, whose line numbers are those of that pass's handover: "Line 35 ("At 960 it is unchanged") holds only
  without the missing-backend notice; the handover says so at 124-126 [...]."

## For the landing

- Files: `src/screens/Landing.css`, `public/preview.png` and this work's handovers under `docs/handover/`.
- The branch to land is `agent/momus-momus-first-page-level-c-20261226T140705-9439a7`, in the place of both earlier passes.
- It is cut from `main` at `8372d26`. It holds the second pass's tip, `4e950bb165e5`, brought in by a merge, and in it the first pass's,
  `bf3a242a1b16`, with both passes' handovers. Nothing else was merged into it, and nothing was pushed or deployed.
