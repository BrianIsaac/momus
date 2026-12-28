import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import { CAMERA_REMINDERS } from '../../shared/nudge/prompt';
import { agreeTo, pictureNotice, withdrawConsent } from '../session/consent';
import './Consent.css';

/**
 * The consent screen. It says where the voice, the words and the picture go, and asks for the
 * microphone and the camera separately. Nothing is recorded or sent before it is agreed to.
 *
 * It calls no backend: what happens next is up to whoever shows it.
 *
 * @param props.busy - True while the session is being started.
 * @param props.onAgree - Called when the person agrees and has allowed the microphone. The consent
 *   record is written before.
 * @param props.onRefuse - Called when the person refuses. It works even while the backend does not
 *   reply.
 * @param props.connection - Says that there is no connection, while the session waits for one. Nothing
 *   else may be said here, because the words of this screen are approved one by one.
 */
export function Consent({
  busy,
  onAgree,
  onRefuse,
  connection,
}: {
  busy: boolean;
  onAgree: () => void;
  onRefuse: () => void;
  connection?: ReactNode;
}): ReactElement {
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(false);
  const [cameraReminders, setCameraReminders] = useState(false);
  const [wasStopped, setWasStopped] = useState(false);
  const microphoneBox = useRef<HTMLInputElement>(null);
  const needsMicrophone = wasStopped && !microphone;

  // Being asked again means that an earlier yes no longer holds.
  useEffect(withdrawConsent, []);

  const agree = (): void => {
    if (!microphone) {
      setWasStopped(true);
      microphoneBox.current?.focus();
      return;
    }
    agreeTo({ microphone, camera, cameraReminders });
    onAgree();
  };

  const refuse = (): void => {
    withdrawConsent();
    onRefuse();
  };

  return (
    <main className="page sides consent">
      <div className="wall">
        <h1>Before you start</h1>
        <p className="lead">You need to be 18 or over.</p>
        <p className="lead">Here is where your voice, your words and your picture go.</p>
      </div>

      <dl className="table consent-facts">
        <div>
          <dt>Your voice</dt>
          <dd>
            <p>Your voice goes to AssemblyAI to be turned into text, names included.</p>
            <p>
              momus uses AssemblyAI's free account. On it, AssemblyAI may keep the sound and the
              text, use them to improve its products and train its AI on them. We cannot switch this
              off.
            </p>
          </dd>
        </div>
        <div>
          <dt>Your words</dt>
          <dd>
            <p>
              The text of what you say, and of what you type, paste or choose from a file other than
              your name and a link, a job post, notes or your résumé included, goes to an AI model
              hosted by Hedra. If you stop early, this model can suggest a topic from your answer
              for a question about the result. Hedra may train on what it is sent.
            </p>
            <p>
              Before that, momus removes names and contact details where it can find them. It does
              not catch every name, phone number or address, so leave out any that you would not
              want to share.
            </p>
            <p>
              The name you give in set-up stays in this tab. If you give a link to a job post,
              Firecrawl reads the page for momus.
            </p>
            <p>
              Your words may be kept on momus's own server, which Convex runs, until they are
              deleted. The page is served by Vercel.
            </p>
          </dd>
        </div>
        <div>
          <dt>Your picture</dt>
          <dd>
            <p>{pictureNotice()}</p>
          </dd>
        </div>
        <div>
          <dt>Afterwards</dt>
          <dd>
            <p>
              Your words are deleted from momus's server no later than about two and a quarter hours
              after you start. momus cannot delete what AssemblyAI and Hedra have received.
            </p>
            <p>momus gives no score and does not judge how you feel.</p>
          </dd>
        </div>
      </dl>

      <div className="foot">
        <fieldset className="consent-choices" disabled={busy}>
          <legend>What may momus use?</legend>
          <label>
            <input
              ref={microphoneBox}
              type="checkbox"
              checked={microphone}
              onChange={(event) => setMicrophone(event.target.checked)}
              aria-labelledby="consent-microphone"
              aria-describedby="consent-microphone-hint consent-problem"
              aria-invalid={needsMicrophone}
            />
            <span>
              <span id="consent-microphone">Microphone</span>
              <span id="consent-microphone-hint" className="consent-hint">
                Needed for the interview, to hear your answers.
              </span>
            </span>
          </label>
          <p id="consent-problem" className="consent-problem" role="alert">
            {needsMicrophone && 'Tick the microphone to go on, or see the sample instead.'}
          </p>
          <label>
            <input
              type="checkbox"
              checked={camera}
              onChange={(event) => {
                setCamera(event.target.checked);
                setCameraReminders(false);
              }}
              aria-labelledby="consent-camera"
              aria-describedby="consent-camera-hint"
            />
            <span>
              <span id="consent-camera">Camera</span>
              <span id="consent-camera-hint" className="consent-hint">
                {CAMERA_REMINDERS
                  ? 'Up to you. You can use the camera for your review alone. The interview works without it.'
                  : 'Up to you. The interview works without it.'}
              </span>
            </span>
          </label>
          {CAMERA_REMINDERS && (
            <label>
              <input
                type="checkbox"
                disabled={!camera}
                checked={cameraReminders}
                onChange={(event) => setCameraReminders(event.target.checked)}
                aria-labelledby="consent-reminders"
                aria-describedby="consent-reminders-hint"
              />
              <span>
                <span id="consent-reminders">Remind me about the camera while I answer.</span>
                <span id="consent-reminders-hint" className="consent-hint">
                  This can take one of your two reminders, even if no camera tip appears.
                </span>
              </span>
            </label>
          )}
        </fieldset>

        <div className="actions">
          <button type="button" disabled={busy} onClick={agree}>
            Agree and continue
          </button>
          <button type="button" onClick={refuse}>
            See the sample instead
          </button>
        </div>
        {connection}
      </div>
    </main>
  );
}
