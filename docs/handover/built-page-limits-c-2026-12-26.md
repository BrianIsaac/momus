# Handover: the time the tests of the built page are given (26 December 2026)

This is the third pass's handover and the one to read for this work. It is the first pass's text with the sentences
listed under 'Sentences the later passes correct' replaced. Where the text copied from the first pass's handover says
'this pass', it means the first pass, whose runs those were. The second and third passes changed no line of code or
test.

Status: complete. This branch is cut from `main` at `8372d26`. It changes three limits of time in two test files and
adds the handovers of this work, one a pass. No expectation, case or name changed, and nothing outside `tests/` and
those handovers. Nothing was pushed or deployed, no provider was called and no key was read.

## Measured before the change

Each file was run alone three times. The load is the one-minute figure of `/proc/loadavg` just before the run, on a machine
with 24 processors that was busy with other work.

| Run | Load | Result |
|---|---|---|
| `tests/vite.config.test.ts`, 1 | 18.97 | 12 passed |
| `tests/vite.config.test.ts`, 2 | 7.29 | 12 passed |
| `tests/vite.config.test.ts`, 3 | 6.91 | 12 passed |
| `tests/harness/deployCheck.test.ts`, 1 | 17.25 | 131 passed |
| `tests/harness/deployCheck.test.ts`, 2 | 5.96 | 131 passed |
| `tests/harness/deployCheck.test.ts`, 3 | 12.58 | 131 passed |

Every case of `tests/vite.config.test.ts`, in milliseconds, runs 1, 2 and 3:

| Case | 1 | 2 | 3 |
|---|---|---|---|
| the built page: holds the policy before anything it loads, and nothing the policy would stop | 719 | 355 | 383 |
| the built page: is built in bench mode with each bench page, all of them under the policy | 274 | 243 | 281 |
| the built page: never has a small file written into it as an address of its own | 15 | 9 | 14 |
| writePolicy: writes the policy into every page that is built | 10 | 11 | 9 |
| writePolicy: stops a build with an address the page cannot use | 2 | 2 | 2 |
| writePolicy: leaves the pages of the development server alone | 12 | 16 | 13 |
| copyFaceEngine: puts the engine and its licence into the build, unchanged | 627 | 780 | 46 |
| copyFaceEngine: is part of the build of the page | 1 | 1 | 1 |
| copyFaceEngine: gives the development server the same files, and leaves it the rest | 150 | 58 | 79 |
| listPages: builds the app and every bench page in bench mode | 1 | 0 | 1 |
| listPages: builds the app alone in every other mode | 0 | 0 | 0 |
| listPages: builds the app when there is no bench page yet | 0 | 0 | 0 |

**No case of this file took more than a second in these three runs.** The slowness came back later, in the third of the runs
after the change, below. Earlier figures of it, for the first two cases of the table, are in `docs-join-c-2026-12-26.md`
under its checks:

| Earlier run | First case | Second case |
|---|---|---|
| The full suite | 5,116, failed | 5,041, failed |
| The file alone, right after | 7,394, failed | 5,017, failed |
| The file alone, again | 850, passed | 522, passed |

Vitest does not stop the work of a case that runs past its limit, which is why a failed figure can be well past 5 seconds.
Each of the four says that at least that long was needed, and none says how long an unhurried run takes.

Every case of `tests/harness/deployCheck.test.ts` that took more than a second in a run, in milliseconds:

| Case | 1 | 2 | 3 | Limit before |
|---|---|---|---|---|
| a page whose js file sends its headers and never ends | 1,504 | 1,502 | 1,503 | none stated: 5 seconds |
| a page whose css file sends its headers and never ends | 1,502 | 1,501 | 1,502 | none stated: 5 seconds |
| stand-in for the git host: says that a push from the copy is refused and reaches no host, as it is | 10,551 | 100 | 127 | 60 seconds |
| the same group: says that a push from a copy with no commit of its own answers up to date | 3,846 | 112 | 138 | 60 seconds |
| the same group: undoes a change that is no merge with the same line | 3,481 | 95 | 199 | 60 seconds |
| the same group: says what the line back answers in any folder but the copy | 3,237 | 110 | 122 | 60 seconds |
| the same group: brings an undone change back by undoing the commit that undid it | 2,687 | 92 | 121 | 60 seconds |
| the same group: leaves the copy as it was when main moves | 2,254 | 95 | 109 | 60 seconds |
| the same group: puts everything back when a later change stands in the way | 1,785 | 97 | 127 | 60 seconds |

## Measured after the change

The same two files, three times each, with the new limits. The two cases that build the whole page, in milliseconds:

| Case | 1 (load 7.70) | 2 (load 7.11) | 3 (load 7.56) |
|---|---|---|---|
| the built page: holds the policy before anything it loads, and nothing the policy would stop | 597 | 420 | **5,996** |
| the built page: is built in bench mode with each bench page, all of them under the policy | 278 | 285 | 282 |

**The third run is the slowness itself: 5,996 ms is past the old limit of 5 seconds, and the case passed under the new
one.** The two "never ends" cases of `tests/harness/deployCheck.test.ts` took 1,502 or 1,503 ms in each of the three runs.

## The limits

| Where | Limit | Why this figure |
|---|---|---|
| `tests/vite.config.test.ts`, the two cases that build the whole page | 30 seconds each | Four times 7,394 ms, the longest figure on record, and five times 5,996 ms, the longest of the runs here. A build that hangs still fails within half a minute. It is the figure the repository already gives its slow cases, in `tests/convex/spend.test.ts` and `tests/shared/redact/redact.test.ts` |
| `tests/harness/deployCheck.test.ts`, the group "a page whose %s file" | 10 seconds a case | The two slow cases wait out a patience of 1.5 seconds that they set themselves, and added at most 4 ms to it in six runs, at loads from 5.96 to 17.25. This leaves 8.5 seconds for the rest, where the default left 3.5 |

The group of the stand-in for the git host already states 60 seconds, almost six times its longest run here, and is
unchanged. The forms are the repository's own: a third argument for a case, and `{ timeout }` for a group. No default was
raised.

## The diff of the tests, whole

```diff
diff --git a/tests/harness/deployCheck.test.ts b/tests/harness/deployCheck.test.ts
index 11a96bd..4562581 100644
--- a/tests/harness/deployCheck.test.ts
+++ b/tests/harness/deployCheck.test.ts
@@ -363,7 +363,7 @@ describe('deployCheck', () => {
     expect(result.code).toBe(1);
   });
 
-  describe.each(['js', 'css'])('a page whose %s file', (type) => {
+  describe.each(['js', 'css'])('a page whose %s file', { timeout: 10_000 }, (type) => {
     const sent = { 'Content-Type': TYPES[type] };
 
     it.each<[string, string, Answer]>([
diff --git a/tests/vite.config.test.ts b/tests/vite.config.test.ts
index 5d262a9..901824a 100644
--- a/tests/vite.config.test.ts
+++ b/tests/vite.config.test.ts
@@ -82,7 +82,7 @@ describe('the built page', () => {
     const styles = [...files].filter(([name]) => name.endsWith('.css')).map(([, css]) => css);
     expect(styles).not.toEqual([]);
     expect(styles.filter((css) => css.includes('url(data:'))).toEqual([]);
-  });
+  }, 30_000);
 
   it('is built in bench mode with each bench page, all of them under the policy', async () => {
     const files = await buildFiles({ configFile: 'vite.config.ts', mode: 'bench' });
@@ -103,7 +103,7 @@ describe('the built page', () => {
       expect(page.first, name).toBeLessThan(page.firstLoaded);
       expect(page.inline, name).toEqual([]);
     }
-  });
+  }, 30_000);
 
   it('never has a small file written into it as an address of its own', async () => {
     const icon = '<svg xmlns="http://www.w3.org/2000/svg"/>';
```

## Checks

On the final code. The six runs of tests and the type check ran one after another.

| Command | Exit code |
|---|---|
| `pnpm exec vitest run --project node tests/vite.config.test.ts`, before the change, three times | 0, 0, 0 |
| `pnpm exec vitest run --project node tests/harness/deployCheck.test.ts`, before the change, three times | 0, 0, 0 |
| The first of these after the change, three times (12 passed each time; load 7.70, 7.11, 7.56) | 0, 0, 0 |
| The second after the change, three times (131 passed each time; load 7.56, 7.02, 9.83) | 0, 0, 0 |
| `pnpm exec biome lint --error-on-warnings` on the two test files | 0 |
| `pnpm exec biome format` on the two test files | 0 |
| `pnpm typecheck` | 0 |
| `git diff main HEAD -- src convex shared harness bench` | 0, and prints nothing |
| `git diff main HEAD -- tests` | 0, and prints the three limits above |

`pnpm test`, the whole suite, was not run: the change was to be checked with the two files alone.

## Calls

None. The two slow cases each build the page, in different modes: one as it is published, the other in bench mode, which
builds the app again beside every bench page. The first holds the published build, so it keeps a build of its own. One build
for the file would not serve both.

## Not proven

- That 30 seconds is always enough. The slowness was met once in the six runs of the file here, at 5,996 ms, in the first
  case only. The second case was not slow in any of them, and its limit rests on the earlier figures. No load was made on
  purpose.
- What makes a run slow. The one-minute load does not explain it alone: the first case took 719 ms at 18.97 and 5,996 ms at
  7.56.
- `copyFaceEngine`, "puts the engine and its licence into the build, unchanged", which took between 46 and 780 ms before the
  change. It stayed under a second in those runs, so it keeps the default of 5 seconds, and a slow enough disk could still fail it.

## Sentences the later passes correct

| Where | As written | The true words | How it was checked |
|---|---|---|---|
| "Measured before the change", under the table of earlier runs | "A case that fails on its limit is stopped there, so the four failed figures say that at least that long was needed, and not how long the case would have taken." | "Vitest does not stop the work of a case that runs past its limit, which is why a failed figure can be well past 5 seconds. Each of the four says that at least that long was needed, and none says how long an unhurried run takes." | Read in vitest 5.1.2, the version `pnpm-lock.yaml` pins: `withTimeout` in `dist/chunks/run.*.js` rejects the promise it waits on and aborts the signal of the case. Neither of the two cases takes that signal. A function that returns after its limit is failed then |
| "Calls" | "The two slow cases do not repeat each other's work: one builds the page as it is published and the other in bench mode, with every bench page." | "The two slow cases each build the page, in different modes: one as it is published, the other in bench mode, which builds the app again beside every bench page. The first holds the published build, so it keeps a build of its own." | Read in `vite.config.ts`: in bench mode `listPages` returns the app and then every bench page. The second case expects `index.html` among its seven pages, and each case calls `buildFiles`, which builds afresh |
| The opening, under "Status" | "It changes three limits of time in two test files and adds this handover. No expectation, case or name changed, and nothing outside `tests/` and this file." | "It changes three limits of time in two test files and adds the handovers of this work, one a pass. No expectation, case or name changed, and nothing outside `tests/` and those handovers." | `git diff --stat main HEAD` lists the two test files and one handover for each pass, and nothing else |
| "For the landing" | "Files: `tests/vite.config.test.ts`, `tests/harness/deployCheck.test.ts` and this handover. No package, no generated file and no other document changed." | "Files: `tests/vite.config.test.ts`, `tests/harness/deployCheck.test.ts` and the handovers of this work, one a pass. No package, no generated file and no other document changed." | `git diff --stat main HEAD` lists the two test files and one handover for each pass, and nothing else |

## The second pass's own checks

| Command | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the first pass's branch, at `b30f2d4` | 0, no conflict |
| `git merge-base --is-ancestor b30f2d4 HEAD` | 0 |
| `git diff e619530 HEAD -- tests src convex shared harness bench`, from the merge commit | 0, and prints nothing |
| `git diff b30f2d4 HEAD --name-only` | 0, and prints this handover alone |
| `git merge-tree --write-tree main HEAD`, with `main` at `8372d26` | 0, no conflict |
| `git diff --check e619530 HEAD` | 2: it names four blank lines of the diff quoted above, copied as they were |
| The formatter on this handover | Not run: `biome.json` leaves out every Markdown file, and `AGENTS.md` gives no other formatter |
| `grep -nEi` over the second pass's added lines and commit messages, for what the public rule forbids | 1: nothing found |

## The third pass's own checks

In the second pass's checks above, 'this handover' is the second pass's.

| Command | Exit code |
|---|---|
| `git merge --no-ff --no-edit` of the second pass's branch, at `ab8d26e` | 0, no conflict |
| `git merge-base --is-ancestor ab8d26e HEAD` | 0 |
| `git diff 9c0fc97 HEAD -- tests src convex shared harness bench`, from the merge commit | 0, and prints nothing |
| `git diff --stat main HEAD`, with `main` at `8372d26` | 0, and lists the two test files and the handovers of this work alone |
| `git merge-tree --write-tree main HEAD`, with `main` at `8372d26` | 0, no conflict |
| `grep -nEi` over the third pass's added lines and commit messages, for paths on a computer, the owner's name, email addresses, key-shaped strings, sums of money and attribution lines | 1: nothing found |

No test, type check, linter or build was run by the third pass: it changed words alone.

## Noted by the reading and not applied

The reading of the second pass left three notes, in its own words here. 'Row' is a row of the reading's own table. The branch
to land is now the one named under "For the landing" below, and not the one in the third note.

> - Row 4: the sentence is the earlier vetting's own wording and holds, but the reason a figure runs far past the limit is narrower than it says. Vitest's timer cannot fire while the build holds the thread. Work that is only awaited would be failed at about 5 seconds, though still not stopped.
>
> - Row 21: an empty folder was made, as the brief told the pane to. It holds nothing to clean beyond itself.
>
> - The private copy's kept "Only here" section still names the first pass's branch under "For the landing". The brief told the pane to keep it as it was. The branch to land is `agent/momus-momus-built-page-limits-20261226T140011-d7614c`.

## For the landing

This branch, `agent/momus-momus-built-page-limits-20261226T140453-f8e807`, holds the second pass's tip, `ab8d26e`, and
with it the first pass's, `b30f2d4`, and lands in the place of both.

Files: `tests/vite.config.test.ts`, `tests/harness/deployCheck.test.ts` and the handovers of this work, one a pass. No
package, no generated file and no other document changed.
