# The first page's words, second pass, 26 December 2026

Status: built. Words only: no style sheet, class name, element or layout rule is changed from `main`.

**Read this first.** Every sentence stands as the owner approved it. The new main heading is true as a "can". **The new sentences of
steps 2 and 3 and of the README are not exactly true in one sequence, a reload of the page**, and they do not say that the
three-second look is started with a button. Both sequences were run. They stand under "Calls" with the words that would be true.
No words were changed on that account.

This pass follows `landing-words-2026-12-26.md` and lands in its place. It replaces that file's tables of words, its second version,
its calls 1 and 2, its line counts under "How it looks", and its "For the landing". That file's table of what the camera part does
still stands. Two sentences of it were corrected in place, and nothing else in it.

"L" is `tests/src/screens/Landing.test.tsx`.

## Each sentence against the code

The whole page was run with the real backend functions in memory and a made-up face reader, camera and microphone, in a throwaway
test file (9 cases) that is not in the repository. What the review said:

| Sequence | The part "Body language" in the review |
|---|---|
| Camera not ticked | not there |
| Camera ticked, refused by the browser | not there |
| Camera on, look not taken | "There was no three-second look at the camera to compare this answer with, so there is nothing to say." |
| Camera on, eight seconds in front of it, "Start the three seconds" not pressed | the same sentence |
| Look taken | "Faced the camera for 100% ...", "Looked away ... 0 times", "Out of the picture for 0% ..." |
| Look taken, second question | the three sentences again, without a new look |
| Look taken, then turned away | 0%, 1 time, 0% |
| Look taken, then the camera covered | 0%, 0 times, 100% |
| Look taken, answered, page loaded again, agreed again | not there, and the saved summary has nothing of the camera |
| Look taken, page loaded again before the answer, agreed again, no new look | "There was no three-second look ..." |

| Sentence | Exactly true? |
|---|---|
| Main heading | Yes, as a "can". With the camera on and the look taken, the review tells the three things above under the heading "Body language" (`src/review/BodyLanguage.tsx`). The heading promises no advice, no mark, and no reading of feelings or of the movements of a face |
| Step 2 | In every sequence but the reload before the answer; and the look counts only when its button is pressed |
| Step 3 | In every sequence but the two reloads; and the same on the button |
| README, camera sentence | As step 2. "on your device" is held by `tests/cameraSends.test.ts` |
| Beside a shared link | As the main heading |

## What holds the words

- Held by "has the one sentence, then the replay, then the two buttons, and then the rest" (L): the whole main heading.
- Held by "stands in the main heading, and in the two steps in which the camera has a part" (L): the whole of steps 2 and 3.
- Held by "names the three-second look, without which a review has nothing of it to say" (L), which is new: both steps name the three
  seconds, step 3 also that enough was seen, and a review without the look, or with too little seen, has no "Faced the camera",
  "Looked away" or "Out of the picture" in it.
- Held by "is what a review says of it, under the heading that the page names" (L): with figures, the review has all three sentences
  that step 3 names. The third was added in this pass.
- Held by "begins with the one sentence" and "says of the camera what the landing page says, and that it is counted on the device"
  (`tests/README.test.ts`).
- Held by "says in the title and the description what the one sentence says" and "says the same in the preview, with a picture of the
  size it gives" (`tests/index.test.ts`).

The tests were committed red before the words: 13 cases failed in the five files (L 3, `App` 4, `renderApp` 2, README 2, `index` 2).
No assertion was removed or loosened.

## How it looks

Drawn in a headless Chromium, muted, light, from the built page without a backend address, and looked at enlarged.

| Width | Heading: lines on `main`, now | Step 2 | Step 3 |
|---|---|---|---|
| 320 | 5, 6 | 3, 6 | 4, 12 |
| 390 | 4, 5 | 2, 5 | 3, 9 |
| 640 | 3, 4 | 2, 3 | 2, 6 |
| 768 | 3, 4 | 2, 3 | 2, 6 |
| 960 | 5, 6 | 2, 5 | 3, 9 |
| 1,280 | 5, 6 | 2, 4 | 2, 6 |
| 1,920 | 5, 6 | 2, 4 | 2, 7 |

What a person would notice:

- **At 1,280 and 1,920 the example no longer stands level with the heading.** Its question begins about 50 pixels lower than on `main`,
  with empty space above it, because the heading is one line taller. The same is in the picture beside a shared link. See call 2.
- The two buttons stand 29 to 56 pixels lower. On the first screen of 1,280 by 800, only the top edge of "What happens" is left.
- At 320, 960 and 1,280 the heading has a short fourth line, "as you talk, and".
- Step 3 is by far the longest block of the page. At 1,280 step 2 ends in the short line "face it.".
- Nothing is cut and nothing reaches past an edge at any of the seven widths, and the page does not scroll sideways, at 320 neither.

`public/preview.png` was taken again at 1,200 by 630. The whole heading, both buttons and the nudge are in it.

## Checks

The code did not change after `acd31dd`; only this file did.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` (109 files, 4,853 tests) | 0 |
| `pnpm codegen` (it changed nothing) | 0 |
| `vite build`, into a folder outside the repository | 0 |
| The five changed test files, each alone, three times in a row (80 tests a round) | 0 each time |
| `git diff main -- '*.css'` | empty |

They ran in the work tree and not in a fresh clone.

## Words as they now stand

| Where | Today on `main` | As built | Held by |
|---|---|---|---|
| Main heading, `src/screens/Landing.tsx:49` | Practise the interview out loud. momus tells you what is missing while you are still talking. | Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language. | "has the one sentence, ..." (L) |
| Step 2, `src/screens/Landing.tsx:73` | When you stall and something is missing, a short line on the screen can tell you what. | The same, and then: If you turn your camera on and first look into it for three seconds, momus also counts how much you face it. | "stands in the main heading, ..." and "names the three-second look, ..." (L) |
| Step 3, `src/screens/Landing.tsx:81` | After each answer you see what worked, what was missing, and a better answer made from what you said and noted. | The same, and then: If you looked into the camera for three seconds first, and it saw enough of your answer, you can also read about your body language: how much you faced the camera, how often you looked away for more than three seconds, and how long you were out of the picture. | the same two (L) |
| `README.md:3` | the old heading | the new heading | "begins with the one sentence" (`tests/README.test.ts`) |
| `README.md:8` | nothing on the camera | If you turn your camera on and first look into it for three seconds, momus also counts, on your device, how much you faced the camera and how often you looked away for more than three seconds. | "says of the camera what the landing page says, ..." (`tests/README.test.ts`) |
| Beside a shared link, `index.html:8` and `:14` | the old heading | the new heading | "says in the title and the description ..." and "says the same in the preview, ..." (`tests/index.test.ts`) |

The title of a shared link and the made-up example on the page are unchanged. The comment above the component in
`src/screens/Landing.tsx` is as the first pass left it.

## For his card

The first page now says in its main heading that momus can tell you about your body language. Steps 2 and 3 say what that takes, a
three-second look into the camera first, and what you can then read. A shared link says the same as the heading. The heading is one
line longer, so on a wide screen the example beside it starts a little lower than the heading.

## Calls

1. **A reload loses what the camera counted, and the page does not say so.** After a reload the review has no body language in it, and
   the look has to be taken again before the next answer. Also, looking into the camera counts only after "Start the three seconds" is
   pressed. Recommended: leave the approved sentences. After a reload the interview screen asks for the look again, with its
   button, and the first page would get longer still. The other choice, words that are true in these sequences too:
   - Step 2: "If you turn your camera on and first take the three-second look into it, momus also counts how much you face it. If you load the page again, take the look again."
   - Step 3: "If you took the three-second look into the camera first, and it saw enough of your answer, you can also read about your body language, until you load the page again: how much you faced the camera, how often you looked away for more than three seconds, and how long you were out of the picture."
   - README: "If you turn your camera on and first take the three-second look into it, momus also counts, on your device, how much you faced the camera and how often you looked away for more than three seconds. If you load the page again, take the look again."
2. **On a wide screen the longer heading pushes the example down, so the two no longer start level.** Recommended: take the words as
   they are now, and let the example start level with the heading again in a small piece of work on the style sheet, which this pass was
   not to touch. The other choices: leave it, or a heading short enough for five lines.

## Not proven

- A real camera, a real face, a real phone, a screen reader, and any browser but a headless Chromium.
- Dark: not drawn in this pass. No colour changed.
- A camera that stops, a tab that is hidden or a picture that freezes in the middle of an answer: read in the code, not run through the
  whole page.
- The words offered under call 1 were not drawn and have no test.
- How a real messaging app shows the shared link.

## Each new rule taken out alone

One change at a time in the work tree, the test file run, and the change put back.

| Taken out | Red |
|---|---|
| Heading: "your" of "your body language" | "has the one sentence, ..."; "stands in the main heading, ..." (L) |
| Step 2: "first" | "names the three-second look, ..."; "stands in the main heading, ..." (L) |
| Step 3: "first" | the same two (L) |
| Step 3: "enough of" | the same two (L) |
| README, first line: "your" | "begins with the one sentence" |
| README, camera sentence: "first" | "says of the camera what the landing page says, ..." |
| `index.html`, the description: "your" | "says in the title and the description what the one sentence says" |
| `index.html`, the preview's description: "your" | "says the same in the preview, ..." |
| A review without the look says "Faced the camera for 0% of this answer" | "names the three-second look, ..." (L) |

## For the landing

- The branch holds `main` at `10cc590` and the whole first pass (`ce05f62`), merged without a conflict. **It lands in the place of the
  first pass**, which is not to be landed by itself.
- Files: `src/screens/Landing.tsx`, `README.md`, `index.html`, `public/preview.png`, `tests/src/screens/Landing.test.tsx`,
  `tests/src/App.test.tsx`, `tests/src/renderApp.test.tsx`, `tests/README.test.ts`, `tests/index.test.ts`,
  `docs/handover/landing-words-2026-12-26.md` and this file.
- **The demo script quotes one sentence that changes**: row F1 of its table "Quoted from the first page", the main heading. Rows F2 to
  F6 are unchanged on the page.
- The build plan still quotes the old heading (`docs/plans/build-2026-12-24.md:699`). It was left.
- Nothing is deployed and nothing was pushed.
