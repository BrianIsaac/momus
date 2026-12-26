import { useConvexConnectionState } from 'convex/react';
import { type ReactElement, useEffect, useState, useSyncExternalStore } from 'react';

/** How long something is waited for before the connection is looked at. A short drop goes unsaid. */
export const PATIENCE_MS = 3_000;
export const NO_CONNECTION =
  'momus has no connection at the moment. It keeps trying, so leave this tab open.';

/**
 * Says that there is no connection, once the person has waited a while for the backend. Without it a
 * press that has to wait for the network looks like one that does nothing.
 *
 * @param props.isWaiting - Whether something asked of the backend is still open.
 */
export function ConnectionLine({ isWaiting }: { isWaiting: boolean }): ReactElement | null {
  const [isLong, setIsLong] = useState(false);

  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timer = setTimeout(() => setIsLong(true), PATIENCE_MS);
    return () => {
      clearTimeout(timer);
      setIsLong(false);
    };
  }, [isWaiting]);

  return isWaiting && isLong ? <NoConnection /> : null;
}

/** The sentence, for as long as the socket to the backend is down or the device is offline. */
function NoConnection(): ReactElement | null {
  const { isWebSocketConnected } = useConvexConnectionState();
  // A browser can keep a socket for a minute after the network has gone.
  const isOnline = useSyncExternalStore(followNetwork, () => navigator.onLine);

  return isWebSocketConnected && isOnline ? null : (
    <p className="notice" role="status">
      {NO_CONNECTION}
    </p>
  );
}

/**
 * Tells a component when the device goes offline or comes back.
 *
 * @param onChange - Whom to tell.
 * @returns A function that stops it.
 */
function followNetwork(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}
