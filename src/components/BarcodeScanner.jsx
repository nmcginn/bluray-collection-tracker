import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatOneDReader, BarcodeFormat } from '@zxing/browser';
import { DecodeHintType, NotFoundException } from '@zxing/library';
import { logDiag } from '../lib/diag.js';

// Camera needs HTTPS (or localhost) — see PLAN.md; Pages serves HTTPS in prod.
const BARCODE_RE = /^\d{8,14}$/; // UPC-A/EAN-8/EAN-13 lengths

// TRY_HARDER makes zxing scan more rows AND retry the frame rotated 90°;
// without it a barcode that isn't near-horizontal in the sensor frame never
// decodes. Restricting formats to retail UPC/EAN cuts misreads and CPU.
const HINTS = new Map([
  [DecodeHintType.TRY_HARDER, true],
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E],
  ],
]);

// Without explicit width/height many phones hand out 640x480, too coarse to
// resolve EAN-13 bars at a focusable distance. `ideal` (not `exact`) so the
// browser still picks the closest supported mode instead of failing.
function videoConstraints(deviceId) {
  const base = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  return deviceId
    ? { ...base, deviceId: { exact: deviceId } }
    : { ...base, facingMode: { ideal: 'environment' } };
}

function messageFor(err) {
  if (err && err.name === 'NotAllowedError') {
    return 'Camera access was denied. Allow camera access for this site and try again.';
  }
  if (err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')) {
    return 'No camera was found on this device.';
  }
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Camera access requires HTTPS. Open the site over https:// and try again.';
  }
  return 'Could not start the camera.';
}

export default function BarcodeScanner({ onScan }) {
  const videoRef = useRef(null);
  // Keep the latest callback in a ref so a parent re-render doesn't restart
  // the camera (the effect below must run once per mount/camera choice).
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [error, setError] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [selectedId, setSelectedId] = useState(null); // null = browser default rear camera
  // The deviceId actually in use (from the track), so the switch button knows
  // where in the camera list it is even before the user has picked one.
  const activeIdRef = useRef(null);

  useEffect(() => {
    const reader = new BrowserMultiFormatOneDReader(HINTS);
    let controls = null;
    let done = false;
    const seenDecodeErrors = new Set();

    logDiag('scanner-start', { requested: selectedId || 'facingMode:environment' });

    reader
      .decodeFromConstraints(
        { video: videoConstraints(selectedId) },
        videoRef.current,
        (result, err, ctl) => {
          if (done) return;
          if (!result) {
            // NotFound fires every frame with no barcode — noise. Anything
            // else (checksum/format) means zxing nearly read a code: log it.
            const kind = err && err.constructor && err.constructor.kind;
            if (err && !(err instanceof NotFoundException) && !seenDecodeErrors.has(kind)) {
              seenDecodeErrors.add(kind);
              logDiag('scan-decode-error', { kind: kind || 'unknown', message: err.message });
            }
            return;
          }
          const text = result.getText();
          const format = BarcodeFormat[result.getBarcodeFormat()];
          if (!BARCODE_RE.test(text)) {
            // Decoder works, but this code isn't a UPC/EAN — keep scanning.
            logDiag('scan-rejected', { text, format });
            return;
          }
          done = true;
          ctl.stop();
          logDiag('scan-decoded', { text, format });
          onScanRef.current(text);
        }
      )
      .then((ctl) => {
        controls = ctl;
        if (done) {
          ctl.stop(); // unmounted or scanned before startup resolved
          return;
        }

        const stream = videoRef.current && videoRef.current.srcObject;
        const track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
        if (track) {
          const settings = track.getSettings ? track.getSettings() : {};
          activeIdRef.current = settings.deviceId || null;
          const caps = track.getCapabilities ? track.getCapabilities() : {};
          logDiag('camera-started', {
            label: track.label,
            resolution: `${settings.width}x${settings.height}`,
            facingMode: settings.facingMode || null,
            focusModes: caps.focusMode || null,
            torch: 'torch' in caps ? caps.torch : null,
          });
          // Multi-lens phones sometimes start on a fixed-focus lens; ask for
          // continuous autofocus where the browser exposes it (Android Chrome).
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            track
              .applyConstraints({ advanced: [{ focusMode: 'continuous' }] })
              .then(() => logDiag('focus-continuous', { applied: true }))
              .catch((err) => logDiag('focus-continuous', { applied: false, message: err.message }));
          }
        }

        // Labels are only populated after permission is granted, so enumerate
        // here. Lets the user hop off a lens that can't focus up close.
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            const inputs = devices.filter((d) => d.kind === 'videoinput');
            setCameras(inputs);
            logDiag('cameras-found', {
              count: inputs.length,
              labels: inputs.map((d) => d.label || '(no label)'),
            });
          })
          .catch(() => {});
      })
      .catch((err) => {
        logDiag('camera-error', { name: err && err.name, message: err && err.message });
        setError(messageFor(err));
      });

    return () => {
      done = true;
      if (controls) controls.stop();
    };
  }, [selectedId]);

  function switchCamera() {
    const ids = cameras.map((c) => c.deviceId);
    if (ids.length < 2) return;
    const current = selectedId || activeIdRef.current;
    const next = ids[(ids.indexOf(current) + 1) % ids.length];
    const label = cameras.find((c) => c.deviceId === next)?.label || '(no label)';
    logDiag('camera-switch', { to: label });
    setError(null);
    setSelectedId(next);
  }

  if (error) {
    return <p className="error">{error}</p>;
  }

  return (
    <div className="scanner">
      {/* muted + playsInline keep mobile browsers from blocking/fullscreening playback */}
      <video ref={videoRef} className="scanner-video" muted playsInline />
      <div className="scanner-controls">
        <p className="tagline">Point the camera at the disc barcode…</p>
        {cameras.length > 1 && (
          <button type="button" onClick={switchCamera}>
            Switch camera
          </button>
        )}
      </div>
    </div>
  );
}
