// Picking which camera to scan with.
//
// `facingMode: environment` is not good enough on phones with several rear
// lenses: browsers hand out whichever one they consider default, which is often
// the ultra-wide (can't focus on a barcode held ~20 cm away) rather than the
// main sensor — the symptom is a scanner that never decodes until you hit
// "Switch camera". Device labels are the only cross-browser hint we get, so we
// rank them and start on the most likely lens, then remember whatever actually
// decoded a barcode on this device.
//
// Label shapes seen in the wild:
//   Chrome/Android  "camera2 0, facing back"   (also "camera 0, facing back")
//   Safari/iOS      "Back Camera", "Back Ultra Wide Camera", "Front Camera"
//   Desktop         hardware name, e.g. "FaceTime HD Camera"

const BACK_RE = /\b(back|rear|environment)\b/i;
const FRONT_RE = /\b(front|user|selfie|face)\b/i;
// Lenses that typically won't focus at barcode distance, or aren't real cameras.
const AWKWARD_LENS_RE = /\b(ultra[- ]?wide|telephoto|tele|depth|macro|monochrome|mono|infrared|ir)\b/i;
// The numeric id Android exposes; 0 is the main rear sensor on every device
// we've seen, and lower is closer to "main" in general.
const INDEX_RE = /\bcamera2?\s*(\d+)/i;

const STORAGE_KEY = 'bluray.camera';

export function facingOf(label) {
  if (BACK_RE.test(label || '')) return 'back';
  if (FRONT_RE.test(label || '')) return 'front';
  return 'unknown';
}

export function cameraIndexOf(label) {
  const match = INDEX_RE.exec(label || '');
  return match ? Number(match[1]) : null;
}

// Lower sorts first. Compared field by field, in order.
function rankOf(device, order) {
  const label = device.label || '';
  const facing = facingOf(label);
  return [
    facing === 'back' ? 0 : facing === 'unknown' ? 1 : 2,
    AWKWARD_LENS_RE.test(label) ? 1 : 0,
    cameraIndexOf(label) ?? 99,
    order,
  ];
}

/** Cameras sorted best-first for barcode scanning. Does not mutate the input. */
export function rankCameras(devices) {
  return devices
    .map((device, order) => ({ device, rank: rankOf(device, order) }))
    .sort((a, b) => {
      for (let i = 0; i < a.rank.length; i += 1) {
        if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
      }
      return 0;
    })
    .map((entry) => entry.device);
}

/**
 * Device id to start on, or null to let the browser choose (no cameras
 * enumerated, e.g. labels/ids withheld until permission sticks).
 * A remembered camera — one that has decoded a barcode here before — wins over
 * the label ranking.
 */
export function pickInitialCamera(devices, remembered) {
  if (!devices || devices.length === 0) return null;

  if (remembered) {
    const match =
      devices.find((d) => d.deviceId && d.deviceId === remembered.deviceId) ||
      devices.find((d) => d.label && d.label === remembered.label);
    if (match) return match.deviceId;
  }

  return rankCameras(devices)[0].deviceId || null;
}

/** Short label for the switch-camera control. */
export function cameraDisplayName(device, order) {
  const label = (device && device.label) || '';
  if (!label) return `Camera ${order + 1}`;
  // "camera2 0, facing back" reads better as "Back camera 0".
  const index = cameraIndexOf(label);
  const facing = facingOf(label);
  if (index !== null && facing !== 'unknown') {
    return `${facing === 'back' ? 'Back' : 'Front'} camera ${index}`;
  }
  return label;
}

export function loadPreferredCamera() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // private mode / storage disabled — just use the ranking
  }
}

export function savePreferredCamera(device) {
  if (!device || !device.deviceId) return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ deviceId: device.deviceId, label: device.label || '' })
    );
  } catch {
    // ignore — remembering the camera is a nicety, not required
  }
}
