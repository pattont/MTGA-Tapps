import { useEffect, useState } from 'react';
import type { AiUsageMonth, AiUsageRow } from '../../api';
import { fetchAiUsage } from '../../ai/aiApi';
import { formatCost, kindLabel, usageSummary, usageTotal } from '../../ai/aiCost';
import { monthTitle, shiftMonth, thisMonth } from '../../ai/aiModel';
import { usageLinks } from '../../ai/providerHelp';
import { formatDateTime } from '../../format';
import { DeckModal } from '../DeckModal';

function tokens(row: AiUsageRow): string {
  if (row.input_tokens == null && row.output_tokens == null) return '—';
  const text = `${(row.input_tokens ?? 0).toLocaleString()} / ${(row.output_tokens ?? 0).toLocaleString()}`;
  return row.reported ? text : `${text} (estimated)`;
}

function cost(row: AiUsageRow): string {
  if (row.local) return 'Free';
  if (row.cost_usd == null) return row.ok ? 'no price found' : 'not charged';
  return formatCost(row.cost_usd);
}

/** Settings → AI → See requests: a month of AI requests, newest first. */
export function AiUsageDialog({
  provider,
  returnFocus,
  onClose,
}: {
  /** The provider in use (its key), for the link to its own usage page. */
  provider?: string | null;
  returnFocus: HTMLElement | null;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(() => thisMonth());
  // What the log answered, and for which month (a month change shows Loading).
  const [result, setResult] = useState<{ month: string; data?: AiUsageMonth; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchAiUsage(month, controller.signal)
      .then((data) => setResult({ month, data }))
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ month, error: reason instanceof Error ? reason.message : 'The request log could not be read' });
      });
    return () => controller.abort();
  }, [month]);
  const current = result?.month === month ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;

  const rows = data?.rows ?? [];
  // A local provider has no bill, so no link.
  const links = usageLinks(
    rows.filter((row) => !row.local).map((row) => row.provider),
    provider,
  );
  return (
    <DeckModal
      busy={false}
      className="ai-usage-dialog"
      returnFocus={returnFocus}
      subtitle={
        <span className="ai-usage-month-nav">
          <button aria-label="Previous month" className="quick-filter" type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))}>
            ‹
          </button>
          <span>{monthTitle(month)}</span>
          <button
            aria-label="Next month"
            className="quick-filter"
            disabled={month >= thisMonth()}
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
          >
            ›
          </button>
        </span>
      }
      title="AI requests"
      onClose={onClose}
    >
      <div className="ai-usage-body">
        {error ? (
          <p className="collection-export-status collection-export-fail" role="alert">
            {error}
          </p>
        ) : !data ? (
          <p className="state-panel" role="status" aria-busy="true">
            Loading...
          </p>
        ) : !data.ready ? (
          <p className="settings-hint">The request log starts once the tracker has opened this database.</p>
        ) : (
          <>
            <p className="ai-usage-total">
              <strong>{usageTotal(data)}</strong> · {usageSummary(data)}
            </p>
            {rows.length ? (
              <div className="ai-usage-scroll">
                <table className="ai-usage-table">
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Feature</th>
                      <th scope="col">Model</th>
                      <th scope="col">Tokens in / out</th>
                      <th scope="col">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id} className={row.ok ? undefined : 'ai-usage-failed'}>
                        <td>{formatDateTime(row.created_at)}</td>
                        <td>
                          {kindLabel(row.kind)}
                          {row.ok ? null : <span className="ai-usage-note"> (no answer)</span>}
                        </td>
                        <td className="ai-usage-model">{row.model}</td>
                        <td>{tokens(row)}</td>
                        <td>{cost(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="settings-hint">No AI requests in {monthTitle(month)}.</p>
            )}
            <p className="settings-hint">
              Costs are worked out from each provider&apos;s counts and the prices looked up for the model; a request
              the provider did not count is estimated. Your provider&apos;s bill is what counts.
            </p>
            {links.length ? (
              <p className="settings-hint ai-usage-links">
                Check the real bill:{' '}
                {links.map((link, index) => (
                  <span key={link.url}>
                    {index ? ' · ' : ''}
                    <a href={link.url} rel="noreferrer" target="_blank">
                      {link.label} ↗
                    </a>
                  </span>
                ))}
              </p>
            ) : null}
          </>
        )}
      </div>
    </DeckModal>
  );
}
