# Four design directions for the first page, 26 December 2026

Status: done. Four directions are drawn as style sheets over the page as it stands, for one of them to be picked. The page itself is not
changed. No direction needs other markup, so there is no note on `src/screens/Landing.tsx`.

Each sheet is loaded after the page's own sheets, and applies only while the first page is shown.

## The four directions

The plans were written, and committed, before the sheets. What drawing them changed is listed below them.
Sizes are those of a wide screen, as multiples of the page's body size. On a phone the largest are smaller.

### ONE. Only the nudge has a colour

`docs/design/landing-directions/one.css`. It stays close to the page as built.

- **Colour, light / dark.** Paper `#ffffff` / `#101b33`; ink `#0f1d3d` / `#edf1fb`; quiet ink `#51607d` / `#a9b5cf`; edge of the small button `#7c88a1` / `#6f7d9b`; nudge and focus ring `#1746c9` / `#a9c1ff`. Reason: writing ink on paper, so that the one block of colour is what is remembered.
- **Type.** The system's own sans, at 0.875, 1, 1.125, 1.75 and 2.5. Reason: no download, and size alone sets the order.
- **Layout.** One column, aligned left, with space instead of lines and no frame round the example. Reason: the frame made the example one card among the text.
- **The example.** The nudge is a solid block as wide as the column.
- **Motion.** The nudge fades in, as on the page as built. With less motion it is there at once.

### TWO. Two sides of a table

`docs/design/landing-directions/two.css`.

- **Colour, light / dark.** Wall `#17483a` / `#1c5544`; words on the wall `#f1f7f3` in both; table `#e3ebe6` / `#14201b`; ink `#12261f` / `#e8f0eb`; quiet ink `#47594f` / `#a7b8ae`; card `#ffc27a` / `#f0b066`. The edge of the small button is `#6d8277` / `#6f857a`. The focus ring takes the colour of the card, and on the light table that of the wall. Reason: the painted wall of a meeting room, a pale table, and one warm card on it.
- **Type.** One serif family, Vollkorn, at 0.875, 1, 1.125, 1.25, 1.5 and 2.75. Reason: what is on the page is speech, and a book face is made for reading it.
- **Layout.** Two halves, both aligned left: the sentence and the two buttons on the interviewer's side, the answer on the other. On a phone they lie above each other. Reason: an interview has two sides.
- **The example.** The nudge is a card that lies across the line between the halves. Nothing else crosses it.
- **Motion.** The card is passed over the line once. With less motion it lies there at once.

### THREE. Subtitles

`docs/design/landing-directions/three.css`.

- **Colour, light / dark.** Picture `#b9ccd8` / `#2c4250`; page below it `#f1f5f8` / `#14212a`; ink `#0b1c26` / `#eaf1f5`; quiet ink `#2f434e` / `#c0d0d9`; subtitle box `#000000` in both, with the answer on it in `#ffffff`; the nudge on it in `#ffe834`. The edge of the small button is `#4a626f` / `#8ba1ad`, and the focus ring `#0b3f94` / `#ffe834`. Reason: British subtitles tell a second speaker by colour, and here momus is the second speaker.
- **Type.** One sans, Atkinson Hyperlegible Next, at 0.875, 1, 1.5, 1.75 and 2.25. Reason: it is drawn so that letters are not mistaken for each other, and a subtitle is read at a glance.
- **Layout.** The first screen is one picture from edge to edge, with the sentence at its top left and the subtitles in the middle of its foot. Reason: that is where subtitles stand.
- **The example.** The answer in white on black, a box for each line, and the nudge below it in yellow, larger.
- **Motion.** None: a subtitle cuts in. With less motion it is the same.

### FOUR. The cue card

`docs/design/landing-directions/four.css`.

- **Colour, light / dark.** Backdrop `#f2b8c6` / `#4b1529`; ink `#2b0a18` / `#fde9ef`; quiet ink `#5e2a3f` / `#e3b3c3`; card `#ffffff` in both; marker `#000000` in both; back of the card `#d98aa0` / `#7a2c48`. The edge of the small button is `#8a4a62` / `#b97a90`, and the focus ring `#0b2f8a` / `#ffffff`. Reason: the red of a theatre curtain, in light made pale enough not to look like an alarm, and the card is the only white thing on it.
- **Type.** Two: Kalam bold, a marker hand, for the card alone, and the system's sans for all else, at 0.875, 1, 1.125, 1.5 and 2. The card is at 4.5. Reason: cue cards are lettered with a marker, to be read from where the speaker stands.
- **Layout.** The sentence is small and the card is the largest thing on the page. The answer stands left of it, or above it on a phone. Aligned left. Reason: a speaker sees the card first.
- **The example.** The place of the card shows its back until the nudge comes, and then its face.
- **Motion.** The card is turned up once. With less motion its face is there at once.

### What drawing them changed

- ONE: the largest size is 2.5 and not 2.75, which left "talking." alone on a line.
- THREE: the subtitles begin at the left of their box. Centred, a line would move sideways with each word that arrives.
- FOUR: the first marker hand, Shantell Sans, looked childish at this size. Kalam replaced it.
- All: the lines were shortened. In ONE and THREE some had more than 80 characters.

## The typefaces

None is in the repository, and nothing was added to `package.json`. TWO, THREE and FOUR each name one file under `/fonts/`, which the later work would put
into `public/fonts/` with its licence. Without the file the page falls back to a font of the system. The page's content policy allows a
font from its own address.

| Direction | Typeface | Licence | File | Bytes |
|---|---|---|---|---|
| ONE | the system's own | none needed | none | 0 |
| TWO | Vollkorn, variable weight, Latin | SIL Open Font License 1.1 | `vollkorn-latin-wght-normal.woff2`, from `@fontsource-variable/vollkorn` 6.0.0 | 44,360 |
| THREE | Atkinson Hyperlegible Next, variable weight, Latin | SIL Open Font License 1.1 | `atkinson-hyperlegible-next-latin-wght-normal.woff2`, from `@fontsource-variable/atkinson-hyperlegible-next` 6.0.0 | 33,260 |
| FOUR | Kalam, bold, Latin | SIL Open Font License 1.1 | `kalam-latin-700-normal.woff2`, from `@fontsource/kalam` 6.0.0 | 21,964 |

## The checks of each direction

In a headless Chromium, muted, on the page built without a backend address, with the sheet linked after the page's own.

**Contrast**, the lowest of each kind, light / dark, from the colours the browser computed, rounded down. Read while the nudge is
shown, and again (text only) with the example standing still and the notice of a missing backend open. The bar is 4.5, 3, 3 and 3.

| | Body text | Large text | Edge of a control | Focus ring |
|---|---|---|---|---|
| ONE | 6.32 / 8.31 | 7.62 / 9.58 | 3.56 / 4.14 | 7.62 / 9.58 |
| TWO | 6.15 / 7.95 | 9.55 / 7.95 | 3.38 / 4.24 | 6.54 / 4.56 |
| THREE | 6.24 / 6.62 | 10.50 / 9.18 | 3.88 / 3.89 | 5.89 / 8.41 |
| FOUR | 6.62 / 7.99 | 6.98 / 7.92 | 3.84 / 4.34 | 6.96 / 14.59 |

**Keyboard, motion, requests and room**

| | Keyboard, at 390 and 1,280 wide | Less motion asked for | Requests | Room, at 320, 390, 768, 960, 1,280 and 1,920 wide |
|---|---|---|---|---|
| ONE | The three buttons of the second pass, in its order, each with a solid ring of 3 pixels. The focus stays when the example ends | Nothing moved for 6 seconds. After "Play the example" the nudge came with no animation | The page's own three files and the sheet | Nothing moves when the nudge comes or the example stops. No sideways scrolling |
| TWO | The same | The same | The same, and its font, from the same address | The same |
| THREE | The same | The same | The same, and its font, from the same address | The same |
| FOUR | The same | The same | The same, and its font, from the same address | The same |

- The animations seen without that setting were one in ONE, TWO and FOUR, and none in THREE. The words of the answer arrive as on the page as built.
- With less motion asked for, the markup of the page and its words were the same as without a sheet.
- The longest line has 77, 72, 78 and 74 characters in ONE to FOUR, at six widths from 390 to 1,920.
- In a window of 320 by 640 the walk had the same order. In FOUR the lowest 4 pixels of "Stop the example" stay below the edge of that window when it takes the focus. On the page as built 46 pixels of "Watch the sample" do.

**The note's "Do not use" list, and what comes near it**

| | Comes near | How it stands |
|---|---|---|
| ONE | "near-black with one acid accent" | In dark it is a deep navy with one pale blue block. White and blue is also a common pair: of the four this is the least its own |
| TWO | "cream with serif display and terracotta" | It has a serif and an orange card, on green and a pale grey-green. In dark the table is a near-black green beside an orange card, which is nearer |
| THREE | "near-black with one acid accent" | Yellow stands on black, but only inside the subtitles. The ground is a grey blue. In dark the page below the picture is a near-black blue |
| FOUR | "identical rounded cards" | One card, with corners of its own. At 960 wide and more the two lists stand in three columns, without cards |
| All | "01/02/03" labels | The three steps are numbered by the page's own list, because they are a sequence |
| All | a label above the content | "prepared example" is the page's own, and stays. Its frame is gone |

None of them has a gradient, a shadow, a glow, glass, a pill button, an arrow, a middle dot, small capitals, a monospace face, one
accented word in the sentence, a pulsing dot or a bounce.

## Checks

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm build` | 0, and its script and its style sheet are the second pass's, byte for byte |
| `git diff --stat 47d85d9 HEAD -- src shared convex public tests index.html README.md` | 0, and empty |
| `pnpm format:check`, with the four sheets named | 0 |

`pnpm format:check` leaves Markdown out, so it does not read this file. The type check, the linter and the tests were not run: no file that they
read was changed.

## Known limits

- THREE shows "Second 49 of 64" above the answer, beside its heading. In the page, and so for a screen reader, it comes after it.
- THREE cuts off the older words of the answer with a clip instead of a box that hides them. "keeps the newest words at the foot of a box that nobody scrolls" in `tests/src/screens/Landing.test.tsx` asks for the box, so it would have to change with it. This was read in the test, not run.
- In ONE and FOUR the system's font was that of a Linux computer. On other systems the lines can break elsewhere.
- Only the first page is drawn. The sample, the consent screen and the interview keep the look they have, so a picked direction leaves a visible step between the first page and the next until they follow.

## Not proven

- A real phone, a real screen reader, and any browser but a headless Chromium.
- What a judge or a job seeker makes of any of the four.
- The tests of the page with a direction in place.

## For the landing

This branch changes no product file, and need not land at all. The direction that is picked is built by later work, which starts from its
style sheet. The branch holds `main` at `166afe4` and the first page's second pass at `47d85d9`, with what lies under it.
