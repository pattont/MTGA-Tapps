import { useState } from 'react';
import type { AiUsageMonth } from '../../api';

export function AiSpendingLimit({
  cents,
  month,
  onSave,
}: {
  cents: number | null;
  month: AiUsageMonth | null;
  onSave: (cents: number | null, setBusy: (busy: boolean) => void, setError: (error: string | null) => void) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(((cents ?? 1000) / 100).toFixed(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (cents === null && !editing) {
    return (
      <div className="ai-spending" data-setting="Monthly spending limit" data-keywords="budget cap">
        <button className="quick-filter" type="button" onClick={() => setEditing(true)}>Set a monthly limit</button>
        <p>Optional. Tapps tracks estimated costs across your API keys. No spending limit is set.</p>
      </div>
    );
  }
  const amount = value.trim().replace(',', '.');
  const valid = /^(?:\d{1,6}(?:\.\d{0,2})?|\.\d{1,2})$/u.test(amount);
  const next = Math.round(Number(amount) * 100);
  const spent = Number(((month?.cost_usd ?? 0) * 100).toFixed(8));
  const remaining = (cents ?? next) - spent;
  const left = remaining < 1 ? 'Under $0.01' : `$${(Math.floor(remaining) / 100).toFixed(2)}`;
  return (
    <form
      className="ai-spending"
      data-setting="Monthly spending limit" data-keywords="budget cap"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy && cents !== next) onSave(next, setBusy, setError);
      }}
    >
      <div>
        <label htmlFor="ai-month-limit">Monthly AI spending limit (USD)</label>
        <div className="ai-spending-edit">
          <span aria-hidden="true">$</span>
          <input
            id="ai-month-limit"
            aria-describedby="ai-month-explanation"
            aria-invalid={!valid}
            inputMode="decimal"
            disabled={busy}
            value={value}
            onChange={(event) => { setValue(event.target.value); setError(null); }}
          />
          <button className="quick-filter" type="submit" disabled={busy || !valid || cents === next}>
            {busy ? 'Saving…' : 'Save limit'}
          </button>
          {cents === null ? (
            <button className="settings-inline-link" type="button" disabled={busy} onClick={() => {
              setValue('10.00');
              setError(null);
              setEditing(false);
            }}>Cancel</button>
          ) : (
            <button className="settings-inline-link" type="button" disabled={busy} onClick={() => onSave(null, setBusy, setError)}>
              Remove limit
            </button>
          )}
        </div>
        {!valid ? <span role="alert">Enter $0 to $999,999.99 with up to two decimals.</span> : null}
        {error ? <span role="alert">{error}</span> : null}
      </div>
      <div id="ai-month-explanation">
        <strong role="status">
          {cents === null ? 'Choose an amount for all API keys. Save to turn the limit on.' :
            remaining <= 0 ? 'Hosted AI paused. Raise the limit or wait until next month.' :
            !month?.ready ? 'Hosted AI needs the usage log to check spending.' :
            `${left} left this month across all API keys`}
        </strong>
        <p>
          Tapps pauses AI Coach and automatic Deck AI at the limit. Local models keep working.
          Only requests with a known price in this tracker count. The last request can go over, and your bill may differ.
        </p>
      </div>
    </form>
  );
}
