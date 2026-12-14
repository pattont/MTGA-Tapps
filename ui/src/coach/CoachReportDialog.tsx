/**
 * The deck report dialog (deck page and All Games): a deck (the searchable
 * deck picker) and which games, one way or the other as in the games report
 * (a period, or the newest N games of all time, whatever their result), what
 * to include (both wins and losses, the wins or the losses, with their notes;
 * each one's turn table, the deck list, Combat & Resources and the saved AI
 * Coach answers are ticked from the start), the privacy choices and the
 * look, then Download PDF.
 *
 * Hide opponents' names is on every time the dialog opens and is never
 * remembered; Colors starts on the dashboard's palette; nothing else is
 * remembered either. The data is read from
 * `/api/coach-report` as the choices change (names hidden by the server, so
 * they are never in the page), and the PDF is made in the browser.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { DeckModal } from '../components/DeckModal';
import { DeckSelect } from '../components/DeckSelect';
import { readPalette } from '../palette';
import { coachFileBase } from '../share/fileName';
import type { ReportPalette } from '../share/pdf/theme';
import { fetchCoachReport, type CoachReportData } from './coachApi';
import { downloadCoachReport } from './coachPdfLoader';
import { newestCut, periodText, type CoachResults, type LossesChoice } from './pdf/model';
import { ReportPaletteBubble } from '../share/ReportPaletteBubble';
import './coach.css';

export type CoachPeriod = 7 | 30 | 90 | 'all' | 'range';

const PERIODS: Array<{ value: CoachPeriod; label: string }> = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
  { value: 'range', label: 'From–To' },
];

/** How the games are chosen: a period, or the newest N of all time. Never both (the games report's switch). */
export type CoachMode = 'period' | 'newest';

const MODES: Array<{ value: CoachMode; label: string }> = [
  { value: 'period', label: 'By period' },
  { value: 'newest', label: 'Newest games' },
];

const NEWEST = [10, 25, 50, 100] as const;
const NEWEST_START = 25;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface CoachDialogStart {
  deck?: string | null;
  format?: string | null;
  days?: number | null;
  since?: string | null;
  until?: string | null;
}

function startPeriod(start: CoachDialogStart): CoachPeriod {
  if (start.since || start.until) return 'range';
  if (start.days === 7 || start.days === 30 || start.days === 90) return start.days;
  // A page with no period chosen starts the report on the last 30 days.
  return 30;
}

/** What the endpoint answered for one set of choices (`key`). */
type Answer = { key: string; data: CoachReportData } | { key: string; message: string };

type Load = { state: 'loading' } | { state: 'ready'; data: CoachReportData } | { state: 'error'; message: string };

/** The games report's order: Both first, and the dialog starts on it. */
const RESULTS: Array<{ value: CoachResults; label: string }> = [
  { value: 'both', label: 'Both' },
  { value: 'wins', label: 'Wins' },
  { value: 'losses', label: 'Losses' },
];

/** The words for the listed games, per choice. */
const LISTED: Record<CoachResults, { one: string; many: string; title: string }> = {
  losses: { one: 'loss', many: 'losses', title: 'Losses' },
  wins: { one: 'win', many: 'wins', title: 'Wins' },
  both: { one: 'game', many: 'games', title: 'Losses and wins' },
};

/**
 * What the saved AI Coach answers box holds: game reviews of the listed
 * losses and wins in view, the deck's losses review, or both.
 */
function savedOpinionsText(losses: number, wins: number, lossesReview: boolean): string {
  const games = losses + wins;
  const noun = losses && wins ? ['game', 'games'] : wins ? ['win', 'wins'] : ['loss', 'losses'];
  const gamesText = games === 1 ? `One ${noun[0]} has one` : `${games} ${noun[1]} have one`;
  if (games > 0 && lossesReview) return `${gamesText}, and your losses review. Each is marked as an AI opinion in the report`;
  if (lossesReview) return 'Your losses review. Marked as an AI opinion in the report';
  return games === 1 ? `${gamesText}. Marked as an AI opinion in the report` : `${gamesText}. Each is marked as an AI opinion in the report`;
}

/**
 * The report's choices and its Download row, without a dialog around them: the
 * Deck Report dialog below hosts it, and so does the PDF tab of the deck
 * page's Share dialog (`fixedDeck`: the report is of `start.deck`, no picker).
 */
export function CoachReportForm({
  decks,
  start = {},
  fixedDeck = false,
  onBusyChange,
}: {
  /** The decks the picker offers (with "All decks" first). */
  decks: string[];
  /** The page's filters the form starts from. */
  start?: CoachDialogStart;
  /** The report is of `start.deck` alone: the Deck picker is left out. */
  fixedDeck?: boolean;
  /** Told while a PDF is being made, so the host can hold its close button. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const ids = useId().replace(/:/gu, '');
  const [deck, setDeck] = useState<string>(start.deck ?? '');
  const [mode, setMode] = useState<CoachMode>('period');
  const [period, setPeriod] = useState<CoachPeriod>(() => startPeriod(start));
  const [newest, setNewest] = useState<number>(NEWEST_START);
  const [since, setSince] = useState(start.since ?? '');
  const [until, setUntil] = useState(start.until ?? '');
  const [summary, setSummary] = useState(true);
  const [listGames, setListGames] = useState(true);
  // Which games are listed: both (every time the dialog opens), the wins, or the losses.
  const [results, setResults] = useState<CoachResults>('both');
  const [onlyNoted, setOnlyNoted] = useState(false);
  const [turnTables, setTurnTables] = useState(true);
  // Saved AI Coach answers: ticked every time the dialog opens (asked for with the first
  // read), and offered only when there are some.
  const [withReviews, setWithReviews] = useState(true);
  // The deck's list and Combat & Resources: ticked every time, offered when the answer has them.
  const [withDeckList, setWithDeckList] = useState(true);
  const [withCombat, setWithCombat] = useState(true);
  // On every time the dialog opens: never read from or written to storage.
  const [hideNames, setHideNames] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  // Starts from the dashboard's palette each time the dialog opens; never remembered.
  const [colors, setColors] = useState<ReportPalette>(() => readPalette());
  const [answer, setAnswer] = useState<Answer | null>(null);
  // A page with no period starts the report on the last 30 days. A deck not played
  // in them would open on an empty report, so the first answer with no games moves
  // it to All, once, unless a period or Newest games was picked first.
  const widenOnce = useRef(!start.days && !start.since && !start.until);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const deckOptions = useMemo(() => {
    const names = [...new Set(decks.filter(Boolean))];
    if (start.deck && !names.includes(start.deck)) names.unshift(start.deck);
    return names;
  }, [decks, start.deck]);

  const byPeriod = mode === 'period';
  const range = byPeriod && period === 'range';
  // The newest N are of all time: no period is sent with them.
  const days = byPeriod && typeof period === 'number' ? period : null;
  const rangeSince = range && DATE.test(since) ? since : null;
  const rangeUntil = range && DATE.test(until) ? until : null;
  const format = start.format ?? null;

  const params = useMemo(
    () => ({
      deck: deck || null,
      format,
      days,
      since: rangeSince,
      until: rangeUntil,
      hideNames,
      reviews: withReviews,
      results,
      newest: byPeriod ? null : newest,
    }),
    [deck, format, days, rangeSince, rangeUntil, hideNames, withReviews, results, byPeriod, newest],
  );
  const key = JSON.stringify(params);

  useEffect(() => {
    const controller = new AbortController();
    fetchCoachReport(params, controller.signal)
      .then((data) => {
        if (widenOnce.current) {
          widenOnce.current = false;
          if (!data.games && params.days === 30) {
            setPeriod('all');
            return;
          }
        }
        setAnswer({ key: JSON.stringify(params), data });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setAnswer({ key: JSON.stringify(params), message: reason instanceof Error ? reason.message : 'Could not read these games.' });
      });
    return () => controller.abort();
  }, [params]);

  // Only the answer to the choices on screen counts: until it arrives the dialog is reading.
  const load: Load =
    !answer || answer.key !== key ? { state: 'loading' } : 'data' in answer ? { state: 'ready', data: answer.data } : { state: 'error', message: answer.message };
  const data = load.state === 'ready' ? load.data : null;
  const words = LISTED[results];
  const withLosses = results !== 'wins';
  const withWins = results !== 'losses';
  const listedGames = data ? [...(withLosses ? data.loss_games : []), ...(withWins ? (data.win_games ?? []) : [])] : [];
  const gameCount = listedGames.length;
  const notedCount = listedGames.filter((game) => game.note || game.tags.length).length;
  const lossesChoice: LossesChoice = !listGames ? 'none' : onlyNoted ? 'notes' : 'all';
  const listed = lossesChoice === 'all' ? gameCount : lossesChoice === 'notes' ? notedCount : 0;
  // The newest N when they left games out; otherwise the report holds every game and reads as All.
  const cut = data ? newestCut(data.period) : null;
  const fileBase = coachFileBase({ deck: deck || null, until: rangeUntil ?? data?.period.last ?? null, newest: cut?.newest ?? null });
  // The last answer's counts keep the box in place while a new answer is read.
  // Saved answers follow the listed games: a win's game review with the wins, the losses review with the losses.
  const last = answer && 'data' in answer ? answer.data : null;
  const lossReviewsAvailable = withLosses ? (last?.reviews_available ?? 0) : 0;
  const winReviewsAvailable = withWins ? (last?.win_reviews_available ?? 0) : 0;
  const lossesReviewAvailable = withLosses && Boolean(last?.losses_review_available);
  const includeReviews = withReviews && (lossReviewsAvailable > 0 || winReviewsAvailable > 0 || lossesReviewAvailable);
  // One deck's list (never All decks), and Combat & Resources whenever there are stats.
  const deckListAvailable = Boolean(deck) && Boolean(last?.deck_list?.cards.length);
  const combatAvailable = Boolean(last?.interaction);
  const includeDeckList = withDeckList && deckListAvailable;
  const includeCombat = withCombat && combatAvailable;
  const nothingIncluded = !summary && lossesChoice === 'none' && !includeReviews && !includeDeckList && !includeCombat;
  const ready = Boolean(data?.games);

  const scope = deck ? 'Every game with this deck' : 'Every game';
  let periodLine: string;
  if (load.state === 'loading') periodLine = 'Reading your games…';
  else if (load.state === 'error') periodLine = load.message;
  else if (!data?.games) periodLine = byPeriod ? 'No games in this period.' : 'No games to put in a report.';
  else {
    const span = periodText(data.period.first, data.period.last);
    const gamesText = `${data.games} game${data.games === 1 ? '' : 's'}`;
    const winsText = `${data.wins} win${data.wins === 1 ? '' : 's'}`;
    const lossesText = `${data.losses} loss${data.losses === 1 ? '' : 'es'}`;
    const counts = results === 'losses' ? lossesText : results === 'wins' ? winsText : `${winsText}, ${lossesText}`;
    periodLine = cut
      ? `Newest ${cut.newest} of ${cut.of} games${deck ? ' with this deck' : ''}: ${span} · ${counts}`
      : `${scope}: ${span} · ${gamesText}, ${counts}`;
  }

  function pickMode(value: CoachMode) {
    widenOnce.current = false;
    setMode(value);
  }

  function pickPeriod(value: CoachPeriod) {
    widenOnce.current = false;
    setPeriod(value);
  }

  async function download() {
    if (!data || !ready || nothingIncluded) return;
    setBusy(true);
    setError(null);
    try {
      await downloadCoachReport(data, {
        theme,
        palette: colors,
        hideNames,
        include: {
          summary,
          losses: lossesChoice,
          results,
          turnTables: lossesChoice !== 'none' && turnTables,
          reviews: includeReviews,
          deckList: includeDeckList,
          combat: includeCombat,
        },
        fileBase,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not make the PDF. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="coach-form coach-form-split">
        {fixedDeck ? null : (
          <div className="coach-field coach-deck">
            <span className="coach-field-label" aria-hidden="true">
              Deck
            </span>
            <DeckSelect
              value={deck || undefined}
              decks={deckOptions}
              onChange={(name) => setDeck(name ?? '')}
              label={`Deck: ${deck || 'All decks'}`}
              searchLabel="Search decks"
              disabled={busy}
              floating
            />
          </div>
        )}

        <div className="coach-field">
          <span className="coach-field-label" id={`${ids}-which`}>
            Which games
          </span>
          <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-which`}>
            {MODES.map((item) => (
              <button key={item.value} type="button" aria-pressed={mode === item.value} disabled={busy} onClick={() => pickMode(item.value)}>
                {item.label}
              </button>
            ))}
          </div>
          {byPeriod ? (
            <div className="coach-nested">
              <div className="opponents-section-switch coach-segments" role="group" aria-label="Period">
                {PERIODS.map((item) => (
                  <button key={String(item.value)} type="button" aria-pressed={period === item.value} disabled={busy} onClick={() => pickPeriod(item.value)}>
                    {item.label}
                  </button>
                ))}
              </div>
              {range ? (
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
            <div className="coach-nested">
              <div className="opponents-section-switch coach-segments" role="group" aria-label="How many">
                {NEWEST.map((value) => (
                  <button key={value} type="button" aria-pressed={newest === value} disabled={busy} onClick={() => setNewest(value)}>
                    {value} games
                  </button>
                ))}
              </div>
              <p className="coach-fine">Your newest games of all time, whatever their result.</p>
            </div>
          )}
          <p className="coach-summary" role="status">
            {periodLine}
          </p>
        </div>

        <fieldset className="coach-field coach-checks coach-include" disabled={busy}>
          <legend className="coach-field-label">Include</legend>
          <label className="coach-check">
            <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
            <span>
              Summary and matchups
              <small>Record, play and draw, mana, what stands out, most-faced decks</small>
            </span>
          </label>
          {deckListAvailable ? (
            <label className="coach-check">
              <input type="checkbox" checked={withDeckList} onChange={(event) => setWithDeckList(event.target.checked)} />
              <span>
                Deck list
                <small>The cards in the deck, by type</small>
              </span>
            </label>
          ) : null}
          {combatAvailable ? (
            <label className="coach-check">
              <input type="checkbox" checked={withCombat} onChange={(event) => setWithCombat(event.target.checked)} />
              <span>
                Combat &amp; Resources
                <small>Per-game averages, you and your opponent</small>
              </span>
            </label>
          ) : null}
          <label className="coach-check">
            <input type="checkbox" checked={listGames} onChange={(event) => setListGames(event.target.checked)} />
            <span>
              {words.title}, with your notes and reasons
              <small>
                {data ? `All ${gameCount}, or only the ${notedCount} with notes` : `Every ${words.one}, or only those with notes`}
              </small>
            </span>
          </label>
          {listGames ? (
            <div className="coach-nested">
              <div className="opponents-section-switch coach-segments" role="group" aria-label="Which games to list">
                {RESULTS.map((item) => (
                  <button key={item.value} type="button" aria-pressed={results === item.value} onClick={() => setResults(item.value)}>
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="coach-sub" role="radiogroup" aria-label={`Which ${words.many}`}>
                <label>
                  <input type="radio" name={`${ids}-losses`} checked={!onlyNoted} onChange={() => setOnlyNoted(false)} />
                  All {words.many}
                </label>
                <label>
                  <input type="radio" name={`${ids}-losses`} checked={onlyNoted} onChange={() => setOnlyNoted(true)} />
                  Only those with notes
                </label>
              </div>
              <label className="coach-check">
                <input type="checkbox" checked={turnTables} onChange={(event) => setTurnTables(event.target.checked)} />
                <span>
                  Each {words.one}&apos;s turn-by-turn table
                  <small>{listed ? `Adds about 1 page per ${words.one} (${listed})` : `Adds about 1 page per ${words.one}`}</small>
                </span>
              </label>
            </div>
          ) : null}
          {lossReviewsAvailable > 0 || winReviewsAvailable > 0 || lossesReviewAvailable ? (
            <label className="coach-check">
              <input type="checkbox" checked={withReviews} onChange={(event) => setWithReviews(event.target.checked)} />
              <span>
                Saved AI Coach answers
                <small>{savedOpinionsText(lossReviewsAvailable, winReviewsAvailable, lossesReviewAvailable)}</small>
              </span>
            </label>
          ) : null}
        </fieldset>

        <fieldset className="coach-field coach-checks" disabled={busy}>
          <legend className="coach-field-label">Privacy</legend>
          <label className="coach-check">
            <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
            <span>
              Hide opponents&apos; names
              <small>Also taken out of your notes</small>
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
          disabled={busy || !ready || nothingIncluded}
          aria-busy={busy}
          onClick={() => void download()}
        >
          {busy ? <span className="coach-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
          {busy ? 'Preparing PDF…' : 'Download PDF'}
        </button>
        <span className="coach-fine">
          {nothingIncluded ? 'Choose something to include.' : `Saved as ${fileBase}.pdf · made on this computer`}
        </span>
        {error ? (
          <p className="coach-warn" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}

export function CoachReportDialog({
  decks,
  start = {},
  onClose,
  returnFocus,
}: {
  /** The decks the picker offers (with "All decks" first). */
  decks: string[];
  /** The page's filters the dialog starts from. */
  start?: CoachDialogStart;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <DeckModal title="Deck Report" busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal coach-modal-wide">
      <CoachReportForm decks={decks} start={start} onBusyChange={setBusy} />
    </DeckModal>
  );
}
