# Hackathon log

- **Project:** momus
- **Event:** Build Break
- **What it does:** An AI interview coach: a spoken mock interview for a real job post, with coaching while you answer. So far the repository holds the backend for interview sessions, a consent screen, a set-up screen, a placeholder screen for each other step, a nudge engine tried on ten labelled answers in a harness, and the delivery measures. They are not joined up into an interview yet.
- **Live app:** not deployed
- **Repo:** none
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** none
- **Partner stack:** convex, firecrawl, assemblyai, sentry, hedra
- **Convex features:** schema, tables, indexes, queries, mutations, actions, crons, scheduled functions, file storage, realtime queries
- **Auth:** none
- **AI models:** assemblyai-stt-3-7-realtime-agent for transcription and MediaPipe's face_landmarker in the browser, each in code that only a bench page runs; the text model on Hedra is named by a setting
- **Started:** 2026-12-23T18:12:31Z
- **Last updated:** 2026-12-25T05:52:09Z

## Partner evidence

- **Convex:** a schema with five indexed tables, two of them for a spending cap on paid calls, such as those the set-up screen asks for, an action that starts a session, mutations that move it on, and a query the page subscribes to that says which step the interview is at (`convex/schema.ts`, `convex/sessions.ts`, `convex/questions.ts`, `convex/answers.ts`, `src/session/useSession.ts`, `src/renderApp.tsx`)
- **Firecrawl:** reads the page behind a link to a job post, when a person gives a link in place of the text. It needs a key, and has been tested only against a fake (`convex/lib/firecrawl.ts`, `convex/prepare.ts`, `src/screens/Setup.tsx`)
- **AssemblyAI:** live transcription, which only a bench page uses so far. The backend asks for a short-lived token, and the browser sends the sound. It needs a key, and has been tested only against a fake (`convex/transcription.ts`, `src/transcription/assemblyai.ts`, `src/bench/transcription.tsx`)
- **Sentry:** reports of failures in the page and in the backend's calls to providers, off while no address is set. They have been tested only against a fake (`src/errors/sentry.ts`, `src/main.tsx`, `convex/lib/report.ts`)
- **Hedra:** off by default: a text client that the backend uses to have questions written from a job post, and that the nudge harness uses when it is run with `--live` and a key. It has never been run against Hedra itself, and the backend refuses the call while Hedra's price is not known (`shared/hedra/chat.ts`, `convex/lib/hedraText.ts`, `convex/prepare.ts`, `harness/hedraJudge.ts`, `harness/run.ts`)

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
against Hedra itself (`shared/hedra/chat.ts`, `tests/harness/run.test.ts`). No page uses
the engine yet.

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
the sentences, but no page shows it yet (`src/review/Delivery.tsx`).

### 2026-12-24 - bfac6f1
The nudge engine asks its judge less often. It remembers which parts of an answer
earlier replies have found, and asks only at a pause where, by what it knows, a nudge
could still come (`shared/nudge/engine.ts`). On the ten labelled answers it now asks 23
times in a pass instead of 45, and still shows the six expected nudges and no false one
(`tests/harness/labelledAnswers.test.ts`). That is with the scripted judge, which calls
no model. No page uses the engine yet.

### 2026-12-24 - 3e76631
The backend has a daily spending cap for paid calls, and the app made no such call at this landing.
The most a call is said to cost is held against the day's cap before it starts. Room held
for one call is replaced by what the call did cost once that is written down; room held
for several calls together stays held until the last of them is written down or the hold
is closed. With no cap set, no room left or
no known price, the hold is refused and the call is not made (`convex/spend.ts`,
`convex/lib/paidCall.ts`). Hedra's prices are not known yet (`shared/spend/prices.ts`).
At most 20 sessions can be started in an hour, by everybody together
(`convex/sessions.ts`). The cap is tested in memory, with made-up prices
(`tests/convex/spend.test.ts`). Convex features: schema, indexes, query, mutations,
scheduled functions.

### 2026-12-24 - 7b40787
The consent step has a real screen. It asks for the microphone and the camera separately,
and the page starts no session until the microphone is agreed to (`src/screens/Consent.tsx`,
`src/session/consent.ts`). The page opens neither of them yet, and at this landing the app called none of
AssemblyAI, Hedra and Firecrawl, which the screen names. The backend can delete a session
with its questions, answers and voice files, and a job set for every 15 minutes deletes
those whose two hours are up (`convex/retention.ts`, `convex/crons.ts`). No voice file is
made yet. A function removes names and contact details from text where it can find them;
it misses some, and no text went through it at this landing (`shared/redact/redact.ts`). A built page
carries a policy that names the hosts it may load from and connect to
(`shared/policy/contentPolicy.ts`, `vite.config.ts`). Convex features: mutations, crons,
scheduled functions, file storage.

### 2026-12-25 - 87574ca
The set-up step has a real screen. A person pastes a job post or gives a link to it, and the
backend is built to have a text model on Hedra write up to six questions, each shown with
words quoted from the post (`src/screens/Setup.tsx`, `convex/prepare.ts`). Hedra's price is
not known yet, so the backend refuses that call and no questions are written
(`shared/spend/prices.ts`). A link is read through Firecrawl (`convex/lib/firecrawl.ts`).
The post, the company, the notes and the questions go through the function that removes
names and contact details where it can find them, and so does an answer when it is saved
(`convex/questions.ts`, `convex/answers.ts`). Starting a session takes a stated yes to the
microphone, which the backend cannot check (`convex/sessions.ts`). Two parts can be tried on
bench pages only: live transcription through AssemblyAI (`src/transcription/`,
`convex/transcription.ts`), and a count, made in the browser, of the share of an answer for
which the person faced the camera (`src/camera/`, `shared/gaze/`). Failures can be reported
to Sentry, and a screen that cannot be drawn gives way to an error screen (`src/errors/`,
`convex/lib/report.ts`). The tests use fakes for all four services. Since 25 December 2026 a
Convex development deployment exists and holds `main` at `a1ddcc3`; there is no production
deployment and no public address, and no model call has been made from the app. Convex
features: queries, mutations, actions, realtime query.
