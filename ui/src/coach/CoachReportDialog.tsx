/**
 * The deck report dialog (deck page and All Games): a deck and a period,
 * what to include, the privacy choices and the look, then Download PDF.
 *
 * Hide opponents' names is on every time the dialog opens and is never
 * remembered; nothing else is remembered either. The data is read from
 * `/api/coach-report` as the choices change (names hidden by the server, so
 * they are never in the page), and the PDF is made in the browser.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { DeckModal } from '../components/DeckModal';
import { coachFileBase } from '../share/fileName';
import { fetchCoachReport, type CoachReportData } from './coachApi';
import { downloadCoachReport } from './coachPdfLoader';
import { periodText, type LossesChoice } from './pdf/model';
import './coach.css';

export type CoachPeriod = 7 | 30 | 90 | 'all' | 'range';

const PERIODS: Array<{ value: CoachPeriod; label: string }> = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
  { value: 'range', label: 'From–To' },
];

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

/** What the saved AI Coach answers box holds: game reviews of losses in view, the deck's losses review, or both. */
function savedOpinionsText(games: number, losses: boolean): string {
  const gamesText = games === 1 ? 'One loss has one' : `${games} losses have one`;
  if (games > 0 && losses) return `${gamesText}, and your losses review. Each is marked as an AI opinion in the report`;
  if (losses) return 'Your losses review. Marked as an AI opinion in the report';
  return games === 1 ? 'One loss has one. Marked as an AI opinion in the report' : `${gamesText}. Each is marked as an AI opinion in the report`;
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
  const ids = useId().replace(/:/gu, '');
  const [deck, setDeck] = useState<string>(start.deck ?? '');
  const [period, setPeriod] = useState<CoachPeriod>(() => startPeriod(start));
  const [since, setSince] = useState(start.since ?? '');
  const [until, setUntil] = useState(start.until ?? '');
  const [summary, setSummary] = useState(true);
  const [losses, setLosses] = useState(true);
  const [onlyNoted, setOnlyNoted] = useState(false);
  const [turnTables, setTurnTables] = useState(false);
  // Saved AI Coach answers: off until asked for, and offered only when there are some.
  const [withReviews, setWithReviews] = useState(false);
  // On every time the dialog opens: never read from or written to storage.
  const [hideNames, setHideNames] = useState(true);
  const [showNickname, setShowNickname] = useState(false);
  const [nickname, setNickname] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deckOptions = useMemo(() => {
    const names = [...new Set(decks.filter(Boolean))];
    if (start.deck && !names.includes(start.deck)) names.unshift(start.deck);
    return names;
  }, [decks, start.deck]);

  const range = period === 'range';
  const days = typeof period === 'number' ? period : null;
  const rangeSince = range && DATE.test(since) ? since : null;
  const rangeUntil = range && DATE.test(until) ? until : null;
  const format = start.format ?? null;

  const params = useMemo(
    () => ({ deck: deck || null, format, days, since: rangeSince, until: rangeUntil, hideNames, reviews: withReviews }),
    [deck, format, days, rangeSince, rangeUntil, hideNames, withReviews],
  );
  const key = JSON.stringify(params);

  useEffect(() => {
    const controller = new AbortController();
    fetchCoachReport(params, controller.signal)
      .then((data) => setAnswer({ key: JSON.stringify(params), data }))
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
  const lossCount = data?.loss_games.length ?? 0;
  const notedCount = data?.loss_games.filter((loss) => loss.note || loss.tags.length).length ?? 0;
  const lossesChoice: LossesChoice = !losses ? 'none' : onlyNoted ? 'notes' : 'all';
  const listed = lossesChoice === 'all' ? lossCount : lossesChoice === 'notes' ? notedCount : 0;
  const fileBase = coachFileBase({ deck: deck || null, until: rangeUntil ?? data?.period.last ?? null });
  // The last answer's count keeps the box in place while a new answer is read.
  const reviewsAvailable = answer && 'data' in answer ? (answer.data.reviews_available ?? 0) : 0;
  const lossesReviewAvailable = answer && 'data' in answer ? Boolean(answer.data.losses_review_available) : false;
  const includeReviews = withReviews && (reviewsAvailable > 0 || lossesReviewAvailable);
  const nothingIncluded = !summary && lossesChoice === 'none' && !includeReviews;
  const ready = Boolean(data?.games);

  const scope = deck ? 'Every game with this deck' : 'Every game';
  let periodLine: string;
  if (load.state === 'loading') periodLine = 'Reading your games…';
  else if (load.state === 'error') periodLine = load.message;
  else if (!data?.games) periodLine = 'No games in this period.';
  else {
    const span = periodText(data.period.first, data.period.last);
    periodLine = `${scope}: ${span} · ${data.games} game${data.games === 1 ? '' : 's'}, ${data.losses} loss${data.losses === 1 ? '' : 'es'}`;
  }

  async function download() {
    if (!data || !ready || nothingIncluded) return;
    setBusy(true);
    setError(null);
    try {
      await downloadCoachReport(data, {
        theme,
        hideNames,
        nickname: showNickname ? nickname : null,
        include: {
          summary,
          losses: lossesChoice,
          turnTables: lossesChoice !== 'none' && turnTables,
          reviews: includeReviews,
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
    <DeckModal title="Deck Report" busy={busy} onClose={onClose} returnFocus={returnFocus} className="coach-modal">
      <div className="coach-form">
        <div className="coach-field">
          <label htmlFor={`${ids}-deck`}>Deck</label>
          <select id={`${ids}-deck`} value={deck} disabled={busy} onChange={(event) => setDeck(event.target.value)}>
            <option value="">All decks</option>
            {deckOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="coach-field">
          <span className="coach-field-label" id={`${ids}-period`}>
            Period
          </span>
          <div className="opponents-section-switch coach-segments" role="group" aria-labelledby={`${ids}-period`}>
            {PERIODS.map((item) => (
              <button key={String(item.value)} type="button" aria-pressed={period === item.value} disabled={busy} onClick={() => setPeriod(item.value)}>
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
          <p className="coach-summary" role="status">
            {periodLine}
          </p>
        </div>

        <fieldset className="coach-field coach-checks" disabled={busy}>
          <legend className="coach-field-label">Include</legend>
          <label className="coach-check">
            <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
            <span>
              Summary and matchups
              <small>Record, play and draw, mana, what stands out, the most-faced decks</small>
            </span>
          </label>
          <label className="coach-check">
            <input type="checkbox" checked={losses} onChange={(event) => setLosses(event.target.checked)} />
            <span>
              Losses, with your notes and tags
              <small>
                {data ? `All ${lossCount}, or only the ${notedCount} with notes` : 'Every loss, or only those with notes'}
              </small>
            </span>
          </label>
          {losses ? (
            <div className="coach-nested">
              <div className="coach-sub" role="radiogroup" aria-label="Which losses">
                <label>
                  <input type="radio" name={`${ids}-losses`} checked={!onlyNoted} onChange={() => setOnlyNoted(false)} />
                  All losses
                </label>
                <label>
                  <input type="radio" name={`${ids}-losses`} checked={onlyNoted} onChange={() => setOnlyNoted(true)} />
                  Only those with notes
                </label>
              </div>
              <label className="coach-check">
                <input type="checkbox" checked={turnTables} onChange={(event) => setTurnTables(event.target.checked)} />
                <span>
                  Each loss&apos;s turn-by-turn table
                  <small>{listed ? `Adds about 1 page per loss (${listed})` : 'Adds about 1 page per loss'}</small>
                </span>
              </label>
            </div>
          ) : null}
          {reviewsAvailable > 0 || lossesReviewAvailable ? (
            <label className="coach-check">
              <input type="checkbox" checked={withReviews} onChange={(event) => setWithReviews(event.target.checked)} />
              <span>
                Saved AI Coach answers
                <small>{savedOpinionsText(reviewsAvailable, lossesReviewAvailable)}</small>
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
          <div className="coach-check coach-nickname">
            <input
              id={`${ids}-nick-on`}
              type="checkbox"
              checked={showNickname}
              onChange={(event) => setShowNickname(event.target.checked)}
            />
            <label htmlFor={`${ids}-nick-on`}>Show my name as</label>
            <input
              type="text"
              aria-label="Your name in the report"
              placeholder="optional nickname"
              maxLength={40}
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value);
                setShowNickname(event.target.value.trim() !== '');
              }}
            />
          </div>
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
    </DeckModal>
  );
}
