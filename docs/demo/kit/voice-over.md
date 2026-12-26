# The voice-over, sentence by sentence

The 24 sentences that the presenter reads, from `docs/demo/script.md`. `record.md` says how to
record them. `uv run python -m film.slots` writes this page, so change the script and not this page.

- **Slot:** how long there is for the sentence. A take may be shorter. A longer one is refused.
- **Made voice:** how long the made voice of the mock cut takes, from its first sound to its last.
- **Pace asked:** the words a minute at which a person fills the slot. The script is counted at 140,
  and **more** marks a slot that asks for a faster reading than that.

| File | Starts | Slot | Made voice | Pace asked | Words |
|---|---|---|---|---|---|
| `01` | 0:00.0 | 2.6 s | 1.47 s | 138 | Watch what happens when I stop. |
| `02` | 0:15.4 | 6.0 s | 4.26 s | 140 | This is momus, a practice interview out loud, for a job post you choose. |
| `03` | 0:21.7 | 2.1 s | 1.48 s | 143, **more** | It asks, and you answer. |
| `04` | 0:24.1 | 7.8 s | 4.86 s | 138 | When you stall and something is missing, it can show a short line, while you are still answering. |
| `05` | 0:32.2 | 2.5 s | 1.67 s | 144, **more** | The review comes after the answer. |
| `06` | 0:35.3 | 3.4 s | 2.08 s | 141, **more** | I paste a job post, and some notes. |
| `07` | 0:39.0 | 3.0 s | 1.57 s | 140 | Both are made up for this video. |
| `08` | 0:42.3 | 6.0 s | 3.75 s | 140 | momus writes its questions from the post, and shows the line behind each one. |
| `09` | 0:48.6 | 2.6 s | 1.44 s | 138 | Then a voice reads the first. |
| `10` | 1:50.6 | 1.7 s | 0.85 s | 141, **more** | This is the review. |
| `11` | 1:52.5 | 2.6 s | 1.99 s | 138 | Each comment quotes my own words. |
| `12` | 1:55.3 | 5.1 s | 2.62 s | 141, **more** | The better answer is made to use what I said and noted. |
| `13` | 2:00.6 | 5.1 s | 2.70 s | 141, **more** | Under each sentence stands the source it is meant to come from. |
| `14` | 2:05.9 | 5.1 s | 2.81 s | 141, **more** | Where a fact is missing, it can leave a gap for me. |
| `15` | 2:11.2 | 6.9 s | 5.06 s | 139 | Then come counts: pace, pauses, words such as maybe, and how much I faced the camera. |
| `16` | 2:20.8 | 5.1 s | 2.77 s | 141, **more** | Ten written answers test when to speak and when to stay silent. |
| `17` | 2:26.2 | 3.9 s | 1.63 s | 138 | Half of them should get no nudge at all. |
| `18` | 2:30.4 | 8.6 s | 6.29 s | 140 | This run asks the live model, and counts the false nudges, the missed ones, and how slow the slowest was. |
| `19` | 2:40.2 | 3.0 s | 1.91 s | 140 | My camera picture stays on my device. |
| `20` | 2:43.3 | 2.1 s | 2.14 s, longer than the slot | 143, **more** | My voice goes to AssemblyAI. |
| `21` | 2:45.5 | 3.0 s | 2.07 s | 140 | My words go to Convex and Hedra. |
| `22` | 2:48.6 | 2.6 s | 1.96 s | 138 | Firecrawl reads a job post's link. |
| `23` | 2:51.3 | 1.3 s | 1.26 s | 138 | Sentry logs faults. |
| `24` | 2:52.7 | 3.4 s | 2.19 s | 141, **more** | The sample needs no sign-up and no microphone. |

Together: 223 words in 95.5 s of slots, 140 words a minute.

Slots that ask for more than 140: 03, 05, 06, 10, 12, 13, 14, 16, 20, 24.
