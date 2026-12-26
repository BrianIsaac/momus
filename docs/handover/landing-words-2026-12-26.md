# The first page says what momus reads from the camera too, 26 December 2026

Status: built. Words only. No rule of a style sheet, no size, no colour and no order of blocks changed.

Three places changed: the main heading, step 2 and step 3 of "What happens". The README's sentences that repeat them, and the
picture that a link to momus shows, follow.

"L" is `tests/src/screens/Landing.test.tsx`. "Drawn" means in a headless Chromium, muted, on the built page without a backend address.

## What the camera part does

Read in the code before a word was written.

| Row | What it does | Where | Held by |
|---|---|---|---|
| C1 | The camera is the person's choice. Its box starts empty, and without a yes the camera is not opened | `src/screens/Consent.tsx:141`, `src/camera/useCamera.ts:211` | "leaves the camera up to the person, as the consent screen does" (L); "waits until the consent record says yes, and loads nothing before" (`useCamera.test.tsx`); "is never asked for without a yes to it" (`Interview.test.tsx`) |
| C2 | It reads which way the head points and which way the eyes point. Of the list the face engine gives, the eight values of the eyes are read, and none on expression | `shared/gaze/classify.ts:57`, `src/camera/faceLandmarker.ts:68` | "reads the eight values of the eyes and touches no other" (`faceLandmarker.test.ts`) |
| C3 | Each reading comes to one of three: facing the camera, away, or no face found. Facing means within 25 degrees of the person's own three-second look at the camera | `shared/gaze/classify.ts:36`, `:79` | "compares with the look at the camera, and not with straight ahead" (`classify.test.ts`) |
| C4 | It reads ten times a second while the person answers | `src/camera/useCamera.ts:19`, `:222` | "is read ten times a second" (`useCamera.test.tsx`) |
| C5 | It counts for how much of an answer the person faced the camera, as a percentage | `shared/gaze/summarise.ts:227` | "fills the figures into the three sentences of the plan" (`summarise.test.ts`) |
| C6 | It counts how often the person looked away for more than three seconds | `shared/gaze/summarise.ts:27`, `:106`, `:228` | "is told over 3 s from its first reading to its last, wherever one slip falls in it" (`summarise.test.ts`) |
| C7 | It counts for how much of an answer no face was found | `shared/gaze/summarise.ts:229` | "fills the figures into the three sentences of the plan" (`summarise.test.ts`) |
| C8 | The review of an answer shows C5, C6 and C7 under the heading "Body language" | `src/screens/Review.tsx:91`, `src/review/BodyLanguage.tsx:16` | "is off in the review and on again for the next question, without another check" (`Interview.test.tsx`); "shows the three sentences, and says how they were counted" (`BodyLanguage.test.tsx`); "is what a review says of it, under the heading that the page names" (L) |
| C9 | Without the three-second look, or with less than nine tenths of the answer seen, the review says that there is nothing to say | `shared/gaze/summarise.ts:178`, `:209`, `:211` | "without the three-second look has nothing to say" (`useCamera.test.tsx`); "says that too little was seen, from under nine tenths of the answer" (`summarise.test.ts`) |
| C10 | During an answer it gives no word on where the person looks. The line beside the picture says that the camera is on, or that no face is found | `src/camera/CameraPreview.tsx:90` | "leaves the person alone during an answer" (`CameraPreview.test.tsx`) |
| C11 | The counting runs in the browser, with an engine and a model that momus serves itself. The code that touches the camera sends nothing | `src/camera/faceLandmarker.ts:10`, `src/session/OnDevice.tsx` | "keeps the camera rule" (`cameraSends.test.ts`); "loads the engine and the model from momus itself, and lets go of them" (`faceLandmarker.test.ts`); "sends nothing of what it counted when the only answer is stopped" (`Interview.test.tsx`) |
| C12 | Its sentences say nothing on feeling, expression or a score | `shared/gaze/summarise.ts:222` | "says nothing about the person" (`summarise.test.ts`) |
| C13 | The sample uses no camera, and says so | `src/sample/SampleInterview.tsx:119` | "says on both screens what was prepared and what was not, word for word" (`SampleInterview.test.tsx`) |

What follows for the words: the camera is an "if" or a "can" (C1, C9); what it found is told after the answer and not during it (C8, C10);
"face the camera" is right and "look at the camera" or "eye contact" would say more than C3; "looked away" is counted only with its three seconds (C6).

## What holds the words

- Held by "has the one sentence, then the replay, then the two buttons, and then the rest" (L): the whole main heading, read from the rendered page.
- Held by "stands in the main heading, and in the two steps in which the camera has a part" (L): the camera's part of the heading, and the whole of steps 2 and 3, read from the rendered page.
- Held by "claims to read nothing of the person from it" (L): none of a list of words such as mood, nerves, honesty, attention and eye contact is on the page.
- Held by "says of the camera what the landing page says, and that it is counted on the device" (`tests/README.test.ts`).

The first two were red before the strings changed, and green after. The other new ones in L were green from the start: two hold code that was there, and one refuses words that the page never had.

Each taken out alone, with the test file of the page:

| Changed | Red in L |
|---|---|
| The heading loses the camera | has the one sentence, ...; stands in the main heading, ... |
| Step 2 loses the camera | stands in the main heading, ... |
| Step 3 loses the camera | stands in the main heading, ... |
| Step 2 says "momus also reads your mood." | claims to read nothing of the person from it; stands in the main heading, ... |
| A review no longer says how much the camera was faced | is what a review says of it, ... |
| A review no longer counts looks away | is what a review says of it, ... |
| The review names its camera part otherwise | is what a review says of it, ... |
| The camera is ticked beforehand | leaves the camera up to the person, ... |

**Tests elsewhere that read a changed string.** The whole `tests/` folder was searched for each old string. The old heading stood in five files:

| File | What was done |
|---|---|
| `tests/src/screens/Landing.test.tsx` | follows the new heading |
| `tests/src/App.test.tsx` | follows the new heading |
| `tests/src/renderApp.test.tsx` (twice) | follows the new heading |
| `tests/README.test.ts` | follows the new first line of the README |
| `tests/index.test.ts` | unchanged: it reads `index.html`, which still has the old sentence. See call 1 |

The old words of steps 2 and 3 stood in no test.

## How it looks

Drawn at 320, 390, 640, 768, 960, 1,280 and 1,920 wide, light and dark, with the nudge showing, and "What happens" by itself at the same widths. Each was looked at.

- At 320, 390, 960, 1,280 and 1,920 the heading takes as many lines as before, and the example and the buttons stand where they stood.
- At 640 and 768 the heading takes four lines where it took three, so what is below it stands 35 to 38 pixels lower. The two buttons are still on the first screen there.
- No changed text ends in a line of one word, none touches an edge, and the page scrolls sideways at none of the widths.

**Mended by shortening.** A first wording, "... while you talk, and can see how much you face the camera.", took six lines from 960 wide. At 1,280 and 1,920 it pushed the example down by about 50 pixels, so that its question no longer stood level with the heading. The heading as built takes five.

**Seen, and the same before this work:** at 320 the label "prepared example" breaks into two lines, and at 1,920 step 1 ends in the short line "from it.".

## Checks

On the code of `d62eacd`; only this file changed after it.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `tests/src/screens/Landing.test.tsx` alone (49 tests) | 0 |
| `tests/src` (45 files, 1,494 tests) | 0 |
| All other tests (64 files, 3,338 tests) | 0 |
| `pnpm typecheck` | 0 |
| `pnpm format:check` | 0 |
| `pnpm lint` | 0 |
| `vite build`, into a folder outside the repository | 0 |
| `git diff 5b85b6bf HEAD -- src/screens/Landing.css` | empty |

`git diff --stat 5b85b6bf HEAD` lists the files under "For the landing" and no other. `main` moved to `10cc590` during the work, so
the same command against `main` also lists the files of the age line, which this branch does not have.

## Words for his yes

| Where | Today | As built | Rests on |
|---|---|---|---|
| Main heading, `src/screens/Landing.tsx:49` | Practise the interview out loud. momus tells you what is missing while you are still talking. | Practise the interview out loud. momus tells you what is missing as you talk, and can see if you face the camera. | C1, C3, C5 |
| "What happens", step 2 "Answer out loud", `:73` | When you stall and something is missing, a short line on the screen can tell you what. | When you stall and something is missing, a short line on the screen can tell you what. If you turn your camera on, momus also counts how much you face it. | C1, C4, C5 |
| "What happens", step 3 "Read what to change", `:79` | After each answer you see what worked, what was missing, and a better answer made from what you said and noted. | After each answer you see what worked, what was missing, and a better answer made from what you said and noted. If your camera was on, you can also read about your body language: how much you faced the camera, and how often you looked away for more than three seconds. | C1, C5, C6, C8, C9 |
| `README.md`, first line | the old heading | the new heading | C1, C3, C5 |
| `README.md`, first paragraph, after "... from what you said and noted." | nothing on the camera | If you turn your camera on, it also counts, on your device, how much you faced the camera and how often you looked away for more than three seconds. | C1, C5, C6, C11 |

**The second version**, word for word. It is drawn too, and takes the same number of lines as the built one at 320, 390, 960, 1,280 and 1,920.

| Where | Words | Rests on |
|---|---|---|
| Main heading | Practise the interview out loud. momus tells you what is missing as you talk, and can see if you look away. | C1, C3, C6 |
| Step 2 | When you stall and something is missing, a short line on the screen can tell you what. If you turn your camera on, momus also counts how often you look away for more than three seconds. | C1, C4, C6 |
| Step 3 | as built | C1, C5, C6, C8, C9 |

To take it, change the two strings in `src/screens/Landing.tsx`, the first line of `README.md` and the same sentences in the four tests above that follow the heading, and take `public/preview.png` again.

## For his card

The first page now says in its main heading that momus can also see if you face the camera. Steps 2 and 3 say what it counts when the camera is on and you have taken the three-second look: how much you faced it, how often you looked away for more than three seconds, and, in the review, how long you were out of the picture. The look of the page is unchanged, and it still promises no score and no guess at feelings.

## Calls

1. **The text beside a shared link still names only the voice.** Recommended: at the landing, put the new heading into the two descriptions in `index.html` (lines 8 and 14) and into `SENTENCE` in `tests/index.test.ts`. They are not among this work's files, so they were left. The old sentence is true, but it would stand beside a picture that shows the new heading. The other choice: leave it.
2. **The built heading, "... can see if you face the camera", over the second version, "... can see if you look away".** Recommended, because it names the camera and the face, which is the news. The other choice sounds sharper, but does not say what is watching until step 2.
3. **The example stays as it is and shows the voice alone.** Its own words are still true: it is called a made-up answer, and the card shows a nudge. It is a little lopsided now, because the heading speaks of two things and the example shows one. Recommended: leave it, because the camera says nothing during an answer about where you look (C10), so there is nothing true to show there. The other choice: a camera part in the example, which would be a new thing on the page.

## Not proven

- A real camera, a real face, a real phone, a screen reader, and any browser but a headless Chromium.
- How the new heading breaks while a stand-in font is shown, before the page's own font has come. It was drawn with that font only.
- The second version in dark, and at 640 and 768 looked at with the eye: there its lines were only listed.

## For the landing

- Files: `src/screens/Landing.tsx`, `README.md`, `public/preview.png`, `tests/src/screens/Landing.test.tsx`, `tests/src/App.test.tsx`, `tests/src/renderApp.test.tsx`, `tests/README.test.ts`, and this file.
- The branch holds `main` at `5b85b6bf`. Nothing was merged into it.
- `main` is at `10cc590` since the age line landed. Tried in a scratch copy: the two join without a conflict, and the tests of the first page, the consent screen, the README and `index.html` pass there (103 tests). The full run on the joined code was not made.
- **Nothing lands before the owner has said yes to the words.**
- The build log and the deploy guide do not quote the first page, on `main` or on the two branches that are changing them now. `hackathon.md` names the page and its design. The build plan quotes the old heading at `docs/plans/build-2026-12-24.md:699`; it was left.
- In `src/screens/Landing.tsx` the comment above the component changed with the words. No markup did.
