# Handover: a start that lost its connection (26 December 2026)

Status: complete. Built on `main` at `8372d26`. It mends the limit at "Agree and continue" that
`unit-16-no-key-d-2026-12-26.md` states under "For his card" and "Calls". That file is unchanged.

## What was wrong

`sessions.start` is an action. When the client of Convex reconnects, it sends again an action that had not
left, and fails one that had: `restart()` in `src/browser/sync/request_manager.ts` of `convex` 1.52.0,
"Connection lost while action was in flight". `useSession` showed that as "Something went wrong. Try again."

## What was changed

- **The page asks again** (`src/session/useSession.ts:103`, `askForSession`). A start that was cut off is
  asked for once more when the client reports it, which is when there is a connection again. This happens
  after each cut-off, for as long as the person is on the screen and the yes to the microphone stands. Any
  other failure is told at once, as before. `wasCutOff` is the one that the questions and the reviews use.
- **The page makes the secret** (`src/session/useSession.ts:152`), one for each press: 256 random bits, as
  the backend makes them. It sends the same one each time it asks again.
- **The backend knows a repeated start by that secret.** `start` takes it (`convex/sessions.ts:31`) and
  refuses a text of another form (`:32`). `create` looks for its hash by the index `by_secret_hash` (`:50`)
  and, when a session has it, returns (`:52`) before the start is counted (`:55`). Looking and writing are in
  one mutation. The backend still keeps only the hash.

Before this, the backend could not tell a repeated start from a new one: it made a new secret for each call,
and the request carried nothing but the yes. So the change under `convex/` was needed. The table's schema did
not change. `secret` may be left out, and the backend then makes one as before; the bench pages do that.

The questions' own mend waits and does not ask again, because questions can be paid for twice. A start pays
for nothing, and with its secret it is safe to repeat, so the form followed here is the review's.

## What a person meets

The sentences are quoted from the code, and none is new or changed.

| Moment | The request had left and never arrived | The request had never left | The request arrived, its reply was lost |
|---|---|---|---|
| "Agree and continue" is pressed | The button is grey | The same | The same |
| No connection, three seconds after the press or later | "momus has no connection at the moment. It keeps trying, so leave this tab open." (`src/session/ConnectionLine.tsx:7`) | The same | The same |
| The network is back | The sentence goes and the button stays grey while the start is asked for again. Then "Connecting to the backend." (`src/App.tsx:103`) until the backend tells of the session | The same, but the client sends the first request itself | As in the first |
| After that | "Set-up", "momus writes up to six questions from a job post.", "Step 1 of 2" (`src/screens/Setup.tsx`) | The same | The same |
| Interviews made, starts counted | 1, 1 | 1, 1 | 1, 1 |

On `main` the first and the third ended in "Something went wrong. Try again." on the consent screen.

If the backend refuses the start that is asked for again, its own sentence shows, such as "Many interviews
have been started in the last hour. Try again a little later."

## What holds it

In `tests/src/session/startAfterReconnect.test.tsx`: the page with the real client of Convex, over a stand-in
socket, in front of the real functions of `convex/` in memory.

- Held by "starts by itself when the request had left and never arrived": the set-up opens, with one
  interview and one start counted. Red on `main`: the page said "Something went wrong. Try again."
- Held by "starts by itself when the request had never left": as on `main`, where it passes too.
- Held by "is the one that the backend had made already, when only the reply was lost": one interview, one
  start. Red on `main`.
- Held by "is one when the connection goes twice", in its four orders: one interview, one start.
- Held by "is not asked for again once the person has left": pressing "See the sample instead" with no
  connection sends no second request.
- Held by "is refused in the words of the backend when it has no room for another".

Each rule was taken out alone, and the named file was run. All went red.

| Rule taken out | Test that goes red |
|---|---|
| A start that was cut off is asked for again | `startAfterReconnect.test.tsx`, "had left and never arrived" and six more |
| With the same secret | `startAfterReconnect.test.tsx`, "when only the reply was lost" and three more |
| Not once the person has left | `useSession.test.ts`, "does not ask again once the person has left" |
| Only when it was cut off | `useSession.test.ts`, "shows a plain sentence for any other failure" and three more |
| A new secret for each press | `useSession.test.ts`, "makes another secret for another press" |
| A session that is there is not made again | `tests/convex/sessions.test.ts`, "makes one session, counts one start" and three more |
| It is looked for before the start is counted | `tests/convex/sessions.test.ts`, "is not refused when the first took the last place of the hour" and two more |
| The secret the page brings is the one used | `tests/convex/sessions.test.ts`, "makes one session, counts one start" and eight more |
| Only a text of the right form is taken | `tests/convex/sessions.test.ts`, the five cases of "which is no secret, and writes nothing" |

**Two older cases were changed**, both in `useSession.test.ts`, because the request now holds one thing more.
They still name all that is sent: the yes to the microphone and a secret of 64 hexadecimal digits.

## Checks

On the final code, one at a time under a memory cap:

| Command | Exit code |
|---|---|
| The four test files of this pass: `startAfterReconnect.test.tsx`, `useSession.test.ts`, `tests/convex/sessions.test.ts`, `tests/convex/lib/owner.test.ts` (169 tests) | 0 |
| The other seven test files under `tests/src/session/` (44 tests) | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `git diff --exit-code main HEAD -- src/screens/Consent.tsx` (nothing) | 0 |

## Known limits

- **A person who leaves before a request that never left.** With no network, "Agree and continue" and then
  "See the sample instead": once the network is back, the client still sends the first request, and the backend
  makes one interview that no tab holds. It has no word of the person in it and is deleted after its two hours.
  This was run on this branch. `main` has the same, read in the code: the client keeps a request that has not
  left, and has no way to take it back. Nothing is asked for a second time.
- **A connection that is lost for two hours or more, after the first request arrived.** Until the backend has
  swept the old session away, the start gives that session back, and the page says "This interview has ended or
  its two hours are up." with "Start again". The backend's half is held by "opens nothing more once the two
  hours of the first are up"; the page's half was read, not run.
- **A reload during the wait** forgets the press, as on `main`, and the person is asked for consent again.

## Not proven

- Nothing was run in a browser, on a real network or against a real deployment.
- The whole suite, the build and `pnpm codegen` were not run on this pass. No file was added under `convex/`
  and the schema is the same, so `convex/_generated/` should not change. `pnpm check` and
  `pnpm build` run the first two.
- A repeated start that reaches a real backend while the first is still at work. In memory it makes one
  session: "makes one session when the first is still being made".

## For his card

If the connection drops just after you press "Agree and continue", the set-up now opens by itself when the
network is back. You do not press again, and one interview is made, not two.

## Calls

One. **A person who presses "Agree and continue" with no network and then leaves** can leave an empty interview
behind on the backend, as the first known limit says. Recommended: leave it, since it holds nothing of the
person and goes by itself; it takes one of the hour's 20 starts. The other choice: the page holds the request
back until there is a connection, so that nothing is made for someone who has left.

No sentence is new or changed.

## For the landing

- **It needs a deployment of the backend to take effect, and the backend must not be older than the page.** A
  backend without this change refuses the page's start, because it does not know `secret`, and then no interview
  can be started at all. The build command in `vercel.json` publishes the backend before the page goes live, so
  a normal deployment is in the right order (read in `docs/deploy.md`, part 4, not run). An older page works with the new
  backend.
- **Files changed:** `src/session/useSession.ts`, `convex/sessions.ts`, `convex/lib/owner.ts`; their tests
  `useSession.test.ts`, `sessions.test.ts` and `owner.test.ts`; the new
  `tests/src/session/startAfterReconnect.test.tsx`; and this file. No package.
- **A sentence of `hackathon.md` for its next writer:** the entry of `bc882e0` says "A random secret, given to
  the page once". It was true at that landing. From this one on, the page makes the secret.
- **`unit-16-no-key-d-2026-12-26.md`** says under "For his card" that you press "Agree and continue" again when
  the request had already left. That is no longer so.
