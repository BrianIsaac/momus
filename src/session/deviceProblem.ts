/** Why a browser did not open the microphone or the camera. */
export type DeviceProblem = 'refused' | 'missing' | 'busy' | 'failed';

/**
 * Tells why a browser did not open the microphone or the camera.
 *
 * @param error - What it threw.
 */
export function nameProblem(error: unknown): DeviceProblem {
  // What a browser throws here is a DOMException, which not every engine counts among its errors.
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'refused';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    default:
      return 'failed';
  }
}
