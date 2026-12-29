import { useId, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import type { AllGamesRow } from '../api';
import { DeckModal } from '../components/DeckModal';
import { readPalette } from '../palette';
import { ReportPaletteBubble } from '../share/ReportPaletteBubble';
import type { GamesReportOptions } from './gamesReportModel';
import { downloadGamesCsv } from './gamesReportCsv';
import '../coach/coach.css';
import './gamesReport.css';

type PdfSettings = Pick<GamesReportOptions, 'theme' | 'palette' | 'hideNames'>;

/** Both entry points export exactly the rows described by the selection above the options. */
export function GamesReportModal({
  rows, fileBase, status, filters, unavailable, children, nothingIncluded, showDetails,
  downloadPdf, onClose, returnFocus,
}: {
  rows: AllGamesRow[];
  fileBase: string;
  status: ReactNode;
  filters?: (busy: boolean) => ReactNode;
  unavailable?: string;
  children: ReactNode;
  nothingIncluded: boolean;
  showDetails?: boolean;
  downloadPdf: (settings: PdfSettings) => Promise<void>;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const ids = useId();
  const [format, setFormat] = useState<'PDF' | 'CSV'>('PDF');
  const [hideNames, setHideNames] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [colors, setColors] = useState(readPalette);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pdf = format === 'PDF';
  const fileName = `${fileBase}.${format.toLowerCase()}`;
  const blocked = unavailable ?? (!rows.length ? 'No games to put in a report.' : null);
  const footNote = blocked ?? (pdf && nothingIncluded ? 'Choose something to include.' : null);

  async function download() {
    if (busy || footNote) return;
    setBusy(true);
    setError(null);
    try {
      if (pdf) await downloadPdf({ theme, palette: colors, hideNames });
      else downloadGamesCsv(rows, hideNames, fileBase);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not make the ${format}. Please try again.`);
    } finally {
      setBusy(false);
    }
  }

  const switcher = (
    <div className="opponents-section-switch coach-segments games-report-format" role="group" aria-label="File format">
      {(['PDF', 'CSV'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={format === value}
          disabled={busy}
          onClick={() => { setFormat(value); setError(null); }}
        >
          {value}
        </button>
      ))}
    </div>
  );

  return (
    <DeckModal title="Games Report" headerActions={switcher} busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal games-report-modal">
      <div className="coach-form">
        {status}
        {filters?.(busy)}
        {pdf ? (
          <fieldset className="coach-field coach-checks" disabled={busy || !!blocked}>
            <legend className="coach-field-label">Include</legend>
            {children}
          </fieldset>
        ) : (
          <div className="coach-field">
            <span className="coach-field-label">Spreadsheet</span>
            <p className="coach-fine">
              One row per game with your deck, opponent colors, results, draw stats and match ID.
              Notes and Coach answers stay private.
            </p>
          </div>
        )}
        <fieldset className="coach-field coach-checks" disabled={busy || !!blocked}>
          <legend className="coach-field-label">Privacy</legend>
          <label className="coach-check">
            <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
            <span>
              Hide opponents&apos; names
              <small>
                {hideNames ? 'No opponent is named anywhere in the report'
                  : !pdf ? 'Includes an opponent name column'
                  : showDetails ? "The game list and each game's pages show each opponent's name"
                  : "The game list gets each opponent's name"}
              </small>
            </span>
          </label>
        </fieldset>
        {pdf && (
          <div className="coach-look-row">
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
            <div className="coach-field">
              <span className="coach-field-label" id={`${ids}-colors`}>
                Colors
              </span>
              <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-colors`}>
                {(['standard', 'colorblind'] as const).map((value) => (
                  <button key={value} type="button" aria-pressed={colors === value} disabled={busy} onClick={() => setColors(value)}>
                    {value === 'standard' ? 'Standard' : 'Colorblind'}
                  </button>
                ))}
              </div>
            </div>
            <ReportPaletteBubble look={theme} />
          </div>
        )}
      </div>

      <div className="coach-foot">
        <button
          type="button"
          className="deck-export-button coach-download"
          disabled={busy || !!footNote}
          aria-busy={busy}
          onClick={() => void download()}
        >
          {busy ? <span className="coach-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
          {busy ? `Preparing ${format}…` : `Download ${format}`}
        </button>
        <span className="coach-fine">
          {footNote ?? (
            <>
              <span className="games-report-file" title={fileName}>
                Saved as {fileName}
              </span>
              <span className="games-report-made">Made on this computer</span>
            </>
          )}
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
