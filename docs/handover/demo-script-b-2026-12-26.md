# Handover: the demo script, second pass (unit 18), 26 December 2026

Status: the script is mended and written for the presenter's own mock interview, with the camera on. No
video exists. This follows `docs/handover/demo-script-2026-12-26.md`, which stays as it was written. Where
the two differ, this one holds.

The video is now 2 minutes 57 seconds long, and 350 words are spoken: 2 minutes 30 seconds at 140 words a
minute. It was 2 minutes 55 and 346 words.

## Sentences this corrects

Lines are those of `docs/demo/script.md`, before and now.

| Before | Now | Old | New | Whose words |
|---|---|---|---|---|
| 192 | 198 | The better answer is built from what I said and noted. | The better answer is made to use what I said and noted. | The reading's. `shared/feedback/prompt.ts` asks for it, and the check covers only numbers, dates and capitalised names |
| 238 | 248 | Firecrawl reads links. | Firecrawl reads a job post's link. | The reading's. `convex/prepare.ts` reads one link, that of the post |
| 287 | 288 | `SENTRY_DSN` alone, for the sentence on Sentry | `SENTRY_DSN` and `VITE_SENTRY_DSN`, or the sentence is left out | The code's: `convex/lib/report.ts` reads the first, `src/errors/sentry.ts` the second |
| 275 | 334 | If it does not come, take the answer again. | What to do, in three steps: load the page again before "Done", no third take, then a new interview | The reading's, with two things from the code: the voice does not ask again after a reload, and a dropped connection uses up the second take |
| 230 | 240 | C1, then C2 to C6 down the page | C1, then C6, C2, C5, C3, C4. Sentry is on no screen | The reading's |
| 203 | 209 | ends at the last line of the third pass | The same end, and what is seen before it and cut after it | The reading's finding, `harness/run.ts` |
| 23 | 27, 28 | One row F1 | Two: `main`'s sentence today, and the one the first page's second pass brings | The owner's |
| 185 | 190 | `Faced the camera for` is there "only when this review has" it | When `Body language` and `Faced the camera for` are there | The code's: `src/session/OnDevice.tsx`, `shared/gaze/summarise.ts` |
| 45 to 49 | 50 to 54 | a real microphone or camera | a real microphone and camera | The owner's answer: the camera is on |
| 3, 55 | 3, 60 | No place for the video; subtitles | YouTube, Unlisted, opened signed out; burned in, and an .srt file | The owner's answer |
| 265 to 295 | 275 to 358 | For whoever records it | Written again for the presenter | Mine, from the code and the probe below |
| none | 360 | | If a made voice answers instead | The owner's answer |

The times of beat 5 from 1:55.3 and of beat 7 from 2:48.6 moved, because the two new sentences are longer. Beat
7 ends at 2:57 in place of 2:55, two seconds later than in the plan.

**In the first handover, "For the landing" is wrong.** It says to put "... and can see if you face the camera."
into row F1. That was an earlier wording. The heading is now "Practise the interview out loud. momus tells you
what is missing as you talk, and can tell you about your body language.", and it stands in the script already.

**Nothing leaned on the camera check's old words.** Another branch changes "before the first question" there
to "before you answer". The script quoted neither, and it still quotes neither.

## What was checked

| Check | What came of it |
|---|---|
| Each of the 65 quoted rows looked for in the file it names | 64 on this branch. The other is F1's second sentence, which is on the branch of the first page's second pass, at `786753f` |
| The same rows on that branch, and at `eb21dec` on the branch that tries the whole app | Only the two F1 sentences differ between them |
| Times and words added up | No line overlaps another or leaves its beat; 177 seconds; 350 words |
| The answer played through the engine by the harness's `replay`, with the scripted judge | One nudge, "You have not said the result yet.", at each rate tried from 100 to 150 words a minute. None at 152, 155, 160, 167 and 200 |
| The same at 140 words a minute, for a question not marked as asking for a result | No nudge |
| The same with a stop of one second in place of 2.9 | No nudge. With 1.5 seconds it comes |

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` | 0 (109 files, 4,847 tests) |

The type check and the suite ran at `aa97a53`. After that only this handover changed, with these exit codes, and the
linter and the format check were run again on the final text.

## For his card

The video lasts 2 minutes 57 seconds. In order, it shows:

1. You answering, a stop, the nudge that comes, and the result that was missing.
2. The first page, with what momus is.
3. A made-up job post, the questions momus writes from it, and the voice that reads the first one.
4. Your whole answer without a cut, with the app's clock running and the nudge in it.
5. The review of that answer, with how much you faced the camera.
6. The harness, with ten written answers and the live model, whatever its last run gave.
7. What stays on your device and what goes to which service, then the sample.

**What you do yourself:** one mock interview with microphone and camera, about a slow web page, in made-up words
that are in the script. Speak at about 140 words a minute, stop for two seconds before the result, and say the
result when the nudge comes. Before you start, look up whether the first question can bring that nudge: the
script says where. Then you watch the video, put it on YouTube as Unlisted, and open the link signed out.

**What waits for the live address:** your interview, and the pictures of the first page and the consent screen.
The interview needs the keys on the deployment as well. The harness needs a key and no address.

## Calls

Each is written into the script at the recommendation.

1. **Who reads the voice-over between your own words?** Recommended: one made voice reads it from the frozen
   script, and you record only the mock interview. It then says "I" and "my" over
   pictures of you, in a voice that is not yours. The other choice: you read the voice-over too, so one voice is
   heard throughout, and you record 24 more sentences.
2. **Does anything say that the voice-over is a made voice?** Recommended: yes, one line in the description on
   YouTube, and nothing in the picture. The other choice: a line in the caption of beat 2, where it speaks
   longest without you.
3. **Is 2 minutes 57 seconds close enough to the limit?** Recommended: yes, it keeps the true sentence on
   Firecrawl and leaves three seconds. The other choice: leave out "Sentry logs faults." and end at 2 minutes 55,
   with Sentry named in the caption alone.

## Words for his yes

Every spoken sentence. The voice-over:

| Beat | Old | New |
|---|---|---|
| 1 | Watch what happens when I stop. | unchanged, and the first sentence as you chose |
| 2 | This is momus, a practice interview out loud, for a job post you choose. | unchanged |
| 2 | It asks, and you answer. | unchanged |
| 2 | When you stall and something is missing, it can show a short line, while you are still answering. | unchanged |
| 2 | The review comes after the answer. | unchanged |
| 3 | I paste a job post, and some notes. | unchanged |
| 3 | Both are made up for this video. | unchanged |
| 3 | momus writes its questions from the post, and shows the line behind each one. | unchanged |
| 3 | Then a voice reads the first. | unchanged |
| 5 | This is the review. | unchanged |
| 5 | Each comment quotes my own words. | unchanged |
| 5 | The better answer is built from what I said and noted. | **The better answer is made to use what I said and noted.** |
| 5 | Under each sentence stands the source it is meant to come from. | unchanged |
| 5 | Where a fact is missing, it can leave a gap for me. | unchanged |
| 5 | Then come counts: pace, pauses, words such as maybe, and how much I faced the camera. | unchanged |
| 6 | Ten written answers test when to speak and when to stay silent. | unchanged |
| 6 | Half of them should get no nudge at all. | unchanged |
| 6 | This run asks the live model, and counts the false nudges, the missed ones, and how slow the slowest was. | unchanged |
| 7 | My camera picture stays on my device. | unchanged |
| 7 | My voice goes to AssemblyAI. | unchanged |
| 7 | My words go to Convex and Hedra. | unchanged |
| 7 | Firecrawl reads links. | **Firecrawl reads a job post's link.** |
| 7 | Sentry logs faults. | unchanged; said only if both Sentry settings are there |
| 7 | The sample needs no sign-up and no microphone. | unchanged, and the last sentence as you chose |

Your answer, in beat 4 and in part in beat 1:

| Old | New |
|---|---|
| Our seed order page took eleven seconds to open, and members gave up before they saw it. | unchanged |
| I took it on myself to find out why. | unchanged |
| First I timed each part of the page and wrote it down. | unchanged |
| Nine of the eleven seconds went on one list, because it loaded a photo of every seed we had, four hundred of them. | unchanged |
| So I changed the list to load the first twelve photos, and the rest only as you scroll. | unchanged |
| Then I tried it on a copy of the site, with the oldest phone I could borrow. | unchanged |
| The page now opens in two seconds, and members finish their orders. | unchanged |

Only if a made voice answers in your place, with the camera off, the last sentence of beat 5 becomes "Then come
counts: pace, pauses, and words such as maybe."

## Not proven

- **Nothing was recorded, and nothing was timed against a real voice.** The times are words divided by a rate.
- **No live run of the harness exists.** The command is
  `node --env-file-if-exists=.env.local harness/run.ts --live`. Whether its three passes can be read in 20
  seconds is not known either.
- **The nudge has only come from the scripted judge.** The live model may be too slow, may take an earlier
  sentence for the result, or may bring another nudge first.
- **A second take after loading the page again was not tried.** By the code it can get its nudge: the
  transcriber may be opened twice for an answer, and what was put aside for the nudges stays open unless the
  page closes it on the way out. The script therefore names a new interview as the next step.
- **Whether the first question is marked as asking for a result**, asks for an example of a slow page, and is
  read in six seconds, is the model's doing. Looking the mark up on a deployment was not tried.
- **What the review will say** is not known, nor whether it holds a figure for the camera.
- **No layout was looked at**: whether the clock, the nudge, the picture and "Done" fit on one screen, or F4 and
  F5 under the longer heading.
- **Nobody has fed a made voice to a headless browser as its microphone.** That is for the fallback only.

## For the landing

- One file, `docs/demo/script.md`, beside this handover and the first pass's, which came with the branch. The
  branch holds `main` at `10cc590b91209bd8b4f681d4a9365da323eaccad`.
- It lands in the place of the first pass's branch, whose commits it holds, and **after the first page's second
  pass**.
- **Row F1 is the only one that quotes a sentence another branch changes.** Once the first page's second pass
  has landed, the row "on `main` today" is out of date and can go, and the other loses its mark.
- The camera check's "before you answer", on the branch that tries the whole app, touches no row.
