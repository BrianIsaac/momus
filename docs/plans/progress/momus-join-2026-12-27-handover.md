# Handover: six branches joined into one, and the résumé's box set into the new layout

The code is that of `4e1fb14`. Later commits change only this file.

## For his card

- **Questions mended:** Hedra refused every request because momus turned the model's reasoning off. It now asks for the least instead.
- **Dropped connection:** "Agree and continue" goes on by itself when the network is back, and makes one interview, not two.
- **Tests of the built page:** three time limits are longer, so a slow moment of the computer is less likely to fail them.
- **Demo video:** its script and the kit that cuts it are in the repository. Nothing was recorded again on the new screens.
- **New layout:** every screen fills its window in two sides, and you see yourself at a good size while you answer.
- **Résumé:** set-up takes one, pasted or from a file. The questions and the better answers use it.
- **Joined by hand:** `Setup.tsx`, the only conflict. Two faults that only the join had are mended: a second, unstyled file button, and set-up running past the window.
- **Where the box sits:** right column, under the notes, with "Choose a file" on its label's line and most of the column's room. At your window's size it all fits in one window. On a phone it comes last, before the button.
- **Checks:** all pass, 5,126 tests. No paid call was made, and no real model has seen a résumé yet.
- **By your yes:** the consent screen, the first page and the README now say "what you type, paste or choose from a file ..., a job post, notes or your résumé included".
- **For your yes, set-up.** Old: "momus writes up to six questions from a job post." New: "momus writes up to six questions from a job post, and from your résumé if you give one."
- **For your yes, first page and README.** Old: "... that it does not find in what you said or noted." New: "... that it does not find in what you said or noted, or in your résumé."
- **For your yes, the notes' hint.** Old: "The questions come from the post alone. The notes are for the better answers." New: "The notes are for the better answers, and the questions do not use them."
- **For your yes, words with nothing before them:** those of the résumé's box, and "From your résumé" on the review. They are listed under "Calls", 1.
- **For your yes, not built.** Old: "momus could not write the questions. Try again." New, for a refusal only: "momus could not write the questions, because the service that writes them refused the request. Trying again is unlikely to help. What you filled in stays in this tab."

## The merges

Each tip was the one named in the brief. Each was merged with `git merge --no-ff --no-edit`, in this order.

| Branch | Tip | Merge | Conflict |
|---|---|---|---|
| `questions-400` | `c2a5ae7` | `0ff49d9` | None |
| `start-after-reconn` | `0a134fb` | `a094968` | None |
| `built-page-limits` | `601b194` | `26525f5` | None |
| `mock-cut-d` | `9d28743` | `99c8eb4` | None |
| `experience` | `fa402f6` | `ea43539` | None |
| `resume` | `b324307` | `055b313` | `src/screens/Setup.tsx` |

| File that two branches changed | What was kept |
|---|---|
| `src/screens/Setup.tsx`, by hand | The layout's two sides, table and foot. From the résumé: its state, its line in the call, its place in what "Start again" keeps, its field after the notes, and the changed hint of the notes |
| `convex/prepare.ts`, joined by git and read | The limit of 4,000 tokens, and the résumé's argument, message, length check and kept field |
| `convex/feedback.ts`, joined by git and read | The limit of 4,000 tokens, and the résumé's message, source and schema |

## What the join changed after the merges

| Commit | Change |
|---|---|
| `256a94c` | The consent sentence, in the owner's approved words, on the consent screen, the first page and in the README, with the tests that hold it. The tests were changed first and seen to fail. No other word of the consent screen changed |
| `81f2ea3` | The two short sentences, which still wait for a yes. A commit of their own, so they can be taken back alone |
| `4e1fb14` | The résumé's box in the layout, below |

**Two faults that neither branch had alone**, both seen in a browser and caught by no test:

- The layout's rule for fields gives each `input` a display of its own, and that beat `hidden`. The browser's own "Choose File, No file chosen" stood below the real button. The rule in `src/styles.css` now leaves a hidden input out.
- At 1,654 by 1,030 set-up was 1,114 high empty and 1,168 filled, where the layout's was 1,030. The company, the round and the end of the résumé's field were out of the window.

**The box now.** "Choose a file" stands on the line of the label, as high as a field. The file's sentence stands below the hint. From 1,360 wide the notes keep their least height and the résumé takes the rest of the column. The tab order is the notes, "Choose a file", the résumé, "Write my questions".

## What was seen

Headless Chromium on the development server, with the real `convex/` code in memory (the demo kit's stand) and prepared replies. The browser could reach no other host. The labelled picture, ONE the layout branch and TWO this one, is where the brief asks for it.

| Checked | Result |
|---|---|
| Set-up at 8 sizes, 320 to 2,560 wide, light and dark, empty and filled: does it scroll sideways | At none |
| Set-up at 1,654 by 1,030 and 2,560 by 1,440, empty and filled | One window |
| Set-up at 1,360 by 768 and 1,366 by 650 | It scrolls (970 to 1,056 high), where the layout's fitted at 1,360 by 768. The button stays in sight |
| A résumé of 15,199 characters | The sentence shows, and the form does not go. The page is then 57 pixels higher than the window |
| A press of "Write my questions" with a résumé from a text file | The questions show |
| The consent screen as it opens, asked again without the microphone, with the microphone ticked, with both ticked, and while a session starts, wide and on a phone | The new sentence in each, the old one in none. It fits one window at 1,654 by 1,030 |

## The request, with the repository's fakes

A throwaway test, not committed, took the made-up résumé of `tests/fixtures/resumes/resume.ts` through both calls, at the real prices.

| | Questions | Better answer |
|---|---|---|
| `reasoning_effort` | `minimal` | `minimal` |
| `max_tokens` | 4,000 | 4,000 |
| Messages | Instructions, **résumé**, company, post | Instructions, question, answer, notes, **résumé** |
| Names and contacts of the résumé left in the request, by the fixture's list | None | None |

The better answer kept "I cut the run to 35 minutes." as from the résumé, and made the number a gap when the résumé did not hold it.

What was held before each call, in millionths of a US dollar. The raised limit alone is 2,000 of each.

| Résumé | Questions | Better answer |
|---|---|---|
| None | 2,363 | 2,540 |
| The made-up one | 2,557 | 2,696 |
| 14,999 characters | 4,677 | 4,816 |

These agree, within 3 millionths, with the sum worked out from the bytes sent and the raised limit. They replace the figures of the résumé's handover, which were measured with the old limits.

## Checks

On `4e1fb14`, through the memory-capped runner:

| Command | Exit code |
|---|---|
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test`, 5,126 tests in 122 files | 0 |
| `pnpm codegen`, which changed nothing | 0 |
| `vite build`, into a folder outside the repository | 0 |
| In the demo kit: `pytest`, 42 tests, and `python -m film.script --check` | 0 and 0 |

No test was added. The two faults are ones of layout, and the tests run without one.

## Calls

1. **New words of the résumé's box**, built, with nothing before them:
   - "Your résumé" (label), "Choose a file" (button), "From your résumé" (review), "(from your résumé)" (saved summary).
   - "Paste it, or choose a file. momus reads the file on this device and sends only the text in the box, without the names and contact details it finds. The questions and the better answers use it."
   - "Reading the file on this device." and "The text of the file is in the box. Read it, and cut what you do not want to send."
   - "That résumé is too long. It has 18,234 characters, and momus can use 15,000, about five pages. Cut what matters least for this job." and "momus is still reading your file."
   - "momus can read a PDF, a Word file that ends in .docx, or a plain text file. Paste the text of this one instead."; "momus found no text in that file. It may be a scan or a picture. Paste the text instead."; "That file is larger than 10 MB. Paste the text of it instead."; "That PDF is locked with a password. Paste the text instead."; "momus could not read that PDF. Paste the text instead.", and the same for "that Word file" and "that file".
2. **Two more sentences of the first page are short of the résumé.** Not built, because nobody has asked for them. Recommended:
   - Old: "Paste it or give a link. momus writes up to six questions from it." New: "Paste it or give a link. momus writes up to six questions from it, and from your résumé if you give one."
   - Old: "a better answer made from what you said and noted." New: "a better answer made from what you said and noted, and from your résumé."
3. **Still open from the six handovers**, each with its recommendation there: what an interview counts as in money, nudges that come too late, and the reason that the log hides (`questions-400`, calls 2, 3 and 5); the list of questions on the last screen (`experience`, call 1).

## For the landing

1. **The development deployment.** It holds the fault pane's backend (`628f68a`), not this one. Bringing it up to this tip is the cockpit's step after the landing. This pane pushed to no deployment.
2. **The backend goes before the page, or with it.** From `start-after-reconnect`: "It needs a deployment of the backend to take effect, and the backend must not be older than the page. A backend without this change refuses the page's start, because it does not know `secret`, and then no interview can be started at all." From `resume`: "The backend has to be deployed before the page or with it: an older one refuses the new argument."
3. **`hackathon.md`.** Not touched here.
   - From `start-after-reconnect`: "the entry of `bc882e0` says 'A random secret, given to the page once'. It was true at that landing. From this one on, the page makes the secret."
   - From `questions-400`: "`hackathon.md` still says that transcription has been tested only against a fake and that nothing has been run against Hedra itself."
   - From `resume`: "`hackathon.md` has no entry for this yet."
4. **The live trial of the résumé.** From `resume`: "Any real model, and the development deployment. The live trial is left for the join." The brief of this join allows no paid call, so it is still to be done, after step 1.
5. **Nothing to do for the other three.** `built-page-limits`: "No package, no generated file and no other document changed." `mock-cut-d`: "Only this branch's tip lands, in the place of every earlier pass". `experience` asks for no step.
6. **One new package** came with the résumé, `pdfjs-dist` 6.5.438, so a checkout needs `pnpm install`.

## Not checked

- Any real model with a résumé, a real camera, a real phone, Safari and Firefox.
- A PDF or a Word file in the joined page: only a text file was chosen. Their readers are as the résumé's branch left them, and their tests pass.
- **The demo kit's walk on the new screens.** It was made for the old layout, at 250% and 300% zoom. Its tests and its script's check pass, but no recording was made. Walk it once before the video is recorded.
- The bench pages.
