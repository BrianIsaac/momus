# Making the video with the presenter's own recordings

The mock cut is made, with one made voice and with stand-ins for the live address. This page says what
the presenter records, and the commands that put it in. Everything the video says, and when, is in
`docs/demo/script.md`. Words in capitals, such as FOLDER, are yours to replace.

## What the kit needs

`ffmpeg` with `libass`, `node` with this repository's packages, `uv`, and a Chromium. Three folders, none
of them in the repository:

| Folder | What is in it |
|---|---|
| WORK | `takes/`, the made voice. `screens/`, the recorded screens with their marks |
| OUT | The video, its `.srt`, its frames, and `readback.txt`: what was heard against the script |
| MODELS | The weights of the recogniser that times the captions. They are fetched there once |

The mock cut's `takes/` and `screens/` are kept together in a folder of their own that no clearing of caches
touches. That folder is WORK. Without them neither command below can make a cut.

Run every command in `docs/demo/kit`. Set `UV_PROJECT_ENVIRONMENT` to a folder outside the repository first.

## Before the presenter records

In rehearsal the nudge did not always come. One recording had none, and nobody found why. Another had it
early, in a pause of about a second inside the last sentence before your stop. At the live address it also
depends on the real transcriber and the real model answering within about 1.4 seconds. You may get no nudge, or
an early one. You get two takes of a question, then you need a new interview. Never pause for a second except at
the stop.

Sentence 15 in the mock is shorter than the one you record: the mock has no camera, so it leaves out "and how
much I faced the camera". Read it as `voice-over.md` has it.

## 1. The voice-over

The presenter reads the 24 sentences of `voice-over.md`, each into a file of its own.

1. Use a quiet room and one microphone, and keep the same distance from it. A phone will do.
2. Record one file for each sentence. Wait a second, read the sentence, wait a second, stop.
3. Read each sentence as it stands, letter for letter, within its slot. The table says how long that is.
   The silence before and after the words does not count. The slots ask for about 140 words a minute. At 109 none
   of the 24 sentences fits, and the kit refuses each of them.
4. Name the files by the number of the sentence: `01`, `02`, to `24`. Anything may follow the number, and
   any kind of sound file will do, so `07.m4a` and `07 second try.wav` are both sentence 7. Keep only one
   file for a number.
5. Put them all in one folder, here called VOICE.

Then make the cut again, with that voice in place of the made one:

```
uv run python -m film.cut --work WORK --out OUT --models MODELS --voice-over VOICE
```

The kit finds the voice in each file and lays its first sound at the start of the sentence. It never
stretches or shortens one. It refuses, by name and all at once, a file that is longer than its slot, one that is
missing, one that is there twice, and one in which it hears another sentence. Record those again and
run the command again.

Then read `OUT/readback.txt`. It names each sentence in which words were heard that differ from the script. A file
with only a few words wrong is taken, and the captions still show the script's words, so this is where you find it.
A name spelt otherwise, such as "moomus", is the recogniser's. Any other word: listen to the file, and record it
again if you misread it.

## 2. The mock interview

It is recorded once, at the live address, by the ten steps under "For whoever records it" in the script. Read
that whole section first: it says what must be set, how to see whether the first question can earn the nudge,
and what to do when the nudge does not come. For the zoom, the scrolling and when to press `Done`, follow the steps
below.

1. Use a new browser profile with no other tab. Allow the microphone and the camera for the live address
   before the recording.
2. Use Chrome, or another browser made from Chromium: its zoom has the steps 250% and 300%, which you need. Firefox
   has 300% but goes from 240% to 260%, so there take 260% wherever this page says 250%.
   Fill the screen with the browser window (F11 in most browsers), so that no address and no name is seen.
   Set the screen to 1920 by 1080 with no enlarging by the system, and the browser's zoom to 250%. Then the
   type can be read on a phone. On any other screen, take the largest zoom at which your small picture, the place
   of the nudge below it and `Done` fit in the window together.

   **Your recording will look smaller than the mock cut.** The mock's picture has the shape of the room between the
   bands. A screen of 1920 by 1080 is higher, so it is fitted in whole: 1458 pixels wide, with a dark bar of 231
   at each side. Nothing of it is cut. Its type is about three quarters as large as the mock's: the app's text
   is 30 pixels high where the mock has 40. The kit holds 30 to be the least that a phone can show, so do not go
   below 250%. The review has smaller type, which would be 27 at that zoom and is 32 at 300%.
3. Record the whole screen with its sound: the presenter's voice and the voice of the app. Wear no
   headphones, or record both sounds.

   **The last word of your answer must come within 50 seconds of pressing Start my answer. Start speaking at
   once, and say the result as soon as the nudge shows.** The kit counts from the mark `answer`, and refuses the
   recording when the last word ends later than 51.9 seconds after it.

   **The answer is 108 words. To fit them and the stop into those 50 seconds, say it at about 140 words a minute.
   At 109 the words alone take about 59 seconds, and the kit refuses the recording. Read it aloud against a clock
   before you record.** At 140 it takes about 49 seconds from the first word to the last, with the stop in it. Do not
   go past 150 either: the stop then comes too early for the nudge, as the script says under "The pace".
4. Go through the steps. Wait at least one second after each screen appears. At this zoom a screen is taller than
   the window, so scroll where these say so, and never leave a button half in sight:
   - **The consent screen,** which is cut from this recording. The two ticks and `Agree and continue` are far below the
     window. Scroll to the foot of the page.
   - **The post and the notes.** Before you paste, bring the whole field into sight, and for the notes
     `Write my questions` too.
   - **The questions.** Stay at the top for three seconds, then go down once to `Start the interview`.
   - **The camera check,** which is cut too. `Start the three seconds` and `Go on to the question` are
     below the window. Scroll down until you see both. Your picture is then still in sight above them.
   - **The question.** `Start my answer` is just below the window. As soon as the screen appears, scroll down a little
     until the question is at the top. Both are then in sight. Leave them so while the voice reads.
   - **The answer.** The page jumps to its top when you press `Start my answer`. As you begin to speak, scroll
     until your small picture is at the top of the window. The place of the nudge, the clock and `Done` are then in
     sight. Do not scroll again before step 6 says so.
5. **Press `Done` only when the clock shows 2:09 or less, then touch nothing for three seconds. The video shows the 52
   seconds from your press of `Start my answer`, and the kit refuses a recording whose `review` mark comes sooner than
   that.** The clock is the one on the page, on the right above your words. It counts down from 3:00.

   You will often have finished before that: at the pace asked for, the clock shows about 2:14 to 2:10 at your last
   word. If it shows more than 2:09, say nothing, touch nothing and look into the camera until it shows 2:09.
6. After the three seconds, set the zoom to 300%: the review has smaller type than the rest. Wait until the review is
   written, and go to its top. That is the moment of the mark `review`. Stay there for five seconds. Then go down it
   slowly, over 25 seconds: the comments, the better answer, the gap, `Delivery`, `Body language`. The video shows
   these 30 seconds as they are. If the zoom or the scrolling goes wrong here, go back to the top and do the 30 seconds
   again in the same recording: the mark `review` is then the later moment.

Write down when things happen in the recording, one to a line, in a text file, here called MARKS:

```
post 0:21.0        # just before the job post is pasted. 3.5 seconds are shown from here
notes 0:33.5       # just before the notes are pasted. 3.5 seconds, to the press of "Write my questions"
questions 0:52.0   # the questions are there. 9 seconds, to the press of "Start the interview"
answer 1:20.4      # the press of "Start my answer". 7 seconds before it and 52 after it are shown, uncut
review 2:31.0      # the zoom is 300%, the review is written and you are at its top. 30 seconds
```

Then make the cut again, with that recording in beats 1, 3, 4 and 5:

```
uv run python -m film.cut --work WORK --out OUT --models MODELS --voice-over VOICE --interview RECORDING --marks MARKS
```

Without `--voice-over VOICE` the made voice still reads the voice-over. The kit hears the answer in the recording,
times its captions by it, and finds the stop, which it lays at 0:07 of beat 1. It refuses the recording when a
mark is missing or out of order, when less than 52 seconds lie between the marks `answer` and `review`, when it ends
less than 30 seconds after `review`, when the answer is not heard or runs past the end of beat 4, and when the stop is
shorter than 1.2 seconds. It does not look for the nudge: see that it is in the picture. Read
`OUT/readback.txt` here too.

## 3. The other beats

Beats 2 and 7 show a local build and beat 6 a run without a model until they are recorded again. Put each
new recording in `WORK/screens/` under the name it has in `film/cuts.tsv`, with a file of marks beside
it that has the line `start` and its time. Then take the last column, which names the stand-in, from its row.

These are recordings of the whole screen too, and are fitted in the same way. So their type has to be at least 40
pixels high on the screen: a zoom of 250% for the page, and as large a type in the terminal.

**Beat 2 is not filmed at the live address the way the mock's was.** The mock's recorder reaches only a local build,
and draws the page there 864 points wide. At the live address, record the screen as for the interview, at 250%. The mark
`start` is when the page appears, and 20 seconds are shown from there. About four seconds after `start`, scroll until
`prepared example` is at the top of the window. The nudge comes two seconds later, and the label and the nudge are then
in sight together. Do not scroll again before the nudge has gone, and then only to bring the two buttons into
sight, with the words of the answer out of it. The smallest type of this shot is then 32 pixels in the video.

The script's last caption still says "the live address, once there is one." Write the address there before the
last cut, because the caption is drawn as it stands.

When no row and no voice stands in for anything, `--final` leaves out the DRAFT band. Until then it is refused, and
says what still stands in.

## The mock cut itself

The made voice needs a file with a line `FEATHERLESS_API_KEY=`, here called KEYS. It is sent the sentences of
the script and nothing else. `film.record` needs a build of the page, here called PAGE, made in the root of the
repository with the address of the backend's stand-in:

```
VITE_CONVEX_URL=http://127.0.0.1:4391 pnpm exec vite build --outDir PAGE
```

```
uv run python -m film.script --check
uv run python -m film.voice --takes WORK/takes --key-file KEYS
uv run python -m film.slots --work WORK --models MODELS
uv run python -m film.record --work WORK --page PAGE --models MODELS interview
uv run python -m film.record --work WORK --page PAGE --models MODELS pages
uv run python -m film.cut --work WORK --out OUT --models MODELS
```

The page is recorded in a window 768 points wide and 328 high, drawn two and a half times as large. That is how a
browser 1920 pixels wide shows it at a zoom of 250%, and its layout is the one it has at that width. Only the first page
with its example, in beat 2, is recorded 864 points wide and 369 high, drawn 2.22 times as large: in a lower window its
label and its nudge are not in sight together. Its smallest type is 38 pixels high in the video. The recorder
stops with an error when either of the two is out of sight as the nudge comes or goes.
`film.record` lets the page rest where no edge of the picture cuts a line or a button. If one is cut for half a
second or longer, it prints a line that begins with `CUT:`; move that shot in `film/record.py` and record it again.

`--browser FILE` names a Chromium when Playwright has none of its own. When a take or a break of the answer
changes, record `interview` again: its picture has the words when that voice said them. Look at
`interview.marks` afterwards. `nudge` should be there once, 1.2 to 2 seconds after the stop begins. On a busy
machine the engine can stay silent, and then it is recorded again.

The kit's own checks need no key and no network:

```
uv run ruff check . && uv run ruff format --check . && uv run pyright && uv run pytest
```
