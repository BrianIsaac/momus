import { afterEach, describe, expect, it } from 'vitest';
import { agreeTo, readConsent, withdrawConsent } from '../../../src/session/consent';

afterEach(withdrawConsent);

describe('the consent record', () => {
  it('says no to microphone and camera until each is agreed to', () => {
    expect(readConsent()).toEqual({ microphone: false, camera: false });

    agreeTo({ microphone: true, camera: false });
    expect(readConsent()).toEqual({ microphone: true, camera: false });

    agreeTo({ microphone: true, camera: true });
    expect(readConsent()).toEqual({ microphone: true, camera: true });
  });

  it('says no again once consent is withdrawn', () => {
    agreeTo({ microphone: true, camera: true });
    withdrawConsent();

    expect(readConsent()).toEqual({ microphone: false, camera: false });
  });

  it('cannot be changed from outside, by what was given or by what was read', () => {
    const given = { microphone: true, camera: false };
    agreeTo(given);
    given.camera = true;

    expect(readConsent().camera).toBe(false);
    expect(Object.isFrozen(readConsent())).toBe(true);
  });

  it('leaves nothing in the storage of the browser', () => {
    agreeTo({ microphone: true, camera: true });

    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
  });
});
