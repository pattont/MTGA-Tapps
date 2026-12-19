import { Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { useCollectionScan } from './useCollectionScan';

function Elapsed({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  return <span className="scan-elapsed">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>;
}

export function ScanStatus({ scan }: { scan: ReturnType<typeof useCollectionScan> }) {
  const { running, message, started, success } = scan;
  if (!running && !message && !success) return null;
  const percent = running && message.match(/(\d+)%$/u);
  return (
    <div className="collection-scan-status">
      {running && <span className="deckfinder-spinner" aria-hidden="true" />}
      {success && <Check size={16} aria-hidden="true" />}
      <strong>Collection scan</strong>
      <span role={running || success ? 'status' : 'alert'}>{success || message || 'Checking progress…'}</span>
      {percent && <progress max={100} value={Number(percent[1])} aria-label="Scan progress" />}
      {started != null && <Elapsed started={started} />}
      {running ? <span>You can keep browsing.</span> : (
        <button className="quick-filter" type="button" aria-label="Dismiss scan message" onClick={scan.dismiss}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
