import { describe, expect, it } from 'vitest';
import { cameraDisplayName, cameraIndexOf, facingOf, pickInitialCamera, rankCameras } from './cameras.js';

const cam = (deviceId, label) => ({ deviceId, label, kind: 'videoinput' });

// Chrome on a Galaxy S25+ — enumeration order is not preference order.
const galaxy = [
  cam('a', 'camera2 1, facing front'),
  cam('b', 'camera2 2, facing back'),
  cam('c', 'camera2 0, facing back'),
  cam('d', 'camera2 3, facing back'),
];

describe('facingOf / cameraIndexOf', () => {
  it('reads Android labels', () => {
    expect(facingOf('camera2 0, facing back')).toBe('back');
    expect(facingOf('camera 1, facing front')).toBe('front');
    expect(cameraIndexOf('camera2 3, facing back')).toBe(3);
  });

  it('reads iOS labels', () => {
    expect(facingOf('Back Ultra Wide Camera')).toBe('back');
    expect(facingOf('Front Camera')).toBe('front');
    expect(cameraIndexOf('Back Camera')).toBeNull();
  });

  it('falls back to unknown for hardware names', () => {
    expect(facingOf('HD Pro Webcam C920')).toBe('unknown');
  });
});

describe('rankCameras', () => {
  it('prefers the lowest-numbered rear camera', () => {
    expect(rankCameras(galaxy).map((c) => c.deviceId)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('prefers the plain rear lens over ultra-wide and telephoto', () => {
    const ios = [
      cam('uw', 'Back Ultra Wide Camera'),
      cam('tele', 'Back Telephoto Camera'),
      cam('main', 'Back Camera'),
      cam('front', 'Front Camera'),
    ];
    expect(rankCameras(ios)[0].deviceId).toBe('main');
  });

  it('keeps enumeration order when labels say nothing', () => {
    const unlabelled = [cam('x', ''), cam('y', '')];
    expect(rankCameras(unlabelled).map((c) => c.deviceId)).toEqual(['x', 'y']);
  });

  it('ranks a front camera last', () => {
    expect(rankCameras(galaxy).at(-1).deviceId).toBe('a');
  });
});

describe('pickInitialCamera', () => {
  it('returns null when nothing was enumerated', () => {
    expect(pickInitialCamera([], null)).toBeNull();
  });

  it('picks the best-ranked camera with no history', () => {
    expect(pickInitialCamera(galaxy, null)).toBe('c');
  });

  it('prefers a remembered camera over the ranking', () => {
    expect(pickInitialCamera(galaxy, { deviceId: 'b', label: 'camera2 2, facing back' })).toBe('b');
  });

  it('matches a remembered camera by label when the id has rotated', () => {
    const remembered = { deviceId: 'stale-id', label: 'camera2 2, facing back' };
    expect(pickInitialCamera(galaxy, remembered)).toBe('b');
  });

  it('ignores a remembered camera that is no longer present', () => {
    expect(pickInitialCamera(galaxy, { deviceId: 'gone', label: 'gone' })).toBe('c');
  });
});

describe('cameraDisplayName', () => {
  it('tidies Android labels', () => {
    expect(cameraDisplayName(cam('c', 'camera2 0, facing back'), 0)).toBe('Back camera 0');
  });

  it('passes other labels through', () => {
    expect(cameraDisplayName(cam('m', 'Back Ultra Wide Camera'), 1)).toBe('Back Ultra Wide Camera');
  });

  it('falls back to a position when there is no label', () => {
    expect(cameraDisplayName(cam('x', ''), 2)).toBe('Camera 3');
  });
});
