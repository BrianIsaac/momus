# The trial: the parts that need no key and no live address

Tried on 26 December 2026, on one laptop running Linux. This is unit 16 of
`docs/plans/build-2026-12-24.md`. What it leaves out stands at the end, and none of it is claimed.

## How it was tried

- **The page** is the one `pnpm build` makes, served on this machine, with its content security policy.
- **The backend** is the real code of `convex/`, run in memory by `convex-test`, and reached by the page
  through its real Convex client over a real socket.
- **The outside services are made up.** The text model, the token of the transcriber and the reader of
  links are answered inside the same process, and the page's socket to the transcriber is answered by
  the test. No key was used and no request left the machine for any of them.
- **Dropping the network** means that the browser is told it is offline, every socket is closed and no
  new one is taken, until the network is "back". "Next question" was also pressed with no socket closed, as when a laptop
  leaves its wifi.
- **The engines** are Chromium 156, Firefox 157 and WebKit 27.2 as Playwright builds them. The last is
  WebKit's engine on Linux. **It is not Safari**, and it has no made-up microphone or camera of its own,
  so the page was given a tone and a drawn picture in their place.

- **A second pass, on the same day,** mended what a reading of the first one found. The rows that say
  "Chromium, second pass" were run then, on the mended page and in that engine alone. Four older rows were
  run again there too, with the result that they had: "Microphone refused", "Camera refused", "Dropped while
  the questions are written" and "Dropped while a link is read".

"All three" below means those three engines. A sentence in quotation marks is what stood on the page.

## The microphone and the camera

| Line | What was done | What was shown | Held by | Result |
|---|---|---|---|---|
| Microphone refused | The browser refuses it. "Start my answer", "Answer again", then a typed answer, the review, question 2 and the end | "Your browser did not allow the microphone. To answer out loud, allow it for this page and answer again. You can type your answer." The typed answer gets its review. After "Stop the interview" the backend held no session, question or answer | `useTranscript.test.ts`, "is told of by what the browser says"; `Interview.test.tsx`, "the person can type when the microphone is refused" | Passes in all three. Before the mend it said "start again", which is the name of another button, and told a person without a microphone to allow it |
| A file of the page does not load | The browser gives the microphone, and the file that reads its sound answers 404. "Start my answer", then a typed answer | "momus could not open the microphone. You can type your answer." The typed answer gets its review | `useTranscript.test.ts`, "is blamed on nobody when it was given and a file of the page does not load" | Passes in Chromium, second pass. Before the mend it said that another program may be using the microphone |
| No microphone, or one in use | The browser's own errors for these, in a test alone | "No microphone was found." or "The microphone did not start. Another program may be using it.", each followed by "You can type your answer." | `useTranscript.test.ts`, "is told of by what the browser says" | Passes in the test. Not tried in a browser |
| Camera refused | Camera ticked on the consent screen, refused by the browser. On to the question, an answer out loud, the review | "Your browser did not allow the camera. To use it, allow the camera for this page in your browser. The interview works without it." The answer was heard. The browser was asked for the camera once | `useCamera.test.tsx`, "is not asked for again after a refusal, by an answer or by the next question" | Passes in all three. Before the mend the browser was asked again as the answer began, so its question could cover the page while the person spoke |
| A whole interview with the camera refused, and one with no camera | Camera ticked on the consent screen. Two questions, each answered out loud and reviewed, "Finish", "Save the summary" | "Your browser did not allow the camera. To use it, allow the camera for this page in your browser. The interview works without it.", or "No camera was found. The interview works without one." Both answers are heard and reviewed. No review has "Body language", and the summary does not speak of the camera. A refused camera was asked for once, and one that is not there at the check, at question 2 and at each answer | `Interview.test.tsx`, "leaves the whole interview to the voice when it is refused" and "when it is not there" | Passes in Chromium, second pass |

## The network

| Line | What was done | What was shown | Held by | Result |
|---|---|---|---|---|
| Dropped in the middle of an answer | Seven words heard, then no network for 20 seconds, the rest typed, "Go on to the review" pressed, and the network back | "The connection dropped. Connecting again, and you can go on speaking.", then "momus could not connect to the transcriber. Your words so far are kept, and you can type the rest." After the press: "momus has no connection at the moment. It keeps trying, so leave this tab open." With the network back, the review came without another press | `ConnectionLine.test.tsx`, "says why a press does nothing" | Passes in all three. Before the mend both buttons went grey after the press and nothing said why |
| Dropped for two seconds in an answer | The same, with the network back after two seconds | "Listening." again on a second connection, and "Done" led to the review | `useTranscript.test.ts` and `assemblyai.test.ts` | Passes in all three |
| Dropped just after "Done" | No network for 12 seconds | "Saving your answer." and the sentence about the connection. The review came by itself afterwards | as above | Passes in all three |
| Dropped while the review is written | No network for 26 seconds, while the backend went on writing | "momus is writing the review. It can take 20 seconds." with the sentence about the connection under it. The review stood there within seven seconds of the network's return | `Review.test.tsx`, "is said to wait for the connection when that has gone, once, and no more when it is there" | Passes in all three |
| The request for a review is lost on the way | The request never reaches the backend | The review came after the network did | `Review.test.tsx`, "is asked for once more when the connection went while it was written" | Passes in all three. Before the mend that answer had no review for good |
| Dropped at "Next question" and at "Finish" | Each pressed with no network | The sentence about the connection. Afterwards question 2, and for "Finish" the last screen, with no session, question or answer left in the backend | `ConnectionLine.test.tsx`, "says why a press does nothing" | Passes in all three. "Next question" was tried with no socket closed as well |
| Dropped while the questions are written | No network for 8 seconds, while the backend went on writing | "Writing the questions." with the sentence about the connection, then the questions and nothing else | `useSession.test.ts`, "says nothing of a failure once the interview is past the stage it was in" | Passes in all three. Before the mend "Your questions are ready." stood above "Something went wrong. Try again." |
| Dropped while the questions are written, and back before they are done | No network for 4.5 seconds, while the backend took 20 to write | "Writing the questions." all the time, with the sentence about the connection while there was none. "Start again" was not offered. The questions came by themselves, and the backend was asked once | `Setup.test.tsx`, "are waited for, as long as the backend can take, with nothing said to have failed" | Passes in Chromium, second pass. Before the mend the page said "Something went wrong. Try again." and offered "Start again", which ends the interview that the questions were being written for |
| The request for the questions is lost on the way | The request never reaches the backend, and the network is back after two seconds | "Writing the questions." for 75 seconds after that, then "Something went wrong. Try again." Pressed again, the questions came | `Setup.test.tsx`, "are said to have failed once the backend can no longer be writing them" | Passes in Chromium, second pass |
| Dropped while a link is read | The same with a link | "momus could not read that page. Paste the text instead.", with the box for it open | `Setup.test.tsx`, "says to paste the text when the connection drops while a link is read" | Passes in all three. Before the mend it said "Try again", though an interview has one try at a link and the box for it was gone |
| No network at "Agree and continue" | Pressed on the consent screen, with no network for 8 seconds | The button is grey, and after three seconds the screen says once, below its buttons: "momus has no connection at the moment. It keeps trying, so leave this tab open." Nothing else on it changes. "See the sample instead" can be pressed. With the network back, the set-up opened by itself | `Consent.test.tsx`, "is one sentence more at its end, while "Agree and continue" can do nothing" and "is nothing more while there is one"; `ConnectionLine.test.tsx`, "says it once on the consent screen, and adds nothing else to its words" | Passes in Chromium, second pass. On the first pass it failed in all three, because nothing said why the button was grey |

## The tab, long texts and the address

| Line | What was done | What was shown | Held by | Result |
|---|---|---|---|---|
| Tab closed in the middle of an answer | A new tab was opened, and then one with the storage of the closed tab, which is what "reopen closed tab" gives | The new tab: the first page. The other: "This page was loaded again, so momus asks you again before it opens the microphone or the camera. The interview is still here. What you had said to this question is lost." It went on from there to a review and the end | `Interview.test.tsx`, "says that words are lost that"; `useSession.test.ts`, "opens the session again after a reload" | Passes in all three. The storage was put back by the test: no browser's own "reopen" was pressed |
| Page left in the middle of an answer | Another address, then back | The socket to the transcriber was open before and closed after. Back on the page, the same sentences as above | `useTranscript.test.ts`, "ends the socket and lets the microphone go when the tab is closed" | Passes in all three |
| A long job post | 14,900, 15,100 and 100,000 characters pasted, and a page of 36,800 behind a link | The first gives questions. The next two give "That job post is too long. Paste only the part about the job.", in under half a second, and the text stays in the box. The page behind the link is cut, and gives questions | `prepare.test.ts`, "a post that is too long"; `firecrawl.test.ts`, "cuts a long page at the end of a line, after the names are gone" | Passes in all three |
| A build with a `#` in the backend address | `https://example.convex.cloud/#` and `https://example.convex.cloud#prod`, then "Start with my job post" | "momus cannot hold an interview at the moment, but the sample works. VITE_CONVEX_URL holds more than the address of a deployment. It should look like https://example.convex.cloud, with nothing after it. Correct it where the page is built, and build the page again." The consent screen is not reached | `config.test.ts`, "holds more than an address"; `renderApp.address.test.tsx` | Passes in all three. Before the mend the address was taken, and "Agree and continue" went grey for good |
| A build with an address where nothing answers | "Start with my job post", then "Agree and continue" | The first page says nothing of it. The consent screen says "momus has no connection at the moment. It keeps trying, so leave this tab open." for as long as the person waits. "See the sample instead" can be pressed | `Consent.test.tsx`, as for "Agree and continue" | Seen in Chromium, second pass. The page cannot tell a wrong address from a lost connection |
| A build with no backend address | The same | "momus cannot hold an interview at the moment, but the sample works. VITE_CONVEX_URL is not set. It is read when the page is built, so set it where that is done and build the page again." | the same two files | Passes in all three. Before the mend it told a visitor to copy a file |

## The sentences

Every sentence of the first page, the consent screen, the set-up, the interview, the camera, the review,
the last screen, the sample and the error screen was read in the code beside what the page does when it
shows it. Those that were not true at that moment, or that spoke to somebody else, are mended:

| Screen | Case | What was wrong | Held by |
|---|---|---|---|
| Set-up | A key is missing on the backend | "HEDRA_API_KEY is not set, so momus cannot ask the text model." The name of a setting means nothing to a visitor. The same for the key that links are read with | `useSession.test.ts`, "keeps the name of a setting from the person"; `Setup.test.tsx`, "no key for reading links is set" |
| Interview | The camera's three-second look, still to be taken at question 2, tried in WebKit | "before the first question" | `CameraPreview.test.tsx`, "asks for the three-second look, and offers it again" |
| Review | The last question has no review, tried in all three | "You can go on with the interview.", with no question left | `Review.test.tsx`, "does not speak of going on" |

The rest of the mended sentences are in the tables above. The first page and `README.md` are being
changed on a branch of their own, so nothing was changed in them here.

## The whole way

| Line | What was done | What was shown | Result |
|---|---|---|---|
| An interview in each engine | Consent with microphone and camera, the set-up, the camera check, one answer out loud, its review | Every screen in its turn. The console held no error of momus's own. It held the face engine's attempt to report on itself, which the content security policy refuses, as it is meant to; that engine's own notes; and in WebKit one refused style, which WebKit reports for any `<select>` under such a policy, also on a page with nothing else on it | Passes in all three |
| The sample without a network | The network cut once the page is there | "You have not said the result yet." and the review. Nothing was asked of the backend, the microphone or the camera | Passes in all three |

## Not run here, needs the live address

| Line | Why |
|---|---|
| The spending cap set to one cent | It has to refuse a call on a real deployment |
| Two sessions at once | It is the real backend that has to keep them apart under load |
| Nothing left in Convex after "Finish" | Seen only in the backend in memory, above. The deployment's own tables have to be looked at |
| The sentences of the hosted page | There is no hosted page. The builds above stand in for one |
| A real phone, and real Safari | WebKit on Linux is not Safari. Only the width of a phone was looked at |
| A real microphone and a real camera | All sound and pictures were made up |
| Live answers of the text model, the voice and the transcriber | They need keys. The model's replies here were written by hand |
