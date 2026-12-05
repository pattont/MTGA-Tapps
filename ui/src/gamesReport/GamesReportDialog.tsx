/**
 * The games report dialog (All Games): what to include, the privacy choice
 * and the look, then Download PDF. The page's filters are the pickers: the
 * report is the rows the table shows, made in the browser with no request.
 *
 * Hide opponents' names is on every time the dialog opens and the look
 * starts on Dark; nothing in it is remembered.
 */
import { useId, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { AllGamesRow } from '../api';
import { DeckModal } from '../components/DeckModal';
import { gamesReportFileBase, listPageCount, scopeLine, type GamesReportScope } from './gamesReportModel';
import { downloadGamesReport } from './gamesReportPdfLoader';
import '../coach/coach.css';
import './gamesReport.css';

export function GamesReportDialog({
  rows,
  scope,
  onClose,
  returnFocus,
}: {
  /** The games in view, exactly the rows the table shows (after every filter). */
  rows: AllGamesRow[];
  /** What the view is, for the report's heading and the dialog's summary line. */
  scope: GamesReportScope;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const ids = useId().replace(/:/gu, '');
  const [summary, setSummary] = useState(true);
  const [games, setGames] = useState(true);
  // On every time the dialog opens: never read from or written to storage.
  const [hideNames, setHideNames] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const line = useMemo(() => scopeLine(rows, scope), [rows, scope]);
  const fileBase = useMemo(() => gamesReportFileBase(rows, scope), [rows, scope]);
  const pages = listPageCount(rows.length, !summary);
  const nothingIncluded = !summary && !games;
  const empty = rows.length === 0;

  async function download() {
    if (empty || nothingIncluded) return;
    setBusy(true);
    setError(null);
    try {
      await downloadGamesReport(rows, scope, { theme, hideNames, include: { summary, games }, fileBase });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not make the PDF. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DeckModal title="Games Report" busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal games-report-modal">
      <div className="coach-form">
        <p className="games-report-scope" role="status">
          {line}
        </p>

        <fieldset className="coach-field coach-checks" disabled={busy || empty}>
          <legend className="coach-field-label">Include</legend>
          <label className="coach-check">
            <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
            <span>
              Summary
              <small>Record, play and draw, your decks, formats, opponent colours and draw quality on one page</small>
            </span>
          </label>
          <label className="coach-check">
            <input type="checkbox" checked={games} onChange={(event) => setGames(event.target.checked)} />
            <span>
              Every game
              <small>
                {empty
                  ? 'One row a game, newest first'
                  : `One row a game, newest first: ${pages} page${pages === 1 ? '' : 's'}`}
              </small>
            </span>
          </label>
        </fieldset>

        <fieldset className="coach-field coach-checks" disabled={busy || empty}>
          <legend className="coach-field-label">Privacy</legend>
          <label className="coach-check">
            <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
            <span>
              Hide opponents&apos; names
              <small>{hideNames ? 'No opponent is named anywhere in the report' : "The game list gets each opponent's name"}</small>
            </span>
          </label>
        </fieldset>

        <div className="coach-field">
          <span className="coach-field-label" id={`${ids}-look`}>
            Look
          </span>
          <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-look`}>
            {(['light', 'dark'] as const).map((value) => (
              <button key={value} type="button" aria-pressed={theme === value} disabled={busy} onClick={() => setTheme(value)}>
                {value === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="coach-foot">
        <button
          type="button"
          className="deck-export-button coach-download"
          disabled={busy || empty || nothingIncluded}
          aria-busy={busy}
          onClick={() => void download()}
        >
          {busy ? <span className="coach-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
          {busy ? 'Preparing PDF…' : 'Download PDF'}
        </button>
        <span className="coach-fine">
          {empty ? 'No games to put in a report.' : nothingIncluded ? 'Choose something to include.' : `Saved as ${fileBase}.pdf · made on this computer`}
        </span>
        {error ? (
          <p className="coach-warn" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </DeckModal>
  );
}
