/** What the person has agreed to. Each is asked for on its own. */
export interface ConsentRecord {
  readonly microphone: boolean;
  readonly camera: boolean;
}

const NOTHING: ConsentRecord = Object.freeze({ microphone: false, camera: false });

/**
 * The record of this page. It is kept in memory alone, so a reload forgets it, and nothing may be
 * recorded until the person has been asked again. Forgetting a yes does no harm; remembering one too
 * long would.
 */
let record = NOTHING;

/**
 * Tells what the person has agreed to. Read it each time, right before the microphone or the camera
 * is opened or anything is sent to an outside service.
 *
 * @returns The record, which says no to both until the consent screen has been agreed to.
 */
export function readConsent(): ConsentRecord {
  return record;
}

/**
 * Keeps what the person has agreed to. Only the consent screen calls it.
 *
 * @param agreed - A yes or no to each.
 */
export function agreeTo({ microphone, camera }: ConsentRecord): void {
  record = Object.freeze({ microphone, camera });
}

/** Takes back every yes. */
export function withdrawConsent(): void {
  record = NOTHING;
}
