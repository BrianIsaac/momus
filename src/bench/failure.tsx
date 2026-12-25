import { type ReactElement, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WithErrorScreen } from '../errors/ErrorScreen';
import { startReporting } from '../errors/sentry';
import { Consent } from '../screens/Consent';
import '../styles.css';

/** Made up. None of it may be found in the report. */
const PRIVATE_WORDS = 'Bronagh Example said: I cut the bill by 40%. Write to bronagh@example.com.';

/**
 * A page for trying the error screen and its report in a real browser. It opens no microphone and no
 * camera. It asks for consent because no report leaves the page before that.
 */
export function FailureBench(): ReactElement {
  const [consent, setConsent] = useState<'asked' | 'given' | 'refused'>('asked');
  const [isBroken, setIsBroken] = useState(false);

  if (isBroken) {
    throw new TypeError(PRIVATE_WORDS);
  }
  if (consent === 'asked') {
    return (
      <Consent
        busy={false}
        onAgree={() => setConsent('given')}
        onRefuse={() => setConsent('refused')}
      />
    );
  }
  return (
    <main className="page">
      <h1>Failure bench</h1>
      <p className="lead">
        {consent === 'given'
          ? 'You agreed, so the failure is reported if this page was built with VITE_SENTRY_DSN.'
          : 'You did not agree, so nothing is reported.'}
      </p>
      <div className="actions">
        <button type="button" onClick={() => setIsBroken(true)}>
          Break this screen
        </button>
      </div>
    </main>
  );
}

const root = document.getElementById('root');
if (root) {
  startReporting({
    VITE_SENTRY_DSN: import.meta.env.VITE_SENTRY_DSN,
    VITE_VERCEL_GIT_COMMIT_SHA: import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA,
  });
  createRoot(root).render(
    <StrictMode>
      <WithErrorScreen>
        <FailureBench />
      </WithErrorScreen>
    </StrictMode>,
  );
}
