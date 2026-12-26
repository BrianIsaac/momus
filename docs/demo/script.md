# The script of the demo video

- **Link to the video:** none yet. Nothing has been recorded. The link goes on this line once the video is
  on YouTube, as Unlisted, and has been opened signed out.
- **Length:** 2 minutes 57 seconds. The limit is three minutes.
- **Who speaks:** the presenter answers the question out loud, in a mock interview, with the camera on, and
  reads the voice-over from this script.
- **Spoken:** 350 words, counted at 140 words a minute: 2 minutes 30 seconds of speaking. That includes
  the 19 words of the answer that beat 1 plays before beat 4 does. The app's own voice also reads one
  question, for which six seconds are kept.
- **Made up:** the job post, the notes and the answer, with the stop in it, which is deliberate. No firm,
  person, address or number in them is real, and the captions say that they are made up.
- **Real:** everything else. The interview, its nudge and its review come from the live address, in one
  interview. The one prepared thing is the example on the first page, which carries its own label.

The times follow the table of unit 18 in `docs/plans/build-2026-12-24.md`, but for the last beat, which
ends two seconds later. Words in `code style` are on the screen or in the code letter for letter, from the
file beside them.

## Quoted from the first page

What this script quotes from the first page stands in this table, and beats 2 and 7 name its rows. When
the page changes, change this table. F3 is also what the interview itself shows in beats 1 and 4.

| Row | Words on the screen | File |
|---|---|---|
| F1, on `main` today | `Practise the interview out loud. momus tells you what is missing while you are still talking.` | `src/screens/Landing.tsx` |
| F1, after the first page's second pass lands | `Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language.` | `src/screens/Landing.tsx` |
| F2 | `prepared example` | `src/sample/SampleInterview.tsx` |
| F3 | `You have not said the result yet.` | `shared/nudge/rules.ts` |
| F4 | `Watch the sample` | `src/screens/Landing.tsx` |
| F5 | `Start with my job post` | `src/screens/Landing.tsx` |
| F6 | `There is no sign-up.` | `src/screens/Landing.tsx` |

## Quoted from the consent screen

| Row | Words on the screen | File |
|---|---|---|
| C1 | `Here is where your voice, your words and your picture go.` | `src/screens/Consent.tsx` |
| C2 | `Your voice goes to AssemblyAI to be turned into text, names included.` | `src/screens/Consent.tsx` |
| C3 | `goes to an AI model hosted by Hedra.` | `src/screens/Consent.tsx` |
| C4 | `If you give a link to a job post, Firecrawl reads the page for momus.` | `src/screens/Consent.tsx` |
| C5 | `Your words may be kept on momus's own server, which Convex runs, until they are deleted.` | `src/screens/Consent.tsx` |
| C6 | `Your camera picture never leaves this device.` | `src/screens/Consent.tsx` |

## The seven beats

| Beat | Starts | Ends | Shows | Words | What it needs |
|---|---|---|---|---|---|
| 1 | 0:00 | 0:15 | A stall, the nudge, the result | 25 | needs the live address; needs a key; needs a real microphone and camera |
| 2 | 0:15 | 0:35 | What momus is | 43 | needs the live address; a trial take can be recorded from a local build with stand-ins |
| 3 | 0:35 | 1:00 | A job post, its questions, the voice | 35 | needs the live address; needs a key; needs a real microphone and camera |
| 4 | 1:00 | 1:50 | One answer, uncut | 108 | needs the live address; needs a key; needs a real microphone and camera |
| 5 | 1:50 | 2:20 | The review | 62 | needs the live address; needs a key; needs a real microphone and camera |
| 6 | 2:20 | 2:40 | The harness | 41 | needs a key; a trial take can be recorded from a local build with stand-ins |
| 7 | 2:40 | 2:57 | What stays, what goes where, the sample | 36 | needs the live address; a trial take can be recorded from a local build with stand-ins |

Beats 1, 3, 4 and 5 are one interview. Beat 1 is cut from the recording of beat 4.

In every beat the subtitles give the spoken words as they stand below. They are burned into the picture,
and an .srt file with the same words is added to the video. The caption is a second, fixed line.

### Beat 1, 0:00 to 0:15: the stall

**Screen: Interview.** The recording of beat 4 from 1:34.1 to 1:49.1. The words arrive, they stop, the
nudge comes at about 0:08.5, and the result follows.

| Words on the screen | File |
|---|---|
| `Interview` | `src/screens/Interview.tsx` |
| `Listening.` | `src/screens/Interview.tsx` |
| `You have not said the result yet.` | `shared/nudge/rules.ts` |
| `The camera is on. Your picture stays on this device.` | `src/camera/CameraPreview.tsx` |

| From | To | Who | Words |
|---|---|---|---|
| 0:00.0 | 0:02.6 | Voice-over | Watch what happens when I stop. |
| 0:04.0 | 0:07.0 | The answer | with the oldest phone I could borrow. |
| 0:09.9 | 0:15.0 | The answer | The page now opens in two seconds, and members finish their orders. |

The sound of the recording is off until 0:03.5.

**Caption:** From the answer that follows in full. The answer is made up.

### Beat 2, 0:15 to 0:35: what momus is

**Screen: the first page**, opened at 0:15 so that its example starts then. F1 is at the top. The
example carries F2, and its nudge, F3, is there from about 0:21 to 0:27. Below it are the buttons F4 and
F5. At 0:34 the pointer goes to F5.

| From | To | Who | Words |
|---|---|---|---|
| 0:15.4 | 0:21.4 | Voice-over | This is momus, a practice interview out loud, for a job post you choose. |
| 0:21.7 | 0:23.8 | Voice-over | It asks, and you answer. |
| 0:24.1 | 0:31.9 | Voice-over | When you stall and something is missing, it can show a short line, while you are still answering. |
| 0:32.2 | 0:34.7 | Voice-over | The review comes after the answer. |

**Caption:** The example on this page is prepared, and labelled so.

### Beat 3, 0:35 to 1:00: a job post becomes questions

| From | To | Screen | What happens |
|---|---|---|---|
| 0:35 | 0:42 | Set-up | The post is pasted, then the notes. The button is pressed |
| 0:42 | 0:51 | Set-up, its second step | The questions, each with its line of the post. The interview is started |
| 0:51 | 0:58 | Interview | The voice reads the first question |
| 0:58 | 1:00 | Interview | The answer is started, and the microphone opens |

The consent screen, the wait for the questions and the camera check are cut.

| Words on the screen | File |
|---|---|
| `Set-up` | `src/screens/Setup.tsx` |
| `Text of the job post` | `src/screens/Setup.tsx` |
| `Notes on your work` | `src/screens/Setup.tsx` |
| `Write my questions` | `src/screens/Setup.tsx` |
| `Your questions are ready.` | `src/screens/Setup.tsx` |
| `From the post:` | `src/screens/Setup.tsx` |
| `Start the interview` | `src/screens/Setup.tsx` |
| `Stop the voice` | `src/voice/QuestionPlayer.tsx` |
| `Start my answer` | `src/screens/Interview.tsx` |

| From | To | Who | Words |
|---|---|---|---|
| 0:35.3 | 0:38.7 | Voice-over | I paste a job post, and some notes. |
| 0:39.0 | 0:42.0 | Voice-over | Both are made up for this video. |
| 0:42.3 | 0:48.3 | Voice-over | momus writes its questions from the post, and shows the line behind each one. |
| 0:48.6 | 0:51.2 | Voice-over | Then a voice reads the first. |

From 0:52 to 0:58 the app's own voice reads the first question. Its words are the model's, so they
cannot be given here.

**Caption:** The job post and the notes are made up. The waits are cut.

### Beat 4, 1:00 to 1:50: one answer, uncut

**Screen: Interview**, from the press at 0:58 to 1:50 in one take without a cut. The clock is the app's
own: it counts down the three minutes of an answer, and stays in the picture until "Done" is pressed.

| Words on the screen | File |
|---|---|
| `Connecting. You can speak already.` | `src/screens/Interview.tsx` |
| `Listening.` | `src/screens/Interview.tsx` |
| `You have not said the result yet.` | `shared/nudge/rules.ts` |
| `The camera is on. Your picture stays on this device.` | `src/camera/CameraPreview.tsx` |
| `Show nudges while I answer` | `src/nudges/Nudge.tsx` |
| `Done` | `src/screens/Interview.tsx` |
| `Saving your answer.` | `src/screens/Interview.tsx` |

| From | To | Who | Words |
|---|---|---|---|
| 1:00.0 | 1:07.3 | The answer | Our seed order page took eleven seconds to open, and members gave up before they saw it. |
| 1:07.3 | 1:11.1 | The answer | I took it on myself to find out why. |
| 1:11.1 | 1:16.3 | The answer | First I timed each part of the page and wrote it down. |
| 1:16.3 | 1:26.1 | The answer | Nine of the eleven seconds went on one list, because it loaded a photo of every seed we had, four hundred of them. |
| 1:26.1 | 1:33.9 | The answer | So I changed the list to load the first twelve photos, and the rest only as you scroll. |
| 1:33.9 | 1:41.1 | The answer | Then I tried it on a copy of the site, with the oldest phone I could borrow. |
| 1:44.0 | 1:49.1 | The answer | The page now opens in two seconds, and members finish their orders. |

Between 1:41.1 and 1:44.0 the speaker is silent. The nudge can come from 1:42.3 to 1:43.1: the engine
shows it 1.2 to 2 seconds after the last word, or not at all. "Done" is pressed at 1:49.5.

**Caption:** One take, uncut. The answer is made up.

### Beat 5, 1:50 to 2:20: the review

**Screen: Review**, of that same answer. The picture moves down the page with the voice. The wait for
the review is cut.

| Words on the screen | File |
|---|---|
| `Review` | `src/screens/Review.tsx` |
| `What worked and what was missing` | `src/review/Feedback.tsx` |
| `This worked` | `src/review/Feedback.tsx` |
| `This was missing` | `src/review/Feedback.tsx` |
| `You said:` | `src/review/Feedback.tsx` |
| `A better answer` | `src/review/BetterAnswer.tsx` |
| `From your answer` | `src/review/BetterAnswer.tsx` |
| `From your notes` | `src/review/BetterAnswer.tsx` |
| `Missing, for you to add` | `src/review/BetterAnswer.tsx` |
| `Under each sentence is the source it is meant to come from.` | `src/review/BetterAnswer.tsx` |
| `Delivery` | `src/review/Delivery.tsx` |
| `Pace` | `shared/delivery/describe.ts` |
| `Pauses` | `shared/delivery/describe.ts` |
| `Words such as “maybe”` | `shared/delivery/describe.ts` |
| `Body language` | `src/review/BodyLanguage.tsx` |
| `Faced the camera for` | `shared/gaze/summarise.ts` |

The comments, the sentences of the better answer and the figures are written during the interview, so
they cannot be given here. `From your notes` and `Missing, for you to add` are there only when this review
has them. `Body language` is there when the camera was on during the answer, and `Faced the camera for`
only when the three-second look was taken first and the camera saw enough of the answer.

| From | To | Who | Words |
|---|---|---|---|
| 1:50.6 | 1:52.3 | Voice-over | This is the review. |
| 1:52.5 | 1:55.1 | Voice-over | Each comment quotes my own words. |
| 1:55.3 | 2:00.4 | Voice-over | The better answer is made to use what I said and noted. |
| 2:00.6 | 2:05.7 | Voice-over | Under each sentence stands the source it is meant to come from. |
| 2:05.9 | 2:11.0 | Voice-over | Where a fact is missing, it can leave a gap for me. |
| 2:11.2 | 2:18.1 | Voice-over | Then come counts: pace, pauses, words such as maybe, and how much I faced the camera. |

**Caption:** Written by momus after this answer. The wait is cut.

### Beat 6, 2:20 to 2:40: the harness

**Screen: a terminal**, large type, after
`node --env-file-if-exists=.env.local harness/run.ts --live` has run. The picture starts at the line that
names the model and moves down through all three passes. The first line of each says `passed` or `FAILED`,
and each is seen. The picture ends at the last line of the third pass, so the line after it, which counts the
passes that met the pass mark, is not in the shot. A trial take uses `node harness/run.ts`,
which asks no model and says so in its first line. That take is not for the video.

| Words on the screen | File |
|---|---|
| `Live judge:` | `harness/run.ts` |
| `passed` | `harness/report.ts` |
| `FAILED` | `harness/report.ts` |
| `Expected nudges:` | `harness/report.ts` |
| `False nudges:` | `harness/report.ts` |
| `Slowest nudge:` | `harness/report.ts` |
| `after the last word` | `harness/report.ts` |

| From | To | Who | Words |
|---|---|---|---|
| 2:20.8 | 2:25.9 | Voice-over | Ten written answers test when to speak and when to stay silent. |
| 2:26.2 | 2:30.1 | Voice-over | Half of them should get no nudge at all. |
| 2:30.4 | 2:39.0 | Voice-over | This run asks the live model, and counts the false nudges, the missed ones, and how slow the slowest was. |

The voice gives no result. The figures on the screen are those of the last run made before the
recording, whatever they are.

**Caption:** Ten written answers, played three times. The delay is the harness's, not that of a live
interview.

### Beat 7, 2:40 to 2:57: what stays, and what goes where

| From | To | Screen | What is seen |
|---|---|---|---|
| 2:40 | 2:52.6 | Consent | C1, then the pointer goes to what the voice names: C6, C2, C5, C3, C4. Sentry is on no screen |
| 2:52.6 | 2:57 | The first page | F6, then the pointer rests on F4 |

| From | To | Who | Words |
|---|---|---|---|
| 2:40.2 | 2:43.2 | Voice-over | My camera picture stays on my device. |
| 2:43.3 | 2:45.4 | Voice-over | My voice goes to AssemblyAI. |
| 2:45.5 | 2:48.5 | Voice-over | My words go to Convex and Hedra. |
| 2:48.6 | 2:51.2 | Voice-over | Firecrawl reads a job post's link. |
| 2:51.3 | 2:52.6 | Voice-over | Sentry logs faults. |
| 2:52.7 | 2:56.1 | Voice-over | The sample needs no sign-up and no microphone. |

**Caption, to 2:52.6:** Built on Convex, Hedra, AssemblyAI, Firecrawl and Sentry. Firecrawl reads a post
given as a link; this one was pasted.

**Caption, from 2:52.6:** the live address, once there is one.

## What is pasted

The job post. The field for a company stays empty, and the round stays at `Hiring manager`.

```
Web Developer. This job post is made up for a demonstration.
We run a seed library that posts vegetable seeds to gardeners.
Look after the website where members choose their seeds.
Find out why a page is slow, and fix it while people are still using it.
Explain your choices to people who do not write code.
```

The notes. The field for a name stays empty.

```
Seed order page, last spring. I was the only developer. Two members tested it for a week.
```

## For whoever records it

The presenter records two things: the mock interview of beats 3, 4 and 5, with the camera on, and the
voice-over. Beat 1 is cut from the interview. The voice-over is laid over the pictures afterwards.

**What each beat needs.**

| Beats | The live address | A key | A real microphone and camera |
|---|---|---|---|
| 1, 3, 4 and 5 | yes | yes, Hedra's and AssemblyAI's, on the deployment | yes: the microphone opens at 0:58, and the camera is on from its check to the end of the answer |
| 2 and 7 | yes | no | no |
| 6 | no | yes, in the local settings | no |

**What must be set first.** On the deployment: the text model, the transcription and the spending limit;
`HEDRA_VOICE_ID`, or the browser reads the question instead of the app's voice; and `SENTRY_DSN`, for calls to
a service that fail. In the build of the page: `VITE_SENTRY_DSN`, for faults of the page itself. Unless both
Sentry settings are there, leave out the sentence on Sentry and its name in the caption. The harness takes its
model from the local settings, so name the same model there as on the deployment.

**The mock interview, in order.** Start recording the screen and its sound before step 2.

| Step | What the presenter does | Words on the screen | File |
|---|---|---|---|
| 1 | Opens the live address, ticks the microphone and the camera, and agrees | `Agree and continue` | `src/screens/Consent.tsx` |
| 2 | Pastes the post and the notes below, leaves the company and the name empty, and presses | `Write my questions` | `src/screens/Setup.tsx` |
| 3 | Finds out whether the first question can earn the nudge, as below, and then presses | `Start the interview` | `src/screens/Setup.tsx` |
| 4 | Presses, and looks into the camera until the line with the picture begins with "Done." | `Start the three seconds` | `src/camera/CameraPreview.tsx` |
| 5 | Presses, and lets the voice read the question to its end | `Go on to the question` | `src/screens/Interview.tsx` |
| 6 | Presses, and says the first word within three seconds of the clock's start | `Start my answer` | `src/screens/Interview.tsx` |
| 7 | Says the answer of beat 4 as far as "the oldest phone I could borrow.", at 140 words a minute | `Listening.` | `src/screens/Interview.tsx` |
| 8 | Stops, and says nothing for two whole seconds | `You have not said the result yet.` | `shared/nudge/rules.ts` |
| 9 | Once the nudge is there, says the result: "The page now opens in two seconds, and members finish their orders." | `Listening.` | `src/screens/Interview.tsx` |
| 10 | Presses, and waits for the review | `Done` | `src/screens/Interview.tsx` |

**The pace.**

- The nudge about the result is considered only from 40 seconds after the first word, and it comes 1.2 to 2
  seconds after the last word or not at all. So the silence must not start sooner than 38 seconds after the
  first word. Aim for 41. If the first word comes within three seconds of the clock's start, a clock at 2:18 or
  less is late enough.
- Played to the engine by the harness, with its scripted judge, the answer gets its nudge at 150 words a minute
  and none at 152 or faster, because the stop then comes too soon. At 135 the nudge comes, but the answer runs
  past the end of beat 4, and the video has only three seconds to spare.
- Do not stop for a second anywhere else. From 25 seconds after the first word a stall can bring another nudge,
  and then no other comes for 20 seconds.
- Leave out "in the end", "as a result" and "which meant" before the stop: the engine takes them for a result.

**Which question can earn the nudge.** Only one that the model marks as asking for a result, which it is told to
do when a good answer says how the matter ended. No screen shows the mark, and the wording of a question does
not prove it. At step 3, open the table `questions` of the deployment and find the row of this interview whose
`order` is 0. Its `asks` must hold `result`. Its `voice` must say `ready`, or the question is not read by the
app's voice. If the mark is missing, no take of that question can bring this nudge: start a new interview, in
a new tab, and look again.

**If the first question does not fit the answer.** The model writes it. If it does not ask for an example of a
slow page, start a new interview, or change the answer to fit it, still made up, and keep its shape: what you
did, one concrete step, a stop, the result. Then change the words of beats 1 and 4 here and count again. If the
voice needs more than six seconds, start the shot later in the question and show the cut.

**If the nudge does not come.** It depends on the question and on the live model, whose reply has to be back
about 1.4 seconds after it is asked. Never add the nudge afterwards.

1. Load the page again before "Done" is pressed. Agree again, take the three-second look again, and answer
   once more. The voice does not read the question a second time, so the two takes meet at 0:58. Show that cut.
2. momus allows no third take of a question. A take in which the connection dropped and came back has used up
   the second one as well.
3. If the second take fails too, or "Done" was pressed, start a new interview and record beats 3 to 5 from it.

**The camera.** The app sends the picture nowhere, and the recording of the screen shows it.

- Stay in the picture. When no face is found, the line with it says so, in place of the words that beats 1
  and 4 quote.
- Keep the tab in front. The review has a figure for `Faced the camera for` only when the look of step 4 was
  taken since the last time the presenter agreed, and the camera saw at least nine tenths of the answer.
- If the review has no such figure, the last sentence of beat 5 is not true of it: record a new interview.

**What must not be seen.** No name of a person or a machine, no path, no key, no other tab, no
notification. Use a new browser profile and a terminal with a bare prompt. Look at the table `questions` where
the recording does not show it. The live run ends with a line on calls and tokens: stop the picture before it.

**Cuts.** Beat 4 has none. Every other cut that hides a wait is named in the caption.

**Where it goes.** On YouTube, as Unlisted, with the .srt file added. Open the link in a window that is signed
in to nothing, see that it plays, and then write it in the first entry of this file.

## If a made voice answers instead

This is the fallback. The mock cut, which the presenter watches before recording anything, is made this way.
Only this changes:

- **The captions of beats 1 and 4** end "The answer is made up, and a made voice reads it."
- **The pace.** The voice gives the answer at 150 words a minute or less, with the stop in it. At 167 and at 200
  words a minute no nudge comes.
- **The camera is off.** The row `The camera is on. Your picture stays on this device.` goes from beats 1 and 4,
  and the rows `Body language` and `Faced the camera for` go from beat 5. The tick for the camera in step 1,
  steps 4 and 5 and the part on the camera above go too: the voice reads the question as soon as the interview
  is started. No camera is needed, and the made voice stands in for the microphone. At the top, the made voice
  gives the answer too. The last sentence of beat 5 becomes "Then come counts: pace, pauses, and words such as
  maybe." That leaves 344 words.
- **Not proven:** nobody has fed a made voice to a headless browser as its microphone.
