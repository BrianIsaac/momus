# momus

Practise the interview out loud. momus tells you what is missing as you talk, and can tell you about your body language.

![The momus home page with an example answer about a project deadline and the buttons "Watch the sample" and "Start with my job post".](readme/home.png)

momus is a spoken mock interview for a real job post. It writes the questions from the post, and
from your résumé if you give one. While you answer, it can show one short line when something is
missing, such as "You have not said the result yet." After each answer it says what worked and
builds a better answer from what you said and noted and from your résumé. If you turn your camera on
and first look into it for three seconds, momus also counts, on your device, how much you faced the
camera and how often you looked away for more than three seconds. It gives no score and does not
guess your feelings. It leaves a gap in the better answer for a number, a date or a capitalised name
that it does not find in what you said or noted, or in your résumé. It can miss some, and it can get
other things wrong.

Started on 24 December 2026 for [Build Break](https://buildbreak.sh).

Demo video: https://youtu.be/9UzulJMLA4M

## Try it without a key

You need Node 22.22.2 or later in the 22 line, 24.15 or later in the 24 line, or 26, and pnpm 9.

```
pnpm install
pnpm dev
```

Open the address it prints and press "Watch the sample". A made-up answer plays word by word, and the
nudge comes from the same engine that a real interview uses. The sample needs no backend, no key, no
microphone and, once the page has loaded, no network.

![At second 48 of the sample answer, momus says "You have not said the result yet."](readme/nudge.png)

![The sample review shows the answer, the notes and four comments quoting what worked and what was missing.](readme/review.png)

## Run an interview

An interview needs a Convex deployment and keys for the services below.

1. Copy `.env.example` to `.env.local`. It names every setting and says what each is for.
2. Run `npx convex dev`. It asks you to sign in, makes a deployment and fills in its address.
3. Set the backend's keys on that deployment with `npx convex env set`.
4. Set `DAILY_SPEND_CAP_CENTS` there too. Without it, momus makes no paid call.
5. Run `pnpm dev`.

## What it sends where

| What | Where | Why |
|---|---|---|
| Your voice, with any names you say | AssemblyAI | To turn it into text |
| What you say, and what you type, paste or choose from a file other than your name and a link, a job post, notes or your résumé included, without the names and contact details momus finds | An AI model hosted by Hedra | To write the questions, find what is missing, and comment |
| The text of your résumé, if you give one, treated as the notes are: without the names and contact details momus finds | The same AI model | To write the questions and the better answers |
| The file of your résumé | Nowhere. It is read in the browser, and its text is put in a box where you can cut it | |
| The questions | A voice hosted by Hedra, when one is set | To read them aloud |
| A link to a job post | Firecrawl | To read the page |
| Your words | momus's own backend, on Convex | To run the interview |
| The page | Served by Vercel | |
| That something failed, without your words | Sentry, when an address for it is set | To find faults |
| The name you give in set-up | Nowhere. It stays in the tab | |
| Your camera picture | Nowhere. It is measured in the browser | |

Before anything is recorded, the consent screen says where your voice, your words and your picture go,
and what AssemblyAI and Hedra may do with what they receive. momus does not find every name or
number, so leave out any that you would not want to share. The backend deletes a session, with its
words, no later than about two and a quarter hours after it starts.

## Test it

```
pnpm check
```

This runs the type check, the linter, the format check and the tests. None of them needs a key, and
the tests call no outside service.

`node harness/run.ts` plays ten labelled answers to the nudge engine and counts which nudges are
right. `pnpm bench` serves a page for each part that can be tried on its own.

## Find your way

| Folder | What it holds |
|---|---|
| `src/` | The page |
| `convex/` | The backend |
| `shared/` | Plain logic that the page, the backend and the harness use |
| `harness/` | The tools that measure the nudge engine |
| `bench/` | A page for each part that is tried on its own |
| `tests/` | The tests, each at the path of what it tests |

`hackathon.md` is the build log.
