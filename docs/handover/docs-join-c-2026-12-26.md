# Handover: the joined deploy guide and build log, second pass (26 December 2026)

This is the third pass's handover and the one to read for the joined documents. It is the second pass's text with the two sentences listed under 'Sentences the third pass corrects' replaced. Where the text below says 'this pass', it means the second pass (tip `50c9dbbc1`), whose runs those were. The third pass changed no line of code, no test and no other document; what it ran itself is under 'The third pass's own checks'.

Status: complete. This branch carries `docs-join-2026-12-26.md` at `5e7cd59`, which holds `main` at `10cc590`. This pass
changes two limits in one test file and adds this handover. `docs-join-2026-12-26.md` is not edited: three of its sentences
are corrected below. Nothing is deployed, no account was used, no remote was added, nothing was pushed, no provider was
called and no key was read.

## Sentences this corrects

All three are in `docs-join-2026-12-26.md`.

| Where | As written | True words | How checked |
|---|---|---|---|
| "Calls" 2, lines 129 to 130 | "A button outside `<main>`, or one that comes after a tick, leaves every test of the file green, as the table above shows." | "A button outside `<main>`, or a button without words that comes after a tick, leaves every test of the file green, as the table above shows." | Run: the first table below. The table it speaks of tried only buttons without words |
| "Not proven", line 137 | "Nothing here changes it." | "Nothing here changes it, but that the tests of the consent screen have now been run." | Run: `tests/src/screens/Consent.test.tsx`, 41 passed. `log-6-2026-12-26.md`, line 82, lists them as read and not run |
| "Not proven", lines 138 to 139 | "git then accepts it into that folder, and still nothing reaches the git host." | "While `main` there has nothing that the copy lacks, git then accepts a commit of the copy's own into that folder, and with none answers `Everything up-to-date`. Still nothing reaches the git host." | Run: the second table below. The reader's words did not have the condition: a copy that is behind `main` is refused |

One button at a time was added to `src/screens/Consent.tsx`, each taken out again, with
`tests/src/screens/Consent.test.tsx` run after each. The button with words says "Help".

| The button | Without words | With words |
|---|---|---|
| Outside `<main>` | 41 passed | 41 passed |
| Inside `<main>`, shown once the camera is ticked | 41 passed | 8 failed, 33 passed |
| Inside `<main>`, shown once the microphone is ticked | 41 passed | 8 failed, 33 passed |

`git push` in the copy, on a stand-in for the git host, while the folder it was copied from has another branch than `main`
checked out:

| The copy | What git answers | `main` in that folder | The git host |
|---|---|---|---|
| Level with `main`, no commit of its own | `Everything up-to-date`, exit 0 | Unchanged | Unchanged |
| Level with `main` but for a commit of its own | `main -> main`, exit 0 | Now at the copy's commit | Unchanged |
| Behind `main`, no commit of its own | `! [rejected]`, exit 1 | Unchanged | Unchanged |
| Behind `main`, with a commit of its own | `! [rejected]`, exit 1 | Unchanged | Unchanged |

## What may now differ

In `tests/harness/deployCheck.test.ts`, the group "followed on a stand-in for the git host" and nothing else:

| Limit | From | To |
|---|---|---|
| Each of its 13 cases | 5 seconds, the default | 60 seconds |
| Its own preparation, before each case | 10 seconds, the default | 60 seconds |

Every expectation is as it was: with the two limits set aside, `diff` of the file at `5e7cd59` and here shows nothing and
exits 0. No other group's limit moved. A case of this group is now failed as too slow after 60 seconds, not 5. The limit is judged when the case comes back: the cases wait for git with `spawnSync`, so a command that never ends is not reported by this limit, before this change or after it.

Why 60: in the runs below no case took a full second, but the first pass and its reader saw single cases take 12 to 18
seconds on a busy disk. 60 is more than three times the slowest of those, and it is the limit that this file already gives to its preparation and to its cases that start Node afresh.

What each case took, in milliseconds, without its preparation: the file alone, three runs before the change.

| Case | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| goes back from the copy to the folder that holds main, and publishes and undoes a change there | 326 | 140 | 129 |
| says what the line back answers in any folder but the copy, and where to go from there | 203 | 104 | 84 |
| brings an undone change back by undoing the commit that undid it, and not by the same merge | 199 | 100 | 83 |
| gives a line that makes something to push when there is nothing new | 198 | 124 | 96 |
| undoes a change that is no merge with the same line | 178 | 102 | 85 |
| puts everything back when a later change stands in the way | 253 | 166 | 91 |
| says that a push from the copy is refused and reaches no host, as it is | 178 | 113 | 81 |
| says that a push from a copy with no commit of its own answers up to date, and reaches no host | 316 | 114 | 87 |
| leaves the copy as it was when main moves, and gives the lines that make a new one | 218 | 107 | 81 |
| quotes what a second run ... answers: `git remote add origin YOUR-REPOSITORY-ADDRESS` | 147 | 114 | 74 |
| quotes what a second run ... answers: `git clone . ../momus-build` | 201 | 87 | 73 |
| quotes what a second run ... answers: `git revert --no-edit -m 1 COMMIT` | 165 | 84 | 73 |
| puts an address right that was added with the words in capitals still in it | 987 | 134 | 612 |

The preparation was timed in three more runs of the group, with a clock put into it and taken out again: 138 to 364
milliseconds before a case.

The limits were tried with waits put into "undoes a change that is no merge with the same line", and taken out again:

| Limits | Wait | Result |
|---|---|---|
| New | 11 seconds in the preparation and 6 in the case | Passed |
| Old | 11 seconds in the preparation | "Hook timed out in 10000ms" |
| Old | 6 seconds in the case | "Test timed out in 5000ms" |

## Checks

26 December 2026, packages from a local store, no key set. Only this handover changed after them.

| Command | Exit code |
|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test`, first run (110 files, 4,976 passed, 2 failed): see below | 1 |
| `pnpm test`, second run, no code changed between (110 files, 4,978 passed) | 0 |
| `tests/harness/deployCheck.test.ts` alone, three times before the change (131 passed each time) | 0, 0, 0 |
| The same, three times after it (131 passed each time) | 0, 0, 0 |
| The search of `log-6-2026-12-26.md` for what the public rule forbids, on this pass's added lines and commit messages | 1 from `grep`: nothing found |

The two cases that failed are in `tests/vite.config.test.ts`, "the built page": "holds the policy before anything it loads,
and nothing the policy would stop" and "is built in bench mode with each bench page, all of them under the policy". Both ran
past the default limit of 5 seconds, at 5,116 and 5,041 milliseconds. That file alone, run twice right after with nothing
changed between, failed the same two cases the first time, at 7,394 and 5,017 milliseconds, and passed all 12 the second
time, at 850 and 522. This branch changes neither that file nor `vite.config.ts` nor `src/` nor `bench/`. The file is not
among those of this pass, so its limits were not changed. Every case of `tests/harness/deployCheck.test.ts` passed in the
full run.

## Answered

Both are settled at the choice that was built, and the owner has been told. Neither is an open question.

1. The build log's Frontend field reads "not deployed", as he chose for the Convex deployment field on 26 December 2026.
2. The log's sentence on the consent screen's tests keeps the narrower words, "when the screen opens" and "inside its
   `<main>`", which are what the tests hold.

## For his card

- The deployment guide and the build log are now on one branch, which goes in instead of the two.
- The guide tells the truth about a push from the wrong folder: git may say that everything is up to date, and that does not
  mean that the change is on the git host.
- The build log has an entry for the hosting files. It says that they are files and that nothing is served yet. Its Frontend
  field reads "not deployed".
- The organiser's skill now has its licence beside it.
- Nothing is live.
- New in this pass: the guide's tests that work with git get more time, so that a busy laptop does not fail them for being
  slow, and three sentences of the last handover are put right.

## Calls

None.

## Noted and not applied

Notes 4, 5 and 6 of the reading of the first pass, in the reader's words:

- 4: "(read, from the handover's own table) An element with `role="button"` leaves the consent tests green. If that counts as
  a button, the log's sentence would need "`<button>` elements". The log reader accepted "buttons"."
- 5: "(read) The new log entry is seven lines; the skill asks for two to six "when possible". Its heading names a commit that
  only adds a handover, as an earlier entry also does."
- 6: "For the lander: the entry names `bc3d88b`, so land by fast-forward or merge, not squash."

## Not proven

- The group on a disk as busy as the one that failed it. No load was made for this pass. What was tried is a wait longer than
  each old limit.
- The preparation that this group shares with the rest of the guide's tests, which copies the source folders, and the
  clearing away after each case. Both keep the default limit of 10 seconds, so a disk that is slow enough can still fail a
  case there.
- What `docs-join-2026-12-26.md` lists under the same heading, with the two sentences corrected above.

## For the landing

- Two files: `tests/harness/deployCheck.test.ts` and this handover. `git diff --stat 5e7cd59 HEAD` names no other.
- The branch holds `main` at `10cc590`. `main` has since moved to `1d0fd39`, the first page's second pass, which is not merged
  here. `git merge-tree --write-tree` of the two exits 0; no test was run on them together.
- It lands in the place of the first pass at `5e7cd59` and of both branches which that carries, the guide's at `bc3d88b` and
  the log's at `df6991c`. None of them lands alone.
- **A landing check can still go red on a busy disk with nothing wrong**, in the two cases of `tests/vite.config.test.ts` named
  under "Checks". Recommended for a later change: a longer limit for "the built page" alone, as here.
- By a merge and never a squash: the build log's newest entry names the commit `bc3d88b`.

## Sentences the third pass corrects

| Where in `docs-join-b-2026-12-26.md` | As written | True words | How checked |
|---|---|---|---|
| "What may now differ", line 47 | "A case of this group that hangs is now reported after 60 seconds, not 5." | "A case of this group is now failed as too slow after 60 seconds, not 5. The limit is judged when the case comes back: the cases wait for git with `spawnSync`, so a command that never ends is not reported by this limit, before this change or after it." | Read: `tests/harness/deployCheck.test.ts`, lines 1019 to 1040, where `run` calls `spawnSync` with no `timeout`, and no case of the group is `async`. Ran: a case outside the repository with a limit of 1 second and a `spawnSync` of 3 seconds, on vitest 5.1.2, failed after 3,005 milliseconds with "Test timed out in 1000ms". Traced: a command that never ends |
| "What may now differ", lines 50 to 51 | "and it is the limit that this file already gives to its other slow steps." | "and it is the limit that this file already gives to its preparation and to its cases that start Node afresh." | Read: the same file, line 233 (`beforeAll`, 60 seconds), lines 52, 694, 716 and 741 (`FRESH_NODE_MS`, 60 seconds) and line 465 (another slow case, 30 seconds) |

## The third pass's own checks

| Command | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the second pass, tip `50c9dbbc1`, onto `main` at `1d0fd39` (no conflict) | 0 |
| `git diff --stat 50c9dbbc1 HEAD` (this handover, and the 11 files that `main` changed from `10cc590` to `1d0fd39`) | 0 |
| `diff` of `git diff 10cc590 1d0fd39` and `git diff 50c9dbbc1 HEAD` without this handover (nothing) | 0 |
| `git diff --stat 0d6e505 HEAD`, from the merge commit (this handover alone) | 0 |
| `git merge-base --is-ancestor`, for `50c9dbbc1` and for `1d0fd39`, against `HEAD` | 0, 0 |
| `pnpm install --frozen-lockfile --offline` | 0 |
| `pnpm exec vitest run tests/harness/deployCheck.test.ts --maxWorkers=2`, once (131 passed) | 0 |
| The search for what the public rule forbids, on every added line and commit message from `50c9dbbc1` | 1 from `grep`: nothing found |
