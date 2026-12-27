# Handover: set-up takes a résumé

## For his card

- Set-up has a box "Your résumé" under "About you, if you like". You paste it, or press "Choose a file" for a PDF, a Word file (.docx) or plain text. The file is read in your browser and its text lands in the box, where you can cut it. It is optional.
- It is used in two places: writing the questions (from the post and the résumé) and the better answer after each question. The nudges are as before.
- A sentence of the better answer that comes from it says "From your résumé". A number, date or name that its source does not hold is still a gap.
- Taken out before it is sent: email, phone, UK, US and Singapore addresses, web links, the name on the first line, and LinkedIn, GitHub and own-site names at the top or after a label.
- What can get through: your town, date of birth, nationality, a passport number, a rare name further down, and a page name or foreign address away from the top without a label. Fill in "Your name" as well, and cut the rest.
- Too long is more than 15,000 characters, about five pages. The page says so, sends nothing and cuts nothing.
- A résumé of full length sets aside about a quarter of a US cent more for each call that carries it, at most eight calls an interview.
- For your yes: the new sentences under "Calls", and whether the consent screen should name the résumé. I left that screen alone.
- Not tried live: no real model has seen a résumé, so how good the questions are is not known. Safari was not tried.

## Calls

1. **Should the consent screen name the résumé?** Not built. I recommend yes: a file's text is chosen, and neither typed nor pasted. The landing page and the README repeat these words and tests hold them, so all change together.
   - Old: "The text of what you say, and of what you type or paste other than your name and a link, a job post or notes included, goes to an AI model hosted by Hedra."
   - New: "The text of what you say, and of what you type, paste or choose from a file other than your name and a link, a job post, notes or your résumé included, goes to an AI model hosted by Hedra."
2. **New words on the set-up screen**, built and waiting for a yes:
   - "Your résumé" (label), "Choose a file" (button).
   - "Paste it, or choose a file. momus reads the file on this device and sends only the text in the box, without the names and contact details it finds. The questions and the better answers use it."
   - "Reading the file on this device."
   - "The text of the file is in the box. Read it, and cut what you do not want to send."
   - "That résumé is too long. It has 18,234 characters, and momus can use 15,000, about five pages. Cut what matters least for this job."
   - "momus is still reading your file." (if the form is sent too early)
   - The refusals: "momus can read a PDF, a Word file that ends in .docx, or a plain text file. Paste the text of this one instead."; "momus found no text in that file. It may be a scan or a picture. Paste the text instead."; "That file is larger than 10 MB. Paste the text of it instead."; "That PDF is locked with a password. Paste the text instead."; "momus could not read that PDF. Paste the text instead." and the same for "that Word file" and "that file".
3. **One old hint had become false**, so I changed it. Old: "What you did and how it ended. The questions come from the post alone. The notes are for the better answers." New: "What you did and how it ended. The notes are for the better answers, and the questions do not use them."
4. **New source labels**: "From your résumé" on the review, "(from your résumé)" in the saved summary.
5. **Left as they are, and now a little short**: "momus writes up to six questions from a job post." in set-up, and "what you said or noted" on the landing page and in the README. I recommend adding the résumé to them together with call 1.
6. **Files that are refused**: old Word (.doc), Pages, OpenDocument, rich text, and scans. Each would need a reader of its own, and a scan needs text recognition, which is a large download. I recommend leaving them: the text can be pasted.
7. **One new package**, `pdfjs-dist` 6.5.438 (Mozilla, Apache 2.0). The page loads it only when a PDF is chosen: 0.5 MB and a worker of 1.3 MB, before compression. Its optional native drawing package is switched off in `package.json`. Word files need no package.

## What carries it

| Call | Résumé |
|---|---|
| `hedra_questions` | Yes, a message of its own before the company and the post. Each question must still quote the post |
| `hedra_feedback` | Yes, a message of its own, the last |
| `hedra_judge`, `hedra_speech`, AssemblyAI, Firecrawl | No. A question may name work from the résumé, and that question is read aloud and judged as any other |

It is kept as `resume` on the session's row, redacted, and goes when that row is deleted.

## What is taken out, by kind

Measured on made-up lines with `redactResume`. "New" is what `redact` alone let through. `redact` itself is not changed, so posts, notes and answers are treated as before.

| Kind | Result |
|---|---|
| Email, phone, `linkedin.com/in/...`, `github.com/...`, links with `https://` | Taken, as before |
| Street addresses in the British, American and Singapore forms, NRIC number | Taken, as before |
| The name on the first line, in capitals or rare, and the same whole name further down | Taken, new |
| "LinkedIn: jane-example", "GitHub: @janeex", "Address: ..." with its label | Taken, new, anywhere |
| `janeexample.design`, `in/jane-example`, `@janeex`, "Hauptstrasse 12, 10115 Berlin" | Taken, new, in the head only (up to 8 lines, or to the first heading) |
| The same four, below the head and without a label | Gets through |
| A first line of one word, or with a job in it ("Kwabena Osei Data Engineer") | The name gets through unless "Your name" is filled in |
| A name that is on no list, further down ("Mentor: Ayodele Quist") | Gets through |
| Town, date of birth, nationality, marital status, "Passport No: ..." | Gets through |
| Employers, schools, job titles, dates and figures | Kept on purpose |

It can also take too much: a first line such as a firm of two words is read as a name, and "Java 17, Go" in the head is read as an address.

## The request, without a paid call

From the real functions of the backend, with a fake model and the made-up résumé of `tests/fixtures/resumes/resume.ts`. The start of the message that would be sent:

```
[name]
Senior Data Engineer
[contact] | [contact] | [contact]
GitHub: [contact] • Portfolio: [contact] • [contact]
[contact]

SUMMARY
Data engineer with nine years in food and freight. Moves slow loads to tools a team can run.

EXPERIENCE
Data Engineer, Fernhollow Dairy, March 2021 - Present
- Moved 14 nightly loads to Airflow and cut the run from 4 hours to 35 minutes.
- Reported to [name], Head of Data, and led four engineers on two sites.
```

What was held before the call, at the real price, in millionths of a US dollar:

| Résumé | `hedra_questions` | `hedra_feedback` |
|---|---|---|
| None | 1,113 | 1,200 |
| 996 characters | 1,307 | 1,356 |
| 15,000 characters | 3,428 | 3,476 |

A test also holds that a day's cap with room for the questions, but not with the résumé in them, refuses before any call.

## Checks

- `pnpm typecheck`, `pnpm lint`, `pnpm test`: exit 0 (5,101 tests). `pnpm format:check`: exit 1 for `package.json`, put right, then exit 0. The tests were not run again after that change of layout.
- `pnpm build`: exit 0. `pnpm codegen`: exit 0, nothing changed.
- A page with the real set-up screen and a stand-in for the backend, served with the security headers of `vercel.json`, in headless Chrome and Firefox: a PDF printed by Chrome and a `.docx` were read, an HTML file was refused, a résumé of 18,234 characters was not sent, and the page asked for nothing but its own files. No sideways scroll at 360 pixels.
- One fault found and mended on the way: browsers do not check a read-only box, so the form could go while a file was still being read.

New test files stand beside the new modules, because the repository asks for one for each. No end-to-end scenario was added.

## Not verified

- Any real model, and the development deployment. The live trial is left for the join.
- Safari: WebKit does not start on this computer, for want of a system library.
- PDFs from Word, Pages or LaTeX, and files saved by Word itself. The `.docx` came from a library.
- Columns in a PDF come in the order the file holds them. Text in the page header of a Word file is not read.

## For the join

- `convex/prepare.ts`: one argument, one line that redacts, the list of messages, one field kept, one length check. `convex/lib/hedraText.ts` is untouched.
- `src/screens/Setup.tsx`: one state, one line in the call, `<ResumeField>` after the notes, and the changed hint. No existing style sheet is changed. `ResumeField` uses the classes `setup-field` and `setup-hint`.
- `clean` moved from `convex/feedback.ts` to `convex/lib/redacted.ts` as `cleanToSend`.
- The backend has to be deployed before the page or with it: an older one refuses the new argument.
- `hackathon.md` has no entry for this yet.
