# Hackathon log

- **Project:** momus
- **Event:** Build Break
- **What it does:** An AI interview coach: a spoken mock interview for a real job post, with coaching while you answer. So far the repository holds the backend for interview sessions, a placeholder screen for each step, a nudge engine tried on ten labelled answers in a harness, and the delivery measures. They are not joined up into an interview yet.
- **Live app:** not deployed
- **Repo:** none
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** none
- **Partner stack:** convex, hedra
- **Convex features:** schema, tables, indexes, queries, mutations, actions, realtime queries
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-24T02:12:31+08:00
- **Last updated:** 2026-12-24T22:10:48+08:00

## Partner evidence

- **Convex:** a schema with five indexed tables, two of them for a spending cap that is not built yet, an action that starts a session, mutations that move it on, and a query the page subscribes to that says which step the interview is at (`convex/schema.ts`, `convex/sessions.ts`, `convex/questions.ts`, `convex/answers.ts`, `src/session/useSession.ts`, `src/renderApp.tsx`)
- **Hedra:** build tooling, off by default: a text client that only the nudge harness uses, when it is run with `--live` and a key. It has never been run against Hedra itself, and the app does not call it (`shared/hedra/chat.ts`, `harness/hedraJudge.ts`, `harness/run.ts`)

## Log

Dates and times are Singapore time (UTC+8).

### 2026-12-24 - fa94f65
Started momus as a new app. The page says what the product is and whether its
backend can be reached, or which setting is missing (`src/App.tsx`,
`src/renderApp.tsx`). The backend has a sessions table and a health query, both
tested without a deployment (`convex/schema.ts`, `convex/health.ts`). Added ten
interview answers, written by hand with a time for every word, and labelled with
where each part is said and which pauses should earn a nudge, ready to test the
live coaching before it is built
(`tests/fixtures/nudges/`). Convex features: schema, index, query, realtime query.

### 2026-12-24 - b3e01a7
A backend address the page cannot use no longer leaves it blank. The page now says
what is wrong with the address and which setting holds it (`src/config.ts`,
`src/renderApp.tsx`).

### 2026-12-24 - 5eadd43
Made the build plan more exact; no code changed. A pass of the nudge engine is now
to fail when more than one call or nudge is lost, because a coach that never speaks
shows no false nudge and no late one, and would otherwise pass. The plan also sets a
rule for the camera part, which is not built yet: a file that touches the camera does
not send anything (`docs/plans/build-2026-12-24.md`).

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
each step from consent to finished, all placeholders that say "This screen is not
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
