import { type ReactElement, type RefObject, useEffect, useRef, useState } from 'react';
import { CAMERA_REMINDERS } from '../../shared/nudge/prompt';
import { SAMPLE_ANSWER } from '../../shared/sample/answer';
import { SampleReplay } from '../sample/SampleInterview';
import { findNudgeStart } from '../sample/playWords';
import { pictureNotice } from '../session/consent';
import './Landing.css';

/** Where the small replay begins, in milliseconds: shortly before the nudge. */
const START = findNudgeStart(SAMPLE_ANSWER);
/** How long after its end the replay shows a word, as in `playWords.ts`. */
const WORD_DELAY_MS = 300;
/** The words that the replay begins with. */
const FIRST_WORDS = SAMPLE_ANSWER.words
  .filter(({ end }) => end + WORD_DELAY_MS <= START)
  .map(({ text }) => text)
  .join(' ');
/** How long the replay is shown: to the end of the answer, and a moment to read that it is over. */
const SHOWN_MS = SAMPLE_ANSWER.answerEndsAt - START + 3_000;
/** How often the page looks whether that time is up. */
const STEP_MS = 1_000;
/** How long the lines of the answer take to move up when a new one begins below them. */
const LINE_MS = 700;

/**
 * The first screen. It says what momus does, shows it on a made-up answer, and leads to the sample
 * and to an interview. It needs no backend and asks for nothing.
 *
 * What it says leaves the device, and what does not, are sentences of the consent screen, word for word.
 * A test holds them together, and another holds what it says of the camera to what a review shows.
 *
 * @param props.problem - Why the backend cannot be used, or null when it can. It is shown in place
 *   of the consent screen.
 * @param props.onSample - Called when the person asks for the sample.
 * @param props.onStart - Called when the person wants an interview and the backend can be used.
 */
export function Landing({
  problem,
  onSample,
  onStart,
}: {
  problem: string | null;
  onSample: () => void;
  onStart: () => void;
}): ReactElement {
  const [showsProblem, setShowsProblem] = useState(false);

  return (
    <main className="page landing">
      <h1>
        Practise the interview out loud. momus tells you what is missing as you talk, and can tell
        you about your body language.
      </h1>
      <Example />
      <div className="actions">
        <button type="button" onClick={onSample}>
          Watch the sample
        </button>
        <button type="button" onClick={problem === null ? onStart : () => setShowsProblem(true)}>
          Start with my job post
        </button>
      </div>
      <div role="alert">{showsProblem && <p className="notice">{problem}</p>}</div>

      <section>
        <h2>What happens</h2>
        <ol>
          <li>
            <h3>Give momus a job post</h3>
            <p>Paste it or give a link. momus writes up to six questions from it.</p>
          </li>
          <li>
            <h3>Answer out loud</h3>
            <p>
              When you stall and something is missing, a short line on the screen can tell you what.
              If you stop early, momus may use your own words to ask how it turned out.{' '}
              {CAMERA_REMINDERS
                ? 'If you turn your camera on and first look into it for three seconds, momus counts how much you face it. You can also choose a reminder while you answer.'
                : 'If you turn your camera on and first look into it for three seconds, momus also counts how much you face it.'}
            </p>
          </li>
          <li>
            <h3>Read what to change</h3>
            <p>
              After each answer you see what worked, what was missing, and a better answer made from
              what you said and noted. If you looked into the camera for three seconds first, and it
              saw enough of your answer, you can also read about your body language: how much you
              faced the camera, how often you looked away for more than three seconds, and how long
              you were out of the picture.
            </p>
          </li>
        </ol>
        <p>There is no sign-up.</p>
      </section>

      <section className="landing-data">
        <h2>What leaves your device, and what does not</h2>
        <h3>Leaves your device</h3>
        <p>Your voice goes to AssemblyAI to be turned into text, names included.</p>
        <p>
          momus uses AssemblyAI's free account. On it, AssemblyAI may keep the sound and the text,
          use them to improve its products and train its AI on them. We cannot switch this off.
        </p>
        <p>
          The text of what you say, and of what you type, paste or choose from a file other than
          your name and a link, a job post, notes or your résumé included, goes to an AI model
          hosted by Hedra. If you stop early, this model can suggest a topic from your answer for a
          question about the result. Hedra may train on what it is sent.
        </p>
        <p>
          Before that, momus removes names and contact details where it can find them. It does not
          catch every name, phone number or address, so leave out any that you would not want to
          share.
        </p>
        <p>If you give a link to a job post, Firecrawl reads the page for momus.</p>
        <p>
          Your words may be kept on momus's own server, which Convex runs, until they are deleted.
        </p>
        <h3>Stays on your device</h3>
        <p>{pictureNotice()}</p>
        <p>The name you give in set-up stays in this tab.</p>
      </section>

      <section>
        <h2>What momus will not do</h2>
        <ul>
          <li>
            <h3>Score you</h3>
            <p>It says what worked and what was missing, and gives no mark.</p>
          </li>
          <li>
            <h3>Guess your feelings</h3>
            <p>It reports what can be seen or counted, such as the length of a pause.</p>
          </li>
          <li>
            <h3>Promise that every fact is yours</h3>
            <p>
              It leaves a gap in your better answer for a number, a date or a capitalised name that
              it does not find in what you said or noted, or in your résumé. It can miss some, and
              it can get other things wrong, so read the answer before you use it.
            </p>
          </li>
        </ul>
      </section>
    </main>
  );
}

/**
 * The small replay: the last part of the sample's answer, with the nudge that the engine gives for it.
 *
 * It plays by itself once, and not at all for a person who asked their device for less motion. When it
 * does not play, the words from before the pause stand still in its place, at the same size, and the
 * button starts it.
 */
function Example(): ReactElement {
  const [isPlaying, setIsPlaying] = useState(() => !findMotionSetting()?.matches);
  const replay = useRef<HTMLDivElement>(null);
  useSlowLines(replay, isPlaying);

  useEffect(() => {
    const setting = findMotionSetting();
    const stop = (): void => {
      if (setting?.matches) {
        setIsPlaying(false);
      }
    };
    setting?.addEventListener('change', stop);
    return () => setting?.removeEventListener('change', stop);
  }, []);

  // The replay stands still while the page is hidden, and so does this count.
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    let left = SHOWN_MS;
    const timer = setInterval(() => {
      left -= document.hidden ? 0 : STEP_MS;
      if (left <= 0) {
        setIsPlaying(false);
      }
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [isPlaying]);

  return (
    <div className="landing-example">
      <p className="landing-question">A made-up answer to “{SAMPLE_ANSWER.question}”</p>
      <div className="landing-replay" ref={replay}>
        {isPlaying ? <SampleReplay from={START} /> : <Still />}
        <button type="button" onClick={() => setIsPlaying(!isPlaying)}>
          {isPlaying ? 'Stop the example' : 'Play the example'}
        </button>
      </div>
    </div>
  );
}

/**
 * Lets the lines of the answer glide up when a new one begins below them. The box of the words is
 * filled from its foot, so without this every line in it would jump.
 *
 * A change of the width is no new line, and a person who asked for less motion sees no glide.
 *
 * @param replay - The box around the replay.
 * @param isPlaying - Whether the replay is in it.
 */
function useSlowLines(replay: RefObject<HTMLElement | null>, isPlaying: boolean): void {
  useEffect(() => {
    const words = replay.current?.querySelector<HTMLElement>('.sample-words p');
    if (!isPlaying || !words || typeof ResizeObserver === 'undefined') {
      return;
    }
    let before: { width: number; height: number } | null = null;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) {
        return;
      }
      const { width, height } = entry.contentRect;
      const grown = before?.width === width ? height - before.height : 0;
      before = { width, height };
      if (grown > 0 && !findMotionSetting()?.matches) {
        words.animate([{ transform: `translateY(${grown}px)` }, { transform: 'none' }], {
          duration: LINE_MS,
          easing: 'ease-in-out',
        });
      }
    });
    observer.observe(words);
    return () => observer.disconnect();
  }, [replay, isPlaying]);
}

/** What stands in the place of the replay while it does not play. Nothing in it moves. */
function Still(): ReactElement {
  return (
    <div className="sample-replay">
      <div className="prepared">
        <p className="prepared-label">prepared example</p>
        <h2>The answer</h2>
        <div className="sample-words">
          <p>{FIRST_WORDS}</p>
        </div>
        <p className="sample-aside">The person is about to stall.</p>
      </div>
      <p className="landing-still">When they do, momus shows a nudge here.</p>
    </div>
  );
}

/**
 * Finds the setting with which a person asks their device for less motion.
 *
 * @returns The setting, or undefined where there is none to ask.
 */
function findMotionSetting(): MediaQueryList | undefined {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)');
}
