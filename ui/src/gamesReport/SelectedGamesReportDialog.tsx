/**
 * The Games Report for games picked by hand: the Review page's selection and
 * All Games' Edit selection. `rows` is exactly the games picked; there is no
 * period, newest-N or result choice. A line says what is in it, then what to
 * include (the summary, the game list, and, for up to SELECTED_DETAIL_MAX
 * games, each game's own pages with its turn by turn and saved AI Coach
 * answer) for PDF, or one row per game for CSV.
 *
 * The picked games' saved AI Coach answers are read in the background as the
 * dialog opens (only within the limit); the option is offered once one is
 * found, and a Download clicked first waits for the read. Hide opponents'
 * names is on every time the dialog opens, the look starts on Dark and Colors
 * on the dashboard's palette; nothing in it is remembered.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AiSavedReview, AllGamesRow } from '../api';
import { GamesReportModal } from './GamesReportModal';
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
  const offered = detailOffered(rows.length);
  const [summary, setSummary] = useState(true);
  const [games, setGames] = useState(true);
  const [pages, setPages] = useState(true);
  const [turns, setTurns] = useState(true);
  const [withReviews, setWithReviews] = useState(true);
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
  const scope = useMemo(() => selectedScope(rows), [rows]);
  const fileBase = useMemo(() => selectedFileBase(rows), [rows]);
  const listPages = useMemo(() => listPageCount(rows, !summary), [rows, summary]);
  const grouped = useMemo(() => holdsMatches(rows), [rows]);
  const answered = Object.keys(found).length;
  const pagesOn = offered && pages;
  const empty = rows.length === 0;
  const nothingIncluded = !summary && !games && !pagesOn;

  return (
    <GamesReportModal
      rows={rows}
      fileBase={fileBase}
      onClose={onClose}
      returnFocus={returnFocus}
      status={<p className="coach-summary" role="status">{selectedLine(rows)}</p>}
      nothingIncluded={nothingIncluded}
      showDetails={pagesOn}
      downloadPdf={async (settings) => {
        // If clicked early, wait for the saved answers only for a PDF that needs them.
        const saved = pagesOn && withReviews ? (answersDone ? found : await answersRead.current) : {};
        const options: SelectedGamesReportOptions = {
          ...settings,
          include: { summary, games, gamePages: pagesOn, turns: pagesOn && turns },
          fileBase,
        };
        if (Object.keys(saved).length) options.reviews = saved;
        await downloadSelectedGamesReport(rows, scope, options);
      }}
    >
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
    </GamesReportModal>
  );
}
