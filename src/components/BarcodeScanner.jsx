import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatOneDReader, BarcodeFormat } from '@zxing/browser';
import { DecodeHintType, NotFoundException } from '@zxing/library';
import { logDiag } from '../lib/diag.js';
import {
  cameraDisplayName,
  loadPreferredCamera,
  pickInitialCamera,
  savePreferredCamera,
} from '../lib/cameras.js';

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

function cameraNameFor(cameras, deviceId) {
  if (!deviceId) return 'browser default';
  const found = cameras.find((c) => c.deviceId === deviceId);
  return found ? found.label || '(no label)' : deviceId;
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
  // Gate on the initial pick below: without it the reader would start on the
  // browser default first and then restart on our choice.
  const [picked, setPicked] = useState(false);
  // The camera actually in use (from the track), so the switch button knows
  // where in the list it is and so a successful scan can be remembered.
  const activeCameraRef = useRef(null);

  // Pick the starting camera before the reader runs. Labels are blank until
  // camera permission is granted, so open a throwaway stream first when needed.
  useEffect(() => {
    let cancelled = false;

    async function listCameras() {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'videoinput');
    }

    async function choose() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return null;
      let inputs = await listCameras();
      if (inputs.length === 0 || !inputs.some((d) => d.label)) {
        const probe = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
        probe.getTracks().forEach((track) => track.stop());
        inputs = await listCameras();
      }
      if (cancelled) return null;
      setCameras(inputs);
      const remembered = loadPreferredCamera();
      const chosen = pickInitialCamera(inputs, remembered);
      logDiag('camera-picked', {
        chosen: cameraNameFor(inputs, chosen),
        remembered: remembered ? remembered.label || remembered.deviceId : null,
        available: inputs.map((d) => d.label || '(no label)'),
      });
      return chosen;
    }

    choose()
      .then((chosen) => {
        if (cancelled) return;
        if (chosen) setSelectedId(chosen);
        setPicked(true);
      })
      .catch((err) => {
        if (cancelled) return;
        // Enumeration failed (usually denied permission). Let the reader try the
        // browser default anyway — it surfaces the real error if there is one.
        logDiag('camera-pick-failed', { name: err && err.name, message: err && err.message });
        setPicked(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!picked) return undefined;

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
          // This lens demonstrably decodes on this device — start on it next
          // time, whatever the label ranking would have said.
          savePreferredCamera(activeCameraRef.current);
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
          activeCameraRef.current = { deviceId: settings.deviceId || null, label: track.label || '' };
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
        if (done) return;
        logDiag('camera-error', { name: err && err.name, message: err && err.message });
        // A specific deviceId can be rejected (device busy, id gone stale after
        // a permission reset) — fall back to the browser default rather than
        // stranding the user on an error.
        if (selectedId) {
          setSelectedId(null);
          return;
        }
        setError(messageFor(err));
      });

    return () => {
      done = true;
      if (controls) controls.stop();
    };
  }, [picked, selectedId]);

  function switchCamera() {
    const ids = cameras.map((c) => c.deviceId);
    if (ids.length < 2) return;
    const active = activeCameraRef.current;
    const current = selectedId || (active && active.deviceId);
    const next = ids[(ids.indexOf(current) + 1) % ids.length];
    logDiag('camera-switch', { to: cameraNameFor(cameras, next) });
    setError(null);
    setSelectedId(next);
  }

  const activeIndex = cameras.findIndex(
    (c) => c.deviceId === (selectedId || (activeCameraRef.current && activeCameraRef.current.deviceId))
  );

  if (error) {
    return <p className="error">{error}</p>;
  }

  return (
    <div className="scanner">
      {/* muted + playsInline keep mobile browsers from blocking/fullscreening playback */}
      <video ref={videoRef} className="scanner-video" muted playsInline />
      <div className="scanner-controls">
        <p className="tagline">
          Point the camera at the disc barcode…
          {cameras.length > 1 && activeIndex >= 0 && (
            <span className="scanner-camera">
              {cameraDisplayName(cameras[activeIndex], activeIndex)} ({activeIndex + 1} of{' '}
              {cameras.length})
            </span>
          )}
        </p>
        {cameras.length > 1 && (
          <button type="button" onClick={switchCamera}>
            Switch camera
          </button>
        )}
      </div>
    </div>
  );
}
