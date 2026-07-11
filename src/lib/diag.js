// In-memory diagnostics log for the scan flow, surfaced by the "Developer
// info" panel (src/components/DevInfo.jsx). Session-scoped only — nothing is
// persisted or sent anywhere; the copy button is how details leave the device.

const MAX_EVENTS = 200;

const events = [];
let version = 0;
const listeners = new Set();

export function logDiag(type, data = null) {
  events.push({ at: new Date().toISOString(), type, data });
  if (events.length > MAX_EVENTS) events.shift();
  version += 1;
  for (const fn of listeners) fn();
}

export function getDiagVersion() {
  return version;
}

export function getDiagEvents() {
  return events;
}

export function subscribeDiag(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Static facts about the device/browser that bear on camera scanning. Camera
// APIs need a secure context (HTTPS or localhost), which is the first thing to
// check when the scanner dies on a phone hitting a LAN dev server over http.
export function getEnvironmentInfo() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  return {
    userAgent: nav.userAgent || 'unknown',
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : null,
    mediaDevices: Boolean(nav.mediaDevices && nav.mediaDevices.getUserMedia),
    screen:
      typeof window !== 'undefined'
        ? `${window.screen.width}x${window.screen.height} @${window.devicePixelRatio}x`
        : 'unknown',
    online: typeof nav.onLine === 'boolean' ? nav.onLine : null,
  };
}

// Full report for the copy button: environment + event log as pasteable JSON.
export function buildDiagReport() {
  return JSON.stringify({ env: getEnvironmentInfo(), events }, null, 2);
}
