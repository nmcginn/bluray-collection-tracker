import { useState, useSyncExternalStore } from 'react';
import {
  buildDiagReport,
  getDiagEvents,
  getDiagVersion,
  getEnvironmentInfo,
  subscribeDiag,
} from '../lib/diag.js';

// Subtle toggle + panel showing the scan-flow diagnostics log (src/lib/diag.js)
// so problems can be reported from a phone without remote debugging tools.
export default function DevInfo() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(null);
  useSyncExternalStore(subscribeDiag, getDiagVersion); // re-render on new events

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(buildDiagReport());
      setCopied('Copied!');
    } catch {
      setCopied('Copy failed — long-press the log to select it instead.');
    }
    setTimeout(() => setCopied(null), 3000);
  }

  if (!open) {
    return (
      <button type="button" className="dev-info-toggle" onClick={() => setOpen(true)}>
        Developer info
      </button>
    );
  }

  const env = getEnvironmentInfo();
  const events = getDiagEvents();

  return (
    <div className="dev-info">
      <div className="dev-info-header">
        <span>Developer info</span>
        <div className="dev-info-actions">
          <button type="button" onClick={copyReport}>
            Copy report
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Hide
          </button>
        </div>
      </div>
      {copied && <p className="tagline">{copied}</p>}
      <dl className="dev-info-env">
        <div>
          <dt>Secure context (camera needs HTTPS)</dt>
          <dd>{String(env.secureContext)}</dd>
        </div>
        <div>
          <dt>Camera API available</dt>
          <dd>{String(env.mediaDevices)}</dd>
        </div>
        <div>
          <dt>Screen</dt>
          <dd>{env.screen}</dd>
        </div>
        <div>
          <dt>Browser</dt>
          <dd>{env.userAgent}</dd>
        </div>
      </dl>
      {events.length === 0 ? (
        <p className="tagline">No events yet — open the scanner or look up a barcode.</p>
      ) : (
        <ol className="dev-info-log">
          {[...events].reverse().map((event, i) => (
            <li key={events.length - i}>
              <span className="dev-info-time">{event.at.slice(11, 19)}</span>{' '}
              <strong>{event.type}</strong>
              {event.data != null && <> {JSON.stringify(event.data)}</>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
