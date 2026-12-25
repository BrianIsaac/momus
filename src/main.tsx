import { startReporting } from './errors/sentry';
import { renderApp } from './renderApp';
import './styles.css';

// Each setting is named in full. The build would write all of `import.meta.env` into a public file,
// and a host can add settings of its own, such as the name of whoever made the last commit.
startReporting({
  VITE_SENTRY_DSN: import.meta.env.VITE_SENTRY_DSN,
  VITE_VERCEL_GIT_COMMIT_SHA: import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA,
});
renderApp(document.getElementById('root'), {
  VITE_CONVEX_URL: import.meta.env.VITE_CONVEX_URL,
});
