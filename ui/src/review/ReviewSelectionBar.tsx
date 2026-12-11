import { lazy, Suspense, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { fetchAllGames, type AllGamesRow } from '../api';
import { ShareErrorBoundary } from '../components/ShareErrorBoundary';
import { importOrReload } from '../staleBuild';
import { MAX_SELECTED_TEXT, selectionText, unselect, useReviewSelection } from './reviewSelection';

/** The Games Report dialog's code, fetched on the first Games Report click (with the games). */
function loadDialog() {
  return importOrReload(() => import('../gamesReport/SelectedGamesReportDialog'));
}

const SelectedGamesReportDialog = lazy(() =>
  loadDialog().then((module) => ({ default: module.SelectedGamesReportDialog })),
);

const NOT_LOADED = "Couldn't open the Games Report. Reload the page and try again.";
export const GONE_TEXT = 'Those games are no longer in your history.';

/**
 * The games ticked on the Review page's cards, at the right end of the filter
 * row: the count, Clear all, and a Games Report of exactly those games. With
 * nothing ticked it draws nothing (but a line saying why the last report
 * could not be made stays until the next click).
 */
export function ReviewSelectionBar() {
  const selection = useReviewSelection();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ rows: AllGamesRow[]; opener: HTMLElement | null; attempt: number } | null>(null);
  const attempts = useRef(0);

  async function openReport(opener: HTMLElement) {
    const attempt = ++attempts.current;
    setBusy(true);
    setError(null);
    const wanted = new Set(selection.ids);
    try {
      // The dialog's code comes with the games, so it opens at once once they are read.
      const [answer] = await Promise.all([fetchAllGames({}), loadDialog()]);
      if (attempt !== attempts.current) return;
      const rows = answer.games.filter((row) => wanted.has(row.game_id));
      // Games deleted since they were ticked leave the selection; a tick made meanwhile stays.
      const found = new Set(rows.map((row) => row.game_id));
      unselect([...wanted].filter((id) => !found.has(id)));
      if (!rows.length) {
        setError(GONE_TEXT);
        return;
      }
      setReport({ rows, opener, attempt });
    } catch (reason: unknown) {
      if (attempt !== attempts.current) return;
      const message = reason instanceof Error && reason.message ? ` ${reason.message}.` : '';
      setError(`Your games could not be read.${message} Try again.`);
    } finally {
      if (attempt === attempts.current) setBusy(false);
    }
  }

  const dialog = report ? (
    <ShareErrorBoundary
      key={report.attempt}
      onError={() => {
        setReport(null);
        setError(NOT_LOADED);
      }}
    >
      <Suspense fallback={null}>
        <SelectedGamesReportDialog
          returnFocus={report.opener}
          rows={report.rows}
          onClose={() => setReport(null)}
        />
      </Suspense>
    </ShareErrorBoundary>
  ) : null;

  if (!selection.count) {
    return (
      <>
        {error ? (
          <div className="review-select-bar">
            <p className="review-select-error" role="alert">
              {error}
            </p>
          </div>
        ) : null}
        {dialog}
      </>
    );
  }

  return (
    <div className="review-select-bar">
      {/* "No longer in your history" is about the games that were ticked, not the new ones. */}
      {error && error !== GONE_TEXT ? (
        <p className="review-select-error" role="alert">
          {error}
        </p>
      ) : null}
      <div aria-label="Selected games" className="review-select-tools" role="toolbar">
        <span className="review-select-count">{selectionText(selection.count)}</span>
        {selection.atCap ? <span className="review-select-note">{MAX_SELECTED_TEXT}</span> : null}
        <button
          className="review-select-clear"
          disabled={busy}
          type="button"
          onClick={() => {
            selection.clear();
            setError(null);
          }}
        >
          Clear all
        </button>
        <button
          aria-busy={busy}
          aria-haspopup="dialog"
          className="deck-export-button deck-report-button review-select-report"
          disabled={busy}
          title="A PDF of the games you ticked: a summary page, then every game"
          type="button"
          onClick={(event) => void openReport(event.currentTarget)}
        >
          {busy ? <span aria-hidden="true" className="game-share-spinner" /> : <FileText aria-hidden="true" />}
          Games Report
        </button>
      </div>
      {dialog}
    </div>
  );
}
