import { type ReactElement, useEffect, useRef, useState } from 'react';
import { SampleInterview } from './sample/SampleInterview';
import { Consent } from './screens/Consent';
import { Finished } from './screens/Finished';
import { Interview } from './screens/Interview';
import { Landing } from './screens/Landing';
import { Review } from './screens/Review';
import { Setup } from './screens/Setup';
import { ConnectionLine } from './session/ConnectionLine';
import { hasStoredSession, type SessionHandle, useSession } from './session/useSession';

/**
 * The page. It opens on the landing screen, or on the interview when this tab already has one.
 *
 * The landing screen and the sample are drawn without asking the backend for anything.
 *
 * @param props.problem - Why the backend cannot be used, or null when it can. When it is null there
 *   must be a Convex provider above.
 */
export function App({ problem }: { problem: string | null }): ReactElement {
  const [place, setPlace] = useState<'landing' | 'sample' | 'interview'>(() =>
    problem === null && hasStoredSession() ? 'interview' : 'landing',
  );
  useHeadingFocus(place);

  if (place === 'sample') {
    return <SampleInterview onLeave={() => setPlace('landing')} />;
  }
  if (place === 'interview') {
    return (
      <SessionScreens onSample={() => setPlace('sample')} onLeave={() => setPlace('landing')} />
    );
  }
  return (
    <Landing
      problem={problem}
      onSample={() => setPlace('sample')}
      onStart={() => setPlace('interview')}
    />
  );
}

/**
 * Everything from consent to the end of the interview: the screen for the state of the session, and
 * below it what went wrong with the last thing asked of the backend, or that there is no connection.
 *
 * @param props.onSample - Called when the person refuses consent.
 * @param props.onLeave - Called when the person goes back to the landing screen.
 */
function SessionScreens({
  onSample,
  onLeave,
}: {
  onSample: () => void;
  onLeave: () => void;
}): ReactElement {
  const session = useSession();
  const { status } = session;
  useHeadingFocus(status.name === 'open' ? describeStage(session) : status.name);

  return (
    <>
      {pickScreen(session, onSample, onLeave)}
      <div className="failure">
        <div role="alert">
          {session.failure !== null && <p className="notice">{session.failure}</p>}
        </div>
        {/* On the consent screen it stands among the words of that screen. */}
        {status.name !== 'none' && <ConnectionLine isWaiting={session.busy} />}
      </div>
    </>
  );
}

/**
 * Picks the screen for the state of the session.
 *
 * @param session - The session of this tab.
 * @param onSample - Called when the person refuses consent.
 * @param onLeave - Called when the person goes back to the landing screen.
 */
function pickScreen(
  session: SessionHandle,
  onSample: () => void,
  onLeave: () => void,
): ReactElement {
  const { status } = session;
  switch (status.name) {
    case 'none':
      return (
        <Consent
          busy={session.busy}
          onAgree={session.start}
          onRefuse={onSample}
          connection={<ConnectionLine isWaiting={session.busy} />}
        />
      );
    case 'connecting':
      return (
        <main className="page sides plain">
          <div className="wall">
            <h1>momus</h1>
            <p className="lead" role="status">
              Connecting to the backend.
            </p>
          </div>
          <div className="foot">
            <div className="actions">
              <button type="button" onClick={onLeave}>
                Back to the start
              </button>
            </div>
          </div>
        </main>
      );
    case 'gone':
      return (
        <main className="page sides plain">
          <div className="wall">
            <h1>momus</h1>
            <p className="lead">This interview has ended or its two hours are up.</p>
          </div>
          <div className="foot">
            <div className="actions">
              <button type="button" onClick={session.forget}>
                Start again
              </button>
            </div>
          </div>
        </main>
      );
    case 'finished':
      return (
        <Finished
          onLeave={() => {
            session.forget();
            onLeave();
          }}
        />
      );
    case 'open': {
      const { secret, view } = status;
      if (view.state.stage !== 'live') {
        return <Setup secret={secret} view={view} session={session} />;
      }
      const Screen =
        view.state.step === 'asking' || view.state.step === 'answering' ? Interview : Review;
      return <Screen state={view.state} questionCount={view.questionCount} session={session} />;
    }
  }
}

/**
 * Names the screen an open session is on, so that a change of screen can be told from a change
 * within one.
 *
 * @param session - The session of this tab.
 */
function describeStage({ status }: SessionHandle): string {
  if (status.name !== 'open' || status.view.state.stage !== 'live') {
    return 'setup';
  }
  const { question, step } = status.view.state;
  return `${step === 'asking' || step === 'answering' ? 'interview' : 'review'} ${question}`;
}

/**
 * Moves the focus to the heading when the screen changes, so that a keyboard or a screen reader
 * starts at the top of the new one. The first screen is left alone.
 *
 * @param screen - The name of the screen being shown.
 */
function useHeadingFocus(screen: string): void {
  const shown = useRef(screen);

  useEffect(() => {
    if (shown.current === screen) {
      return;
    }
    shown.current = screen;
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [screen]);
}
