# Hackathon log

- **Project:** momus
- **Event:** Build Break
- **What it does:** momus asks interview questions based on a job post, offers a short hint when you pause and reviews each spoken answer.
- **Live app:** https://momus.vercel.app
- **Repo:** https://github.com/BrianIsaac/momus
- **Frontend:** Vercel
- **Convex deployment:** https://zealous-mosquito-148.convex.cloud
- **Components:** none
- **Partner stack:** convex, firecrawl, assemblyai, sentry, hedra
- **Convex features:** schema, tables, indexes, queries, mutations, actions, crons, scheduled functions, file storage, realtime queries
- **Auth:** none
- **AI models:** assemblyai-stt-3-7-realtime-agent for transcription; glm-5.3-flash on Hedra for text, the only text model the backend will call; elevenlabs-v3 on Hedra for the voice; MediaPipe's face_landmarker in the browser
- **Started:** 2026-12-23T18:12:31Z
- **Last updated:** 2026-12-27T19:52:04Z

## Partner evidence

- **Convex:** runs live interview sessions, keeps the page in sync and enforces a daily spending limit set in production (`convex/sessions.ts`, `src/session/useSession.ts`, `convex/spend.ts`)
- **Firecrawl:** reads a job post from a link. The production key is set, but reading a link is untested on the live site (`src/screens/Setup.tsx`, `convex/prepare.ts`, `convex/lib/firecrawl.ts`)
- **AssemblyAI:** transcribed spoken answers live as the browser streamed microphone audio using a short-lived token from the backend (`convex/transcription.ts`, `src/transcription/assemblyai.ts`, `src/screens/Interview.tsx`)
- **Sentry:** can report page errors and failed provider calls. Neither the live page nor the production backend has a reporting address, so neither sends reports (`src/errors/sentry.ts`, `convex/lib/report.ts`)
- **Hedra:** wrote questions from a pasted job post, read them aloud, checked what the speaker had covered and wrote the review in live interviews (`convex/prepare.ts`, `convex/voice.ts`, `convex/nudges.ts`, `convex/feedback.ts`)

## Log

Dates and times are UTC.

### 2026-12-23 - fa94f65
Started momus as a new app. At this landing the page said what the product is and whether its
backend could be reached, or which setting was missing (`src/App.tsx`,
`src/renderApp.tsx`). The backend has a sessions table and a health query, both
tested without a deployment (`convex/schema.ts`, `convex/health.ts`). Added ten
interview answers, written by hand with a time for every word, and labelled with
where each part is said and which pauses should earn a nudge, ready to test the
live coaching before it is built
(`tests/fixtures/nudges/`). Convex features: schema, index, query, realtime query.

### 2026-12-23 - b3e01a7
A backend address the page cannot use no longer leaves it blank. The page now says
what is wrong with the address and which setting holds it (`src/config.ts`,
`src/renderApp.tsx`).

### 2026-12-24 - 9a89f26
The nudge engine exists. From the words heard, the sound and the time, it decides when
to ask a judge what has been said so far, and whether to show one of four fixed
sentences, such as "You have not said the result yet." (`shared/nudge/engine.ts`,
`shared/nudge/rules.ts`). `node harness/run.ts` plays the ten labelled answers to it on
a simulated clock, with a scripted judge that reads the labels and calls no model: each
of three passes shows the six expected nudges and no false one (`harness/run.ts`,
`shared/nudge/scriptedJudge.ts`). A `--live` option would ask a text model on Hedra
instead; it needs a key, has been tested only against a fake, and has never been run
against Hedra itself (`shared/hedra/chat.ts`, `tests/harness/run.test.ts`). No page used
the engine at this landing.

### 2026-12-24 - bc882e0
The backend now has functions that keep interview sessions with their questions and answers.
A random
secret, given to the page once, opens a session for two hours, and the backend keeps
only its SHA-256 (`convex/sessions.ts`, `convex/lib/owner.ts`). The page has a screen for
each step from consent to finished, all placeholders at this landing that said "This screen is not
built yet.", and once consent has been given a reload comes back to the same step
(`src/App.tsx`, `src/screens/`,
`src/session/useSession.ts`). It follows the session instead of the health query, so
`src/BackendStatus.tsx` is gone, and the backend functions are tested in memory, not on
a deployment (`tests/convex/`). Convex features: schema, indexes, queries, mutations,
action, realtime query.

### 2026-12-24 - faa9d29
The delivery measures exist. From the words of an answer and their timings, they count
pace, pauses of two seconds or longer, phrases such as "um" and "maybe", and, when given
a quote for it, the time to the first concrete point (`shared/delivery/measure.ts`,
`shared/delivery/wordLists.ts`). Each becomes a plain sentence, with no score, total or
comparison, and an answer nobody checked for a concrete point is not said to have none
(`shared/delivery/describe.ts`). They are tested on the ten labelled answers against
values worked out by hand (`tests/shared/delivery/measure.test.ts`). A component draws
the sentences, but no page showed it at this landing (`src/review/Delivery.tsx`).

### 2026-12-24 - bfac6f1
The nudge engine asks its judge less often. It remembers which parts of an answer
earlier replies have found, and asks only at a pause where, by what it knows, a nudge
could still come (`shared/nudge/engine.ts`). On the ten labelled answers it now asks 23
times in a pass instead of 45, and still shows the six expected nudges and no false one
(`tests/harness/labelledAnswers.test.ts`). That is with the scripted judge, which calls
no model. No page used the engine at this landing.

### 2026-12-24 - 3e76631
The backend has a daily spending cap for paid calls, and the app made no such call at this landing.
The most a call is said to cost is held against the day's cap before it starts. Room held
for one call is replaced by what the call did cost once that is written down; room held
for several calls together stays held until the last of them is written down or the hold
is closed. With no cap set, no room left or
no known price, the hold is refused and the call is not made (`convex/spend.ts`,
`convex/lib/paidCall.ts`). Hedra's prices were not known at this landing (`shared/spend/prices.ts`).
At most 20 sessions can be started in an hour, by everybody together
(`convex/sessions.ts`). The cap is tested in memory, with made-up prices
(`tests/convex/spend.test.ts`). Convex features: schema, indexes, query, mutations,
scheduled functions.

### 2026-12-24 - 7b40787
The consent step has a real screen. It asks for the microphone and the camera separately,
and the page starts no session until the microphone is agreed to (`src/screens/Consent.tsx`,
`src/session/consent.ts`). At this landing the page opened neither of them, and the app called none of
AssemblyAI, Hedra and Firecrawl, which the screen names. The backend can delete a session
with its questions, answers and voice files, and a job set for every 15 minutes deletes
those whose two hours are up (`convex/retention.ts`, `convex/crons.ts`). No voice file was
made at this landing. A function removes names and contact details from text where it can find them;
it misses some, and no text went through it at this landing (`shared/redact/redact.ts`). A built page
carries a policy that names the hosts it may load from and connect to
(`shared/policy/contentPolicy.ts`, `vite.config.ts`). Convex features: mutations, crons,
scheduled functions, file storage.

### 2026-12-25 - 87574ca
The set-up step has a real screen. A person pastes a job post or gives a link to it, and the
backend is built to have a text model on Hedra write up to six questions, each shown with
words quoted from the post (`src/screens/Setup.tsx`, `convex/prepare.ts`). Hedra's price was
not known at this landing, so the backend refused that call and no questions were written
(`shared/spend/prices.ts`). A link is read through Firecrawl (`convex/lib/firecrawl.ts`).
The post, the company, the notes and the questions go through the function that removes
names and contact details where it can find them, and so does an answer when it is saved
(`convex/questions.ts`, `convex/answers.ts`). Starting a session takes a stated yes to the
microphone, which the backend cannot check (`convex/sessions.ts`). At this landing two parts could be tried on
bench pages only: live transcription through AssemblyAI (`src/transcription/`,
`convex/transcription.ts`), and a count, made in the browser, of the share of an answer for
which the person faced the camera (`src/camera/`, `shared/gaze/`). Failures can be reported
to Sentry, and a screen that cannot be drawn gives way to an error screen (`src/errors/`,
`convex/lib/report.ts`). The tests use fakes for all four services. Since 25 December 2026 a
Convex development deployment exists and holds `main` at `a1ddcc3`; there is no production
deployment and no public address, and no model call has been made from the app. Convex
features: queries, mutations, actions, realtime query.

### 2026-12-25 - 407e7b2
Live nudges, the interviewer's voice and the review of an answer exist. No screen of the app
used them at this commit, only bench pages, and it reached `main` with the next entry. The
page gives the words it hears to the nudge engine, and the backend asks a text model on Hedra
which parts of an answer have been said (`src/nudges/`, `convex/nudges.ts`). The backend can
have a voice on Hedra speak each question, and keeps the file until the session is deleted;
without a file the browser's own speech can read the question (`convex/voice.ts`, `src/voice/`).
For the review, the text model writes comments and a better answer. A comment is kept only
when the words it quotes are in the answer. In the better answer, a number, a date or a
capitalised name that momus does not find in what the person said or noted becomes a gap,
though it can miss some (`convex/feedback.ts`, `shared/feedback/`). Hedra's prices were not known
at this commit, so the backend refused any such call. Convex features: queries, mutations,
actions, scheduled functions, file storage.

### 2026-12-26 - 5b85b6b
The parts are joined up into one app, and no screen says any more that it is not built. A
question is shown and can be read aloud, the person answers into the microphone, and at most
two nudges can come meanwhile (`src/screens/Interview.tsx`). The review of the answer follows, with
the delivery sentences and, after a yes to the camera and a three-second look at it, the share
of the answer for which the person faced it (`src/screens/Review.tsx`, `src/session/OnDevice.tsx`).
Words such as "um" are not counted there yet. At the end the session is deleted, and the
person can save a summary that is made in the browser (`src/screens/Finished.tsx`, `src/report/`).
A sample plays a made-up answer through the nudge engine, with the scripted judge, and shows a
review whose comments and better answer were written by hand. It asks the backend for nothing
(`src/sample/`, `shared/sample/`). The first page has its own design and can play the last part
of that answer (`src/screens/Landing.tsx`). Hedra's prices are known, for one text model and for
the voice, so the lack of a price no longer stops those calls (`shared/spend/prices.ts`). The
interview has been run in tests, on the backend's own functions in memory, with two questions put
in by the test and stand-ins for the microphone, the camera, the transcriber and Hedra
(`tests/src/screens/Interview.test.tsx`). No interview has been held with a real key or a real
microphone. Convex features: realtime queries, mutations, actions.

### 2026-12-26 - 10cc590
The consent screen now says who may use momus. Right under its heading, before it says where the
voice, the words and the picture go, stands "You need to be 18 or over." (`src/screens/Consent.tsx`).
Nothing checks a person's age, and the screen does not ask for it. The tests hold the sentence, its
place, and that when the screen opens the only form fields and buttons inside its `<main>` are the
boxes for the microphone and the camera and its two buttons (`tests/src/screens/Consent.test.tsx`).

### 2026-12-26 - bc3d88b
The files for hosting momus exist. They are files and not a deployment: the page is served nowhere yet.
`vercel.json` tells Vercel the one command that builds the page with the backend's address and then
publishes the backend, and which headers to send. `harness/deployCheck.ts` is a check to run after a
deployment. Given the addresses of a page and its backend, it says whether the page loads with the code
and styles it names, was built for that backend and carries its content policy, whether the backend is
ready, and whether the host sends the headers of `vercel.json`. It has been tested only against
stand-ins (`tests/harness/deployCheck.test.ts`). The steps to deploy were written down as well.

### 2026-12-27 - e0fd8ef
The nudge engine waits 900 ms before asking the judge and checks which parts matter at that pause.
A pause must qualify within two seconds. While the speaker stays silent, the reply has until 3.4 seconds
after the last word. In three passes with the live text model, all six expected nudges came within
two seconds each time (`shared/nudge/engine.ts`, `harness/run.ts`).

### 2026-12-27 - 7b31532
The sample asks for its scripted reply 600 ms into a pause so it can be ready when the pause
reaches 1.2 seconds (`src/sample/playWords.ts`, `src/nudges/useNudges.ts`,
`shared/nudge/scriptedJudge.ts`, `shared/nudge/engine.ts`, `shared/nudge/rules.ts`).
In a live interview the Convex action checks all parts of the saved question by default.
The page sends a list only when the judge needs to check fewer parts
(`src/nudges/backendJudge.ts`, `convex/nudges.ts`).

The site went live at 15:50 UTC on 27 December. The latest deployment runs this commit.
In a live interview with a microphone and camera, momus showed "You have not said the result yet."
during a pause. The review showed the share of the answer spent facing the camera, measured on
the device (`src/screens/Interview.tsx`, `shared/nudge/rules.ts`, `src/screens/Review.tsx`,
`src/session/OnDevice.tsx`).

### 2026-12-28 - d85685f
Somebody who stops before 40 seconds without saying the result now sees "You have not said the
result yet." after five seconds of silence and the judge's reply, though never before 25 seconds
(`shared/nudge/engine.ts`, `shared/nudge/rules.ts`, `src/nudges/useNudges.ts`). `node harness/run.ts
--stops` plays labelled answers broken off before 40 seconds. All 11 went right with the scripted judge.
With the live text model 10 did: once it took a general remark for a result, so no line came
(`harness/stops.ts`). The live site does not have this yet.

### 2026-12-28 - bc19546
`node harness/run.ts --live --trial --stops --model=<id>` tries another judge on written answers
and early stops (`harness/run.ts`). The app still uses the same model.

### 2026-12-28 - fa51126
At an early stop, the judge can suggest a topic from the answer in the same call that checks
for a result (`convex/nudges.ts`). This is switched off in `shared/nudge/prompt.ts`, so the line
still reads "You have not said the result yet." Ordinary pauses keep their fixed wording too.

### 2026-12-28 - b0e797c
The first page and consent screen now explain how the model can suggest a topic if someone
stops early (`src/screens/Landing.tsx`, `src/screens/Consent.tsx`). The switch remains off.

### 2026-12-28 - 36ac7f0
At an early stop, momus can now ask what happened to a subject from the answer.
If the topic is missing, late or rejected, the line stays "You have not said the result yet."
Ordinary pauses keep their fixed wording (`shared/nudge/prompt.ts`, `shared/nudge/engine.ts`).

### 2026-12-28 - c7dd078
Camera reminders are now offered as an unticked choice (`shared/nudge/prompt.ts`).
