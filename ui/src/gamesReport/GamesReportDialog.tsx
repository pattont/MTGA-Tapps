/**
 * The games report dialog (All Games): which games, one way or the other (a
 * period, or the newest N games of all time), which results (both, wins or
 * losses), what to include, the privacy choice and the look, then Download
 * PDF. The page's other filters (deck, format pill, opponent colors) always
 * apply; the report is made in the browser.
 *
 * On the page's own period the rows are the table's and nothing is asked
 * for. Another period, or the newest N (all time), is read through
 * `loadRows`, and only the answer to the choices on screen counts. The
 * result filter comes before the newest-N cut, so Newest 25 with Losses is
 * the last 25 losses. Hide opponents' names is on every time the dialog
 * opens, the look starts on Dark and Colors on the dashboard's palette;
 * nothing in it is remembered.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { AllGamesRow } from '../api';
import { DeckModal } from '../components/DeckModal';
import { readPalette } from '../palette';
import type { ReportPalette } from '../share/pdf/theme';
import { gamesReportFileBase, holdsMatches, listPageCount, scopeLine, selectGames, type GamesReportScope, type GamesResult } from './gamesReportModel';
import { downloadGamesReport } from './gamesReportPdfLoader';
import { ReportPaletteBubble } from '../share/ReportPaletteBubble';
import '../coach/coach.css';
import './gamesReport.css';

export type GamesReportPeriodChoice = 7 | 30 | 90 | 'all' | 'range';

/** A period as the games endpoint takes it: none of the three means every game. */
export interface GamesReportPeriod {
  days?: number;
  since?: string;
  until?: string;
}

const PERIODS: Array<{ value: GamesReportPeriodChoice; label: string }> = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
  { value: 'range', label: 'From–To' },
];

/** How the games are chosen: a period, or the newest N of all time. Never both. */
export type GamesReportMode = 'period' | 'newest';

const MODES: Array<{ value: GamesReportMode; label: string }> = [
  { value: 'period', label: 'By period' },
  { value: 'newest', label: 'Newest games' },
];

const NEWEST = [10, 25, 50, 100] as const;
const NEWEST_START = 25;

const RESULTS: Array<{ value: GamesResult; label: string }> = [
  { value: 'both', label: 'Both' },
  { value: 'win', label: 'Wins' },
  { value: 'loss', label: 'Losses' },
];

/** What a newest-N choice counts: "25 games", "25 wins", "25 losses". */
function newestLabel(value: number, result: GamesResult): string {
  return `${value} ${result === 'win' ? 'wins' : result === 'loss' ? 'losses' : 'games'}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The page's period as the control can show it, or null when it has none the control offers. */
function pageChoice(scope: GamesReportScope): GamesReportPeriodChoice | null {
  if (scope.since || scope.until) return 'range';
  if (scope.days === 7 || scope.days === 30 || scope.days === 90) return scope.days;
  return null;
}

function periodKey(period: GamesReportPeriod): string {
  return JSON.stringify([period.days ?? null, period.since ?? null, period.until ?? null]);
}

type Answer = { key: string; rows: AllGamesRow[] } | { key: string; message: string };

export function GamesReportDialog({
  rows,
  scope,
  loadRows,
  onClose,
  returnFocus,
}: {
  /** The games in view, exactly the rows the table shows (after every filter), for the page's own period. */
  rows: AllGamesRow[];
  /** What the view is: the page's filters, its period among them. */
  scope: GamesReportScope;
  /** The rows of another period, filtered as the table filters its own. */
  loadRows: (period: GamesReportPeriod, signal: AbortSignal) => Promise<AllGamesRow[]>;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const ids = useId().replace(/:/gu, '');
  const [mode, setMode] = useState<GamesReportMode>('period');
  const [period, setPeriod] = useState<GamesReportPeriodChoice>(() => pageChoice(scope) ?? 30);
  const [since, setSince] = useState(scope.since ?? '');
  const [until, setUntil] = useState(scope.until ?? '');
  const [newest, setNewest] = useState<number>(NEWEST_START);
  const [result, setResult] = useState<GamesResult>(scope.result ?? 'both');
  const [summary, setSummary] = useState(true);
  const [games, setGames] = useState(true);
  // On every time the dialog opens: never read from or written to storage.
  const [hideNames, setHideNames] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  // Starts from the dashboard's palette each time the dialog opens; never remembered.
  const [colors, setColors] = useState<ReportPalette>(() => readPalette());
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The period the rows are read for: the newest N are of all time.
  const chosen = useMemo<GamesReportPeriod>(() => {
    if (mode === 'newest') return {};
    if (period === 'range') {
      return { since: DATE.test(since) ? since : undefined, until: DATE.test(until) ? until : undefined };
    }
    return period === 'all' ? {} : { days: period };
  }, [mode, period, since, until]);
  const key = periodKey(chosen);
  const pagePeriod = scope.since || scope.until ? { since: scope.since, until: scope.until } : { days: scope.days };
  const onPagePeriod = key === periodKey(pagePeriod);

  useEffect(() => {
    if (onPagePeriod) return undefined;
    const controller = new AbortController();
    const asked = periodKey(chosen);
    loadRows(chosen, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setAnswer({ key: asked, rows: loaded });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setAnswer({ key: asked, message: reason instanceof Error ? reason.message : 'Could not read these games.' });
      });
    return () => controller.abort();
  }, [chosen, onPagePeriod, loadRows]);

  // Only the answer to the choices on screen counts: until it arrives the dialog is reading.
  let periodRows: AllGamesRow[] | null = null;
  let failure: string | null = null;
  if (onPagePeriod) periodRows = rows;
  else if (answer && answer.key === key) {
    if ('rows' in answer) periodRows = answer.rows;
    else failure = answer.message;
  }
  const held = useMemo(
    () => (periodRows ? selectGames(periodRows, result, mode === 'newest' ? newest : null) : null),
    [periodRows, result, mode, newest],
  );
  const reportScope = useMemo<GamesReportScope>(() => {
    const out: GamesReportScope = { ...scope, days: chosen.days, since: chosen.since, until: chosen.until };
    delete out.result;
    delete out.cut;
    if (result !== 'both') out.result = result;
    if (held?.cut) out.cut = held.cut;
    return out;
  }, [scope, chosen, held, result]);
  // Exactly the table: its period, every result, nothing cut.
  const inView = onPagePeriod && result === 'both' && !held?.cut;
  const heldRows = held?.rows ?? [];
  const ready = held !== null;
  const empty = ready && heldRows.length === 0;

  let line: string;
  if (failure) line = failure;
  else if (!ready) line = 'Reading your games…';
  else line = scopeLine(heldRows, reportScope, inView);
  const fileBase = gamesReportFileBase(heldRows, reportScope);
  const pages = useMemo(() => listPageCount(held?.rows ?? [], !summary), [held, summary]);
  const grouped = useMemo(() => holdsMatches(held?.rows ?? []), [held]);
  const nothingIncluded = !summary && !games;

  async function download() {
    if (!ready || empty || nothingIncluded) return;
    setBusy(true);
    setError(null);
    try {
      await downloadGamesReport(heldRows, reportScope, { theme, palette: colors, hideNames, include: { summary, games }, fileBase });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not make the PDF. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  // Null: the file's name, drawn as two lines below (the name, then where it is made).
  let footNote: string | null;
  if (failure) footNote = 'These games could not be read.';
  else if (!ready) footNote = 'Reading your games…';
  else if (empty) footNote = 'No games to put in a report.';
  else if (nothingIncluded) footNote = 'Choose something to include.';
  else footNote = null;

  return (
    <DeckModal title="Games Report" busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal games-report-modal">
      <div className="coach-form">
        <p className={failure ? 'games-report-scope games-report-scope-failed' : 'games-report-scope'} role="status">
          {line}
        </p>

        {/* Which games and Result share a line; the chosen way's choices sit under both. */}
        <div className="games-report-which">
          <div className="coach-field">
            <span className="coach-field-label" id={`${ids}-which`}>
              Which games
            </span>
            <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-which`}>
              {MODES.map((item) => (
                <button key={item.value} type="button" aria-pressed={mode === item.value} disabled={busy} onClick={() => setMode(item.value)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="coach-field">
            <span className="coach-field-label" id={`${ids}-result`}>
              Result
            </span>
            <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-result`}>
              {RESULTS.map((item) => (
                <button key={item.value} type="button" aria-pressed={result === item.value} disabled={busy || Boolean(scope.result)} onClick={() => setResult(item.value)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {mode === 'period' ? (
            <div className="coach-nested games-report-which-choices">
              <div className="opponents-section-switch coach-segments" role="group" aria-label="Period">
                {PERIODS.map((item) => (
                  <button key={String(item.value)} type="button" aria-pressed={period === item.value} disabled={busy} onClick={() => setPeriod(item.value)}>
                    {item.label}
                  </button>
                ))}
              </div>
              {period === 'range' ? (
                <div className="coach-range">
                  <label>
                    From
                    <input type="date" value={since} max={until || undefined} disabled={busy} onChange={(event) => setSince(event.target.value)} />
                  </label>
                  <label>
                    To
                    <input type="date" value={until} min={since || undefined} disabled={busy} onChange={(event) => setUntil(event.target.value)} />
                  </label>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="coach-nested games-report-which-choices">
              <div className="opponents-section-switch coach-segments" role="group" aria-label="How many">
                {NEWEST.map((value) => (
                  <button key={value} type="button" aria-pressed={newest === value} disabled={busy} onClick={() => setNewest(value)}>
                    {newestLabel(value, result)}
                  </button>
                ))}
              </div>
              <p className="coach-fine">Your newest games of all time, with the page&apos;s filters.</p>
            </div>
          )}
        </div>

        <fieldset className="coach-field coach-checks" disabled={busy || !ready || empty}>
          <legend className="coach-field-label">Include</legend>
          <label className="coach-check">
            <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
            <span>
              Summary
              <small>
                {result === 'both'
                  ? 'Record, play and draw, your decks, formats, opponent colors and draw quality'
                  : 'Play and draw, mulligans, your decks, formats, opponent colors and draw quality'}
              </small>
            </span>
          </label>
          <label className="coach-check">
            <input type="checkbox" checked={games} onChange={(event) => setGames(event.target.checked)} />
            <span>
              Every game
              <small>
                {!ready || empty
                  ? 'One row a game, newest first'
                  : `One row a game, newest first${grouped ? ', a Best-of-3 match together' : ''}: ${pages} page${pages === 1 ? '' : 's'}`}
              </small>
            </span>
          </label>
        </fieldset>

        <fieldset className="coach-field coach-checks" disabled={busy || !ready || empty}>
          <legend className="coach-field-label">Privacy</legend>
          <label className="coach-check">
            <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
            <span>
              Hide opponents&apos; names
              <small>{hideNames ? 'No opponent is named anywhere in the report' : "The game list gets each opponent's name"}</small>
            </span>
          </label>
        </fieldset>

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
      </div>

      <div className="coach-foot">
        <button
          type="button"
          className="deck-export-button coach-download"
          disabled={busy || !ready || empty || nothingIncluded}
          aria-busy={busy}
          onClick={() => void download()}
        >
          {busy ? <span className="coach-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
          {busy ? 'Preparing PDF…' : 'Download PDF'}
        </button>
        <span className="coach-fine">
          {footNote ?? (
            <>
              <span className="games-report-file" title={`${fileBase}.pdf`}>
                Saved as {fileBase}.pdf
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
