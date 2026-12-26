# Handover: the script of the demo video, 26 December 2026

Unit 18 of `docs/plans/build-2026-12-24.md`, in the part that needs no live address, no key and no
recording. Cut from `main` at `10cc590b91209bd8b4f681d4a9365da323eaccad`; nothing is merged into it.

Status: the script is written. No video exists.

## What exists now

`docs/demo/script.md`: seven beats on the plan's times, 2 minutes 55 seconds in all. Each beat has its
start and end, the screen, the exact words on it with their file, every spoken line with its own start
and end, a caption, and what it needs before it can be recorded. What the script quotes from the first
page stands in one table at its head, and what it quotes from the consent screen in a second.

It has no test. The rule of the repository asks for one for each file in `src/`, `convex/`, `shared/` and
`harness/`. A test that held the quotes to the code would also turn red on the day the first page
changes.

## What was checked

| Check | What came of it |
|---|---|
| Each of the 53 quoted rows looked for in the file it names, with line breaks closed up | 53 found |
| The times of the beats and of every spoken line added up | No line overlaps another or leaves its beat; 175 seconds |
| The spoken words counted | 346, which is 148 seconds at 140 words a minute |
| The answer of beat 4 played through the engine by the harness's own `replay`, with the scripted judge, at six speaking rates | At 125 to 150 words a minute one nudge, "You have not said the result yet.", at the stop. At 160 none, because the stop comes before 40 seconds |
| The post, the notes and the answer put through `redact` | Nothing taken out |
| `node harness/run.ts`, the scripted run | Exit 0. It prints the three lines that beat 6 speaks of |

These were run with small scripts outside the repository.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm run test --exclude tests/src/nudges/useNudges.test.tsx` (108 files, 4,164 tests) | 0 |
| `pnpm run test tests/src/nudges/useNudges.test.tsx` (683 tests) | 0 |

The suite was run in these two pieces and not as one command. It ran at `ba23b06`; after that only this
handover and one sentence of the script changed, and the tests that read a document, the linter and the
format check were run again on the final text (exit 0 each). Only `docs/` differs from `main`.

## For his card

The video lasts 2 minutes 55 seconds. In order, it shows:

1. An answer that stops, the nudge that comes, and the result that was missing.
2. The first page, with what momus is.
3. A made-up job post, the questions momus writes from it, and the voice that reads the first one.
4. One whole answer without a cut, with the app's clock running and the nudge in it.
5. The review of that answer.
6. The harness, with ten written answers and the live model.
7. What stays on the device and what goes to which service, then the sample.

Beats 1, 3, 4 and 5 wait for the live address, the keys, a microphone and a camera. Beat 6 waits for a key
alone. Beats 2 and 7 can be tried from a local build now, and are recorded again on the live address.

## Calls

Each is written into the script at the recommendation.

1. **Who speaks?** The plan does not say. Recommended: you speak everything, the answer and the words over
   the pictures, and the app's own voice is heard once, when it reads the first question. The other
   choice: a made voice speaks over the pictures, and you are heard only in the answer.
2. **Which sentence opens it?** Recommended: "Watch what happens when I stop." The other: "I am about to
   leave something out."
3. **Which sentence ends it?** Recommended: "The sample needs no sign-up and no microphone." It sends a
   judge to the one thing they can try at once. The other: "Give it a job post, and answer out loud."
4. **Does the video speak of other coaches?** Recommended: no. The plan wants it said that they wait until
   you have finished, and nothing in the repository bears that out. The video says what momus does. The
   other: "Other coaches wait until you have finished.", once somebody has checked it.
5. **Is the camera on?** Recommended: yes, so that the review can say how much you faced it. Your picture
   is then in a public video, although the app sends it nowhere. The other: camera off. The last sentence
   of beat 5 becomes "Then come counts: pace, pauses, and words such as maybe.", and the first of beat 7
   stays true.
6. **What if the live run of the harness misses its pass mark?** Recommended: show the last run as it came.
   The voice claims no result, so no sentence changes. The other: leave the beat out, and the video lasts
   2 minutes 35 seconds.
7. **How are the captions made, and where does the video live?** The plan asks for captions and for a video
   that plays signed out, and names no place. Recommended: captions drawn into the picture, so that they
   show wherever it plays, and a video site where anyone with the link can watch without an account. The
   other: a separate caption file, which a viewer can switch off.

## Words for his yes

Every sentence spoken over the pictures:

| Beat | Sentence | What it rests on |
|---|---|---|
| 1 | Watch what happens when I stop. | Beat 4's own recording |
| 2 | This is momus, a practice interview out loud, for a job post you choose. | The first page; `src/screens/Setup.tsx` |
| 2 | It asks, and you answer. | `src/screens/Interview.tsx` |
| 2 | When you stall and something is missing, it can show a short line, while you are still answering. | `shared/nudge/engine.ts`; the first page says it with the same "can" |
| 2 | The review comes after the answer. | `src/screens/Review.tsx` |
| 3 | I paste a job post, and some notes. | What is done on the screen |
| 3 | Both are made up for this video. | "What is pasted" in the script |
| 3 | momus writes its questions from the post, and shows the line behind each one. | `shared/questions/parse.ts` drops a question whose quote is not in the post; `src/screens/Setup.tsx` shows the quote |
| 3 | Then a voice reads the first. | `src/voice/useQuestionVoice.ts` |
| 5 | This is the review. | `src/screens/Review.tsx` |
| 5 | Each comment quotes my own words. | `src/review/Feedback.tsx`: a comment is shown only when its quote is in the answer |
| 5 | The better answer is built from what I said and noted. | `shared/feedback/prompt.ts` asks for that. The check covers numbers, dates and capitalised names, and can miss some |
| 5 | Under each sentence stands the source it is meant to come from. | `src/review/BetterAnswer.tsx`, in the page's own words |
| 5 | Where a fact is missing, it can leave a gap for me. | `shared/feedback/grounding.ts` |
| 5 | Then come counts: pace, pauses, words such as maybe, and how much I faced the camera. | `shared/delivery/describe.ts`, `shared/gaze/summarise.ts` |
| 6 | Ten written answers test when to speak and when to stay silent. | `tests/fixtures/nudges/` |
| 6 | Half of them should get no nudge at all. | Five of the ten files expect none |
| 6 | This run asks the live model, and counts the false nudges, the missed ones, and how slow the slowest was. | `harness/report.ts`, with `--live` |
| 7 | My camera picture stays on my device. | The consent screen; `tests/cameraSends.test.ts` |
| 7 | My voice goes to AssemblyAI. | The consent screen |
| 7 | My words go to Convex and Hedra. | The consent screen. Names and contact details that momus finds are taken out before |
| 7 | Firecrawl reads links. | `convex/lib/firecrawl.ts`, for a post given as a link |
| 7 | Sentry logs faults. | `convex/lib/report.ts`, `src/errors/sentry.ts`, once an address for it is set |
| 7 | The sample needs no sign-up and no microphone. | The first page; `src/sample/SampleInterview.tsx` |

The answer, spoken in beat 4 and in part in beat 1:

| Sentence |
|---|
| Our seed order page took eleven seconds to open, and members gave up before they saw it. |
| I took it on myself to find out why. |
| First I timed each part of the page and wrote it down. |
| Nine of the eleven seconds went on one list, because it loaded a photo of every seed we had, four hundred of them. |
| So I changed the list to load the first twelve photos, and the rest only as you scroll. |
| Then I tried it on a copy of the site, with the oldest phone I could borrow. |
| The page now opens in two seconds, and members finish their orders. |

The captions, which are read and not spoken:

| Beat | Caption |
|---|---|
| 1 | From the answer that follows in full. The answer is made up. |
| 2 | The example on this page is prepared, and labelled so. |
| 3 | The job post and the notes are made up. The waits are cut. |
| 4 | One take, uncut. The answer is made up. |
| 5 | Written by momus after this answer. The wait is cut. |
| 6 | Ten written answers, played three times. The delay is the harness's, not that of a live interview. |
| 7 | Built on Convex, Hedra, AssemblyAI, Firecrawl and Sentry. Firecrawl reads a post given as a link; this one was pasted. |

## Not proven

- **Nothing was recorded, and nothing was timed against a real voice.** The times are words divided by a
  rate.
- **The nudge in beat 4 has only come from the scripted judge.** With the live model it has to be back about
  1.4 seconds after it is asked, or the nudge is dropped. If it is dropped, the take is repeated.
- **The first question is the model's.** Whether it asks for an example of a slow page, and whether the voice
  reads it in six seconds, is not known.
- **What the review will say is not known**, nor whether it will hold a gap or a sentence from the notes.
- **The live run of the harness has never been made.** The command is
  `node --env-file-if-exists=.env.local harness/run.ts --live`.
- **The trial takes of beats 2 and 7 were not tried in a browser.** By the code, the consent screen is drawn
  before the backend is asked for anything, so a local build with any well-formed address reaches it.

## For the landing

- One file, `docs/demo/script.md`, and this handover. The branch holds `main` at
  `10cc590b91209bd8b4f681d4a9365da323eaccad`.
- **Another branch is changing row F1**, the heading of the first page, which beat 2 names. Compared at
  that branch's tip `ce05f62`, F1 is the only one of the 53 rows that is no longer in its file. Its new
  heading is "Practise the interview out loud. momus tells you what is missing as you talk, and can see if
  you face the camera." Once it lands, put that in row F1. No spoken sentence depends on it.
- **At tip `532eb3e` of the branch that tries the whole app**, all 53 rows are still there. It was still at
  work, so look again when it lands.

Where the plan asks for something the app does not do, the beat shows what the app does:

| The plan | The app | The beat |
|---|---|---|
| Beat 2: "other coaches wait until you have finished" | No file bears it out, and no screen says it | Not said. Call 4 |
| Beat 1 is a nudge about the result, within 15 seconds | That nudge is considered only from 40 seconds after the first word (`shared/nudge/rules.ts`) | The last 15 seconds of beat 4, and the caption says so |
| Beat 7: "the partners at work", Firecrawl among them | Firecrawl is called only for a link (`src/screens/Setup.tsx`), and the plan's beat 3 pastes the post | The caption says that this post was pasted |
| Beat 7: Sentry among them | No screen names Sentry, and it is sent something only when a part fails and an address is set | Spoken, and in the caption |
| Beat 6: "delay" | The harness plays the answers on a clock of its own, with an assumed 300 ms for the transcript and the model's measured time (`harness/replay.ts`) | The caption says that it is the harness's delay |
| Beat 5: "the plain delivery facts" | "um" is not counted (`COUNTS_FILLERS` in `src/screens/Interview.tsx`), and under "First concrete point" a real review says "This answer was not checked for a concrete point, so there is no time to give." | Neither is spoken of. The second can be seen |

The organiser's skill in `.claude/skills/buildbreak/` says nothing about a video: its three files do not
hold the word. The plan's own terms were followed: under three minutes, captions, plays signed out.
