/**
 * The Games Report for games picked by hand: the Review page's selection and
 * All Games' Edit selection. `rows` is exactly the games picked; there is no
 * period, newest-N or result choice. A line says what is in it, then what to
 * include (the summary, the game list, and, for up to SELECTED_DETAIL_MAX
 * games, each game's own pages with its turn by turn and saved AI Coach
 * answer), the privacy choice and the look, then Download PDF.
 *
 * The picked games' saved AI Coach answers are read in the background as the
 * dialog opens (only within the limit); the option is offered once one is
 * found, and a Download clicked first waits for the read. Hide opponents'
 * names is on every time the dialog opens, the look starts on Dark and Colors
 * on the dashboard's palette; nothing in it is remembered.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { AiSavedReview, AllGamesRow } from '../api';
import { DeckModal } from '../components/DeckModal';
import { readPalette } from '../palette';
import type { ReportPalette } from '../share/pdf/theme';
import { holdsMatches, listPageCount } from './gamesReportModel';
import { downloadSelectedGamesReport } from './gamesReportPdfLoader';
import { readSavedReviews } from './savedReviews';
import {
  answersText,
  detailLimitText,
  detailOffered,
  gamePagesOrder,
  selectedFileBase,
  selectedLine,
  selectedScope,
  type SelectedGamesReportOptions,
} from './selectedGames';
import { ReportPaletteBubble } from '../share/ReportPaletteBubble';
import '../coach/coach.css';
import './gamesReport.css';

export { SELECTED_DETAIL_MAX } from './selectedGames';

/** The answers read for one set of games (`key`, their ids). */
type SavedAnswers = { key: string; found: Record<string, AiSavedReview> };

export function SelectedGamesReportDialog({
  rows,
  onClose,
  returnFocus,
}: {
  /** The picked games, as All Games rows (`/api/games`). */
  rows: AllGamesRow[];
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const ids = useId().replace(/:/gu, '');
  const offered = detailOffered(rows.length);
  const [summary, setSummary] = useState(true);
  const [games, setGames] = useState(true);
  const [pages, setPages] = useState(true);
  const [turns, setTurns] = useState(true);
  const [withReviews, setWithReviews] = useState(true);
  // On every time the dialog opens: never read from or written to storage.
  const [hideNames, setHideNames] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  // Starts from the dashboard's palette each time the dialog opens; never remembered.
  const [colors, setColors] = useState<ReportPalette>(() => readPalette());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The games in the order their pages follow (the list's); read for their saved answers only within the limit.
  const ordered = useMemo(() => gamePagesOrder(rows), [rows]);
  const readKey = offered ? ordered.map((row) => row.game_id).join('\n') : '';
  const [answers, setAnswers] = useState<SavedAnswers>({ key: '', found: {} });
  const answersRead = useRef<Promise<Record<string, AiSavedReview>>>(Promise.resolve({}));
  useEffect(() => {
    if (!readKey) {
      answersRead.current = Promise.resolve({});
      return undefined;
    }
    const controller = new AbortController();
    const read = readSavedReviews(readKey.split('\n'), controller.signal);
    answersRead.current = read;
    void read.then((found) => {
      if (!controller.signal.aborted) setAnswers({ key: readKey, found });
    });
    return () => controller.abort();
  }, [readKey]);
  // Only the answers read for the games on screen count.
  const answersDone = answers.key === readKey;
  const found = answersDone ? answers.found : {};
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const scope = useMemo(() => selectedScope(rows), [rows]);
  const fileBase = useMemo(() => selectedFileBase(rows), [rows]);
  const listPages = useMemo(() => listPageCount(rows, !summary), [rows, summary]);
  const grouped = useMemo(() => holdsMatches(rows), [rows]);
  const answered = Object.keys(found).length;
  const pagesOn = offered && pages;
  const empty = rows.length === 0;
  const nothingIncluded = !summary && !games && !pagesOn;

  async function download() {
    if (empty || nothingIncluded) return;
    setBusy(true);
    setError(null);
    try {
      // Clicked before the answers were read: wait for them (each read gives up after a few seconds).
      const saved = pagesOn && withReviews ? (answersDone ? found : await answersRead.current) : {};
      const options: SelectedGamesReportOptions = {
        theme,
        palette: colors,
        hideNames,
        include: { summary, games, gamePages: pagesOn, turns: pagesOn && turns },
        fileBase,
      };
      if (Object.keys(saved).length) options.reviews = saved;
      await downloadSelectedGamesReport(rows, scope, options);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not make the PDF. Please try again.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  // Null: the file's name, drawn as two lines below (the name, then where it is made).
  let footNote: string | null;
  if (empty) footNote = 'No games to put in a report.';
  else if (nothingIncluded) footNote = 'Choose something to include.';
  else footNote = null;

  let privacy: string;
  if (hideNames) privacy = 'No opponent is named anywhere in the report';
  else privacy = pagesOn ? "The game list and each game's pages show each opponent's name" : "The game list gets each opponent's name";

  return (
    <DeckModal title="Games Report" busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal games-report-modal">
      <div className="coach-form">
        <p className="coach-summary" role="status">
          {selectedLine(rows)}
        </p>

        <fieldset className="coach-field coach-checks" disabled={busy || empty}>
          <legend className="coach-field-label">Include</legend>
          <label className="coach-check">
            <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
            <span>
              Summary
              <small>Record, play and draw, your decks, formats, opponent colors and draw quality</small>
            </span>
          </label>
          <label className="coach-check">
            <input type="checkbox" checked={games} onChange={(event) => setGames(event.target.checked)} />
            <span>
              Every game
              <small>
                {empty
                  ? 'One row a game, newest first'
                  : `One row a game, newest first${grouped ? ', a Best-of-3 match together' : ''}: ${listPages} page${listPages === 1 ? '' : 's'}`}
              </small>
            </span>
          </label>
          <label className="coach-check">
            <input type="checkbox" checked={pagesOn} disabled={!offered} onChange={(event) => setPages(event.target.checked)} />
            <span>
              Each game&apos;s own pages
              <small>{offered || empty ? 'Result, opening hand, life chart and your notes, about a page a game' : detailLimitText(rows.length)}</small>
            </span>
          </label>
          {pagesOn ? (
            <div className="coach-nested">
              <label className="coach-check">
                <input type="checkbox" checked={turns} onChange={(event) => setTurns(event.target.checked)} />
                <span>
                  Turn by turn
                  <small>Each game&apos;s turn-by-turn table</small>
                </span>
              </label>
              {answered ? (
                <label className="coach-check">
                  <input type="checkbox" checked={withReviews} onChange={(event) => setWithReviews(event.target.checked)} />
                  <span>
                    Saved AI Coach answers
                    <small>{answersText(answered, rows.length)}</small>
                  </span>
                </label>
              ) : null}
            </div>
          ) : null}
        </fieldset>

        <fieldset className="coach-field coach-checks" disabled={busy || empty}>
          <legend className="coach-field-label">Privacy</legend>
          <label className="coach-check">
            <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
            <span>
              Hide opponents&apos; names
              <small>{privacy}</small>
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
          disabled={busy || empty || nothingIncluded}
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
