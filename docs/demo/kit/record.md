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

Run every command in `docs/demo/kit`. Set `UV_PROJECT_ENVIRONMENT` to a folder outside the repository first.

## 1. The voice-over

The presenter reads the 24 sentences of `voice-over.md`, each into a file of its own.

1. Use a quiet room and one microphone, and keep the same distance from it. A phone will do.
2. Record one file for each sentence. Wait a second, read the sentence, wait a second, stop.
3. Read each sentence as it stands, letter for letter, within its slot. The table says how long that is.
   The silence before and after the words does not count.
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

## 2. The mock interview

It is recorded once, at the live address, by the ten steps under "For whoever records it" in the script. Read
that whole section first: it says what must be set, how to see whether the first question can earn the nudge,
and what to do when the nudge does not come.

1. Use a new browser profile with no other tab. Allow the microphone and the camera for the live address
   before the recording.
2. Fill the screen with the browser window (F11 in most browsers), so that no address and no name is seen.
   Set the zoom to 125%, or to 150% if the question, the place of the nudge and `Done` are all in sight.
3. Record the whole screen with its sound: the presenter's voice and the voice of the app. Wear no
   headphones, or record both sounds.
4. Go through the steps. Wait at least one second after each screen appears.
5. When the review is written, stay at its top for five seconds. Then go down it slowly, over 25 seconds: the
   comments, the better answer, the gap, `Delivery`, `Body language`. The video shows these 30 seconds as they are.

Write down when things happen in the recording, one to a line, in a text file, here called MARKS:

```
post 0:21.0        # just before the job post is pasted. 3.5 seconds are shown from here
notes 0:33.5       # just before the notes are pasted. 3.5 seconds, to the press of "Write my questions"
questions 0:52.0   # the questions are there. 9 seconds, to the press of "Start the interview"
answer 1:20.4      # the press of "Start my answer". 7 seconds before it and 52 after it are shown, uncut
review 2:31.0      # the review is written. 30 seconds
```

Then make the cut again, with that recording in beats 1, 3, 4 and 5:

```
uv run python -m film.cut --work WORK --out OUT --models MODELS --voice-over VOICE --interview RECORDING --marks MARKS
```

Without `--voice-over VOICE` the made voice still reads the voice-over. The kit hears the answer in the recording,
times its captions by it, and finds the stop, which it lays at 0:07 of beat 1. It refuses the recording when a
mark is missing or out of order, when the answer is not heard or runs past the end of beat 4, and when the stop is
shorter than 1.2 seconds. It does not look for the nudge: see that it is in the picture.

## 3. The other beats

Beats 2 and 7 show a local build and beat 6 a run without a model until they are recorded again. Put each
new recording in `WORK/screens/` under the name it has in `film/cuts.tsv`, with a file of marks beside
it that has the line `start` and its time. Then take the last column, which names the stand-in, from its row.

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

`--browser FILE` names a Chromium when Playwright has none of its own. When a take or a break of the answer
changes, record `interview` again: its picture has the words when that voice said them. Look at
`interview.marks` afterwards. `nudge` should be there once, 1.2 to 2 seconds after the stop begins. On a busy
machine the engine can stay silent, and then it is recorded again.

The kit's own checks need no key and no network:

```
uv run ruff check . && uv run ruff format --check . && uv run pyright && uv run pytest
```
