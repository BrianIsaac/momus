# Working in this repository

momus is an AI interview coach: a spoken mock interview for a real job post, with short
nudges while the person is still answering. The build plan is
`docs/plans/build-2026-12-24.md`. Take one unit from it at a time and touch only the files
that unit names.

## Where things go

| Folder     | What it holds                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| `src/`     | The page: React and TypeScript, built by Vite                                                             |
| `convex/`  | The backend. `convex/_generated/` is written by a command, never by hand                                  |
| `shared/`  | Plain logic used by the page, the backend and the harness. No browser, no network                         |
| `harness/` | Command-line tools that measure the nudge engine                                                          |
| `tests/`   | One test for every source file, at the mirrored path: `src/App.tsx` is tested by `tests/src/App.test.tsx` |

## The checks

All four must exit 0 before a change is finished. None needs a key or a network.

```
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

`pnpm check` runs all four. `pnpm format` puts the format right.

After adding, renaming or removing a file in `convex/`, or changing the schema, run
`pnpm codegen` and commit what it writes. It works offline and needs no deployment. If two
branches both changed `convex/_generated/`, run it again instead of merging by hand.

## How to change things

- Write the failing test first, then the change.
- Give every function a docstring and full types.
- Use British spelling, plain hyphens and no emojis, in code and on the page.
- Pin every package to an exact version.
- Write conventional commit messages (`feat:`, `fix:`, `docs:`, `test:`, `build:`, `chore:`).
- Do not push, deploy or sign in to anything unless you were asked to.

## Keys and outside services

- Keys come from the environment and are named in `.env.example`. A missing key fails with a
  sentence that says which one. Never commit, print or log a value.
- Only the backend holds keys. The page receives nothing but short-lived tokens. Anything
  starting `VITE_` is public.
- Tests never call an outside service. They use fixtures and fakes.
- Every paid call goes through the spending cap. No cap set means no paid calls.

## What the product promises, and code must keep

- **A face never leaves the device.** Camera frames and landmarks are measured in the
  browser. They are never uploaded, stored or logged, and neither are the measures.
- **Observations, not judgements of a person.** Report what can be seen or counted, such as
  "faced the camera for 60% of this answer" or "11 seconds before the first concrete point".
  Never score or name confidence, nerves, emotion or personality.
- **Nothing invented.** Feedback and better answers use only facts the person gave. A missing
  fact is shown as a gap to fill. Every comment quotes the person's own words.
- **Consent comes first.** The microphone, the camera and every outside service wait until the
  person has agreed on the consent screen.
- **Names and contact details are removed** from text before it goes to a text model.
- **Nothing is kept after the session** unless the person asks for it.
- **Silence beats a wrong nudge.** When the nudge engine is unsure or late, it says nothing.

## This repository is public

No names, email addresses, phone numbers, paths from anyone's computer, keys or
key-shaped strings, in any file or commit message. Example people and companies are made up.

`hackathon.md` is the public build log. Keep it true to what the repository shows.
