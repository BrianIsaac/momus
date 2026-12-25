# The first page in direction TWO, 26 December 2026

Status: built. The first page has the look of the second direction of `landing-directions-2026-12-26.md`, in light and in dark.
No word on it changed. The sample and every later screen keep the look they had.

"L" is `tests/src/screens/Landing.test.tsx`. "Measured" means in a headless Chromium, muted, on the page built without a backend
address, at 320, 390, 640, 768, 960, 1,280 and 1,920 wide.

## What was built

The two sides of the table, the colours and the typeface are those of the direction's sheet. What is different from it:

| Seen wrong in the direction | What the page does now | Measured |
|---|---|---|
| A large empty green area under the buttons on a wide screen | The heading is larger, and the card lies half on the green, below the buttons | At 1,280 the card covers the green from 388 to 640, where it covered 550 to 640 |
| The card lies off centre over the middle line | From 960 wide its middle is the middle line, and its words are in its middle | The middle of the card is at 0.500 of the width at all seven widths |
| The answer is a dense block of small serif | Five lines with more room between them, and from 960 wide larger letters. At 1,280: 21.4 pixels in lines of 36, where it was 18 in lines of 27 | The table under "The answer" |
| On a phone the card hangs over the green band | Below 960 wide the card lies whole on the table, as wide as the text, with the pale table showing between it and the green | No element lies over another at any of the seven widths |

**The card is always there.** In the direction the card came with the nudge, and left an empty place after it. Now the same card
lies in the same place all the time: a quiet green with no nudge on it, and orange with one. At rest it carries the line that the page
had already, "When they do, momus shows a nudge here."

**What moves.** The card changes its colour in 0.9 seconds and the words on it fade in. The direction slid the card in from the side:
that is gone, because the card no longer arrives. The lines of the answer glide up in 0.7 seconds when a new one begins below them.
Before, they jumped by a line.

- Held by "moves the lines above it up slowly, from where they stood" (L): a box that grows from 160 to 192 pixels moves its words from 32 pixels lower to their place, in half a second or more.
- Held by "moves nothing at the start, when the window changes, or for less motion" (L).
- Held by "is no longer watched when the example stops or the person leaves" (L).
- Measured at 390 and 1,280, on each painted frame up to the end of the answer: no frame moves the answer by more than 1.5 pixels.

### The answer

| Width | Size and line height in pixels | Characters on a full line, least to most, and on average |
|---|---|---|
| 320 | 16.5 / 26.4 | 33 to 40, 37 |
| 390 | 16.5 / 26.4 | 44 to 50, 47 |
| 640 and 768 | 17 / 27.2 | 67 to 74, 70 |
| 960 | 19.1 / 32.4 | 41 to 52, 46 |
| 1,280 | 21.4 / 36 | 50 to 59, 54 |
| 1,920 | 21.4 / 36 | 50 to 58, 54 |

At 320 a line of 45 characters would need letters smaller than 16 pixels, so there the size was kept. No line on the page has more
than 74 characters, and no text is smaller than 16.5 pixels.

On a phone the letters are smaller than the direction's 18 pixels, because at 18 a line had fewer than 45 characters.

## The floor

**Contrast**, the lowest of each kind, from the colours the browser computed, rounded down.

| | Light | Dark | At least |
|---|---|---|---|
| Text | 6.15 | 7.95 | 4.5 |
| Edge of a button | 3.38 | 4.24 | 3 |

- Held by "has enough contrast between ... and ..., in light and in dark" (L), eight pairs, worked out from the colours in the sheet: text on the table, the wall, the card with a nudge and the card without one, the edge of the small button, and the focus ring on the table and on the wall.

**Keyboard.** The three buttons, in the order the second pass had, each with a solid ring of 3 pixels: measured at 320, 390, 768 and
1,280, in both colours, with and without less motion. The focus stays on the button of the example when the replay ends.

- Held by the tests of "the landing page with a keyboard" (L), which are unchanged.

**Height of a button.** 45.4 pixels at the least.

- Held by "gives every button a height of 44 pixels or more, and no smaller text than 16" (L).

**Less motion.** The page stands still, and the card changes at once when the person plays the example.

- Held by "stands still for a person who asked for less motion" (L), and by the tests of "the small replay for a person who asked for less motion", which are unchanged.

**Nothing moves when the nudge comes or the example is stopped.** Measured at the seven widths, in both colours: the heading, the
question, the box of the words, the three buttons and the parts below keep their places and sizes.

**No other screen changes.**

- Held by "changes no other screen: every rule names this page" (L).

- Measured on the sample's review, opened from the first page at 1,280: the font, colours, room, places and sizes of its 109 elements are the same as in the build of the second pass.

**No word changed.** The text of the page, and the text of its headings, buttons and lists in their order, are the same as in the build of
the second pass: at rest, while the nudge is there, when the answer is over, after the example, and with the notice of a missing backend.

## The font

`src/screens/fonts/vollkorn-latin.woff2`, 24,968 bytes: Vollkorn, SIL Open Font License 1.1, cut from
`@fontsource-variable/vollkorn` 6.0.0 to the letters of basic Latin with a few signs, and to the weights 400 to 600. The licence is beside
it in `OFL.txt`, and named inside the file. The page asks for it from its own address.

Until it arrives, or when it never does, a serif of the system stands in, stretched to the same width and height.

- Held by "brings one small font of its own, and three of the system stretched to its size" (L).
- Measured with the font held back for 2.5 seconds, at the seven widths, for each stand-in alone:

| Stand-in | What changed its place or size when the font came |
|---|---|
| Georgia (measured with Gelasio, which is drawn to its widths) | nothing |
| Noto Serif | nothing |
| Times New Roman (measured with Liberation Serif, which is drawn to its widths) | nothing, but for one paragraph far below the first screen at 320 wide, "The text of what you say", which loses or gains a line |

At ten other widths tried, from 360 to 1,536, some paragraphs below the first screen break differently: with Georgia at 1,536, with Noto
Serif at 360, with Times New Roman at 1,440. The first screen did not change at any of them.

## Each rule taken out alone

One change at a time, with the page's test file. The last column counts its red tests, and the second names the first.

| Changed | A test that goes red | Red |
|---|---|---|
| The quiet words on the table are paler | has enough contrast between muted and paper, in light and in dark | 1 |
| The edge of the small button is paler, in dark | has enough contrast between rule and paper, in light and in dark | 1 |
| The ring on the wall is as dark as the wall | has enough contrast between on-card and card, in light and in dark | 2 |
| A rule for every heading, not only of this page | changes no other screen: every rule names this page | 1 |
| Buttons 40 pixels high | gives every button a height of 44 pixels or more, and no smaller text than 16 | 1 |
| Body of 15 pixels on a phone | gives every button a height of 44 pixels or more, and no smaller text than 16 | 1 |
| A small label | gives every button a height of 44 pixels or more, and no smaller text than 16 | 1 |
| The card fades with less motion too | stands still for a person who asked for less motion | 1 |
| The nudge fades with less motion too | stands still for a person who asked for less motion | 1 |
| A stand-in font is not stretched | brings one small font of its own, and three of the system stretched to its size | 1 |
| Another font file is named | brings one small font of its own, and three of the system stretched to its size | 1 |
| The box of the words scrolls | stops at the three buttons and nowhere else, from the top of the page down | 4 |
| A new line jumps | moves the lines above it up slowly, from where they stood | 1 |
| A new width counts as a line | moves nothing at the start, when the window changes, or for less motion | 1 |
| Lines glide with less motion too | moves nothing at the start, when the window changes, or for less motion | 1 |
| The watching never ends | is no longer watched when the example stops or the person leaves | 1 |
| The lines take a tenth of a second | moves the lines above it up slowly, from where they stood | 1 |

## Checks

On the code of `00e22e2`; only this file changed after it.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `tests/src/screens/Landing.test.tsx` alone (43 tests, 28 of them the second pass's) | 0 |
| `pnpm typecheck` | 0 |
| `pnpm build` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` (104 files, 4,434 tests) | 0 |
| `pnpm lint` | **1**, for the four sheets under `docs/design/landing-directions/` alone |
| `pnpm exec biome lint --error-on-warnings src tests` | 0 |

The linter's six warnings are all `noDescendingSpecificity`, in `one.css`, `two.css`, `three.css` and `four.css`. They came with the
branch of the directions, whose handover says that the linter was not run. Those files are not this work's to change. See "For the join".

## For his card

- The first page has the green wall, the pale table and the orange card, in light and in dark, with its own serif typeface.
- The card now lies exactly across the middle line on a laptop, and whole on the pale side on a phone.
- The card is there all the time. It is a quiet green until the nudge comes, turns orange slowly, and turns back.
- The answer is easier to read, and its lines glide up instead of jumping.
- What the picture leaves out: everything below the first screen; the first six seconds, when the card is there with nothing on it; the movement; the ring around a button that the keyboard is on; tablets and very wide screens. The two pictures "at rest" were taken with less motion asked for, which shows the same words in the same places as after the example.

## Calls

1. **The card stays when no nudge is on it.** Recommended, because the page then looks finished before and after the nudge, and nothing appears from nowhere. The other choice: no card until the nudge comes, and an empty place across the line until then.
2. **The card changes colour and does not slide in.** Recommended, because it is the calmer of the two. The other choice: an orange card that is slowly passed over the line from the green side.
3. **On a phone the card lies on the pale side and not across the edge.** Recommended, because across the edge it read as a fault. The other choice: exactly half on each side.
4. **On a phone the letters are 16.5 pixels.** Recommended, for lines of 45 characters or more. The other choice: 18 pixels, and lines of about 41.

## Not proven

- A real phone, a screen reader, and any browser but a headless Chromium.
- The stand-in fonts on a real Mac, iPhone or Windows computer: Georgia and Times New Roman were measured with fonts drawn to the same widths.
- What the page looks like in a browser without `:has()`: there the colours and the typeface of this page would not come. It was not tried.

## For the join

- **`pnpm lint` stays at 1 until the four sheets under `docs/design/landing-directions/` are put right.** One line at the top of each does it: `/* biome-ignore-all lint/style/noDescendingSpecificity: kept as drawn, it is the record of a direction */`. Tried in a copy: the linter then exits 0, and so does the format check. No product file needs a change for it.
- Files: `src/screens/Landing.tsx`, `src/screens/Landing.css`, `src/screens/fonts/vollkorn-latin.woff2`, `src/screens/fonts/OFL.txt`, `tests/src/screens/Landing.test.tsx`, and this file.
- Style assertions changed, old beside new: none. No line of an earlier test changed; 15 tests were added.
- In `src/screens/Landing.tsx` no markup changed but a `ref`. `useSlowLines` is new: it finds the words by `.sample-words p`, which is markup of `src/sample/SampleInterview.tsx`. If that changes, the lines jump again and nothing else breaks.
- The font file is 24,968 bytes. The build gives it a name of its own under `assets/`.
- `public/preview.png` still shows the page in its earlier look. It is not in this work's files, so it has to be taken again after the join.
- The sample and the later screens keep the earlier look, so the step from the first page to them is visible.
- The branch holds `main` at `166afe4`, the first page's second pass at `47d85d9` and the directions at `a784774`.
