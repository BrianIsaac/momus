# Handover: momus-questions-400, 27 December 2026

The development deployment holds the backend of commit `628f68a`, pushed at 12:34 Singapore time. Commits after it change only this file.

## For his card

- **Cause:** momus told Hedra to turn the model's reasoning off, and `glm-5.3-flash` does not allow that, so Hedra refused every request. His job post was fine.
- **Mended:** momus now asks for the least reasoning instead. The same setting would have stopped every nudge and every review too.
- **Second fault mended:** nudges could fail to start, because the preparation took longer than the one second Convex allows. It now takes about a quarter of a second.
- **Does an interview run?** Yes, for one question: questions written in about 3 seconds, the question read aloud, a spoken answer heard, a nudge shown, a review written, then on to question 2 and a clean stop. Questions 2 to 6 were not answered.
- **Today's money is nearly gone.** The app's record stands at 88.9 of 100 cents, nearly all of it from my trials. He cannot finish an interview until 08:00 on 28 December, Singapore time, unless the cap is raised.
- **One interview a day:** by the app's own prices a full interview of six questions counts as about 80 cents.
- **Also seen:** a nudge can come too late to be shown.
- **Calls made:** 12 to the text model (2 refused), 12 for the voice, 3 to AssemblyAI, none to Firecrawl.
- **The development deployment** holds both mends.

## What Hedra answered

Reproduced before any edit: the page served from `main`, headless Chromium, a made-up bank post of 642 words, a company, "Hiring manager", a name, no notes. The page said "momus could not write the questions. Try again." 1.8 seconds after the press, and the log said `Hedra refused the request (400).`

The app leaves Hedra's reason out of its log on purpose. A temporary line, never committed, logged it for one more press with the same made-up post:

> reasoning_effort must be one of minimal, low, medium, high, xhigh, max for glm-5.3-flash.

Only the message of the body was read, not the whole body. Hedra's [guide](https://www.hedra.com/docs/pages/developer/v3/chat-completions.md) says the same: `none` works "on every model except `glm-5.3` and `glm-5.3-flash`". The handover `prices-2026-12-25.md` had listed this as not proven.

## What changed

| Commit | Change |
|---|---|
| `cf5ccd9` | `shared/hedra/chat.ts` sends `reasoning_effort: "minimal"`, which every model takes. Reasoning counts towards `max_tokens`, so the limits went up: questions and review from 1,500 to 4,000, nudges from 200 to 600, the harness with them |
| `628f68a` | `nudges:open` no longer redacts a made-up answer of 6,000 characters to work out the most a call can cost. It adds the length. The amount held is the same: 19,520 tokens before and after for one question |

`nudges:open` on the deployment: 840 ms in the first walk, over one second and stopped in the second, 226 ms after the mend.

What the model used, from a temporary log line:

| Job | Time at Hedra | Tokens out | Of them reasoning |
|---|---|---|---|
| Questions, 4 times | 1.6 to 2.7 s | 375 to 485 | 0 |
| Nudge, 3 times | 0.75 to 1.1 s | 30 to 102 | 13 to 67 |
| Review, 3 times | 2.1 to 4.7 s | 464 to 550 | 0 to 21 |

## Tests

No test was added. Three existing assertions had the refused value written down as right, and now hold the new one; `tests/shared/hedra/chat.test.ts` was seen to fail before the change. The one-second limit exists only on a real deployment, and a test that measures time would be unreliable, so that mend was checked there. The amount held is covered by "holds at least what the longest answer can cost, in any script".

| Command | Exit code |
|---|---|
| `pnpm typecheck` | 0 |
| `pnpm lint` | 0 |
| `pnpm format:check` | 0 |
| `pnpm test` | 0 (5,040 tests passed) |

## Calls

1. **Today's cap.** `DAILY_SPEND_CAP_CENTS` is 100 and 11.1 are left. If he presses "Write my questions" today, the voice takes most of that and the answer then has no transcriber. Recommendation: raise the cap for today, or wait for 08:00 on 28 December. I changed no setting.
2. **What an interview counts as.** By the app's record, one voice for six questions was 32.8 cents, and each answer counts as 7.6 cents of transcription however short it is. Six answers make about 80 cents. Both prices are the dearest the provider lists: Hedra's list gives 10 cents for 1,000 characters where momus counts 35. The real bills were not seen. Recommendation: check them, then set a price that fits the chosen voice.
3. **Nudges that come too late.** A nudge must show within 2 seconds of the last word, and momus asks only after 0.6. In the last walk the model was asked twice and one nudge was shown. The first reply took 1.5 seconds and found nothing said, so a nudge was probably due and late; that was not checked. A model that can turn reasoning off may be faster, for example `nemotron-3.5-super-vl-120b-a12b` at $0.20 and $0.50 a million tokens. Recommendation: measure it with the harness before changing the model.
4. **The sentence he saw.** Trying again cannot help when Hedra refuses the request itself. Nothing was built.
   - Old: "momus could not write the questions. Try again."
   - New, for a refusal only: "momus could not write the questions, because the service that writes them refused the request. Trying again is unlikely to help. What you filled in stays in this tab."
5. **The log hides the reason.** It said only "(400)". Recommendation: also log the name of the field Hedra blames, which holds none of the person's words.
6. **Smaller things seen, not changed.** One better answer held the gap "[what is missing here?]", which does not say what to add. One question quoted a line that did not prompt it ("you will be in our city office for the other three."). `hackathon.md` still says that transcription has been tested only against a fake and that nothing has been run against Hedra itself.

## Not checked

- An answer to questions 2 to 6, the save of the summary, and a link to a job post.
- Body language: the made-up camera shows no face, so only "No face is found" was seen.
- "Write my questions" on the final push. The trials ran the same code with a log line added and, in the last two, the voice turned off to save money. After the final push only the refusal of a short post was tried, and it worked.
- His own job post, which I did not have.
