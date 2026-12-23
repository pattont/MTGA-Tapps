/** Game sharing stays local until the player opens a destination. */
import { Download } from 'lucide-react';
import { use, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ReplayUnavailableError, fetchReplay, type AiSavedReview, type GameDetail, type GameShare } from '../api';
import { fetchGameReviews } from '../ai/aiApi';
import { DeckModal } from '../components/DeckModal';
import { FeatureSwitch } from '../components/FeatureSwitch';
import { outcomeTone } from '../format';
import { readPalette } from '../palette';
import { replayState } from '../replayAvailability';
import { replayRouteHash } from '../routes';
import { loadPrefs } from '../replay/prefs';
import { gameFileBase } from './fileName';
import { matchChoiceOf, matchFileBase, matchResultText } from './matchReport';
import type { ReportPalette } from './pdf/theme';
import { downloadGameReport, type GameReportOptions } from './pdfLoader';
import {
  SharePdfPreview,
  type PdfPreviewFacts,
  type PdfPreviewLife,
  type PdfPreviewMatch,
  type PdfPreviewReview,
} from './SharePdfPreview';
import { fileFactsOf, handCardKind, mentionsName, shareGameFromDetail, turnFacts } from './shareGame';
import { shareTabs, SHARE_LABELS } from './sharePrefs';
import { ShareTabs, YouTubeGlyph } from './ShareTabs';
import { usePostDrafts } from './usePostDrafts';
import { ShareVideoBlock, type ShareVideo } from './ShareVideoBlock';
import {
  YOUTUBE_DESCRIPTION_LIMIT,
  YOUTUBE_TITLE_LIMIT,
  shareSummary,
  suggestions,
  youtubeDescription,
  youtubeTitle,
} from './templates';
import { videoLengths } from './videoLengths';
import { useCopied } from './useCopied';
import { CopyButton, Counter, FieldWarning, PostField } from './PostField';
import { YOUTUBE_UPLOAD_URL } from './xPost';
import { ReportPaletteBubble } from './ReportPaletteBubble';
import './share.css';

/** What the PDF holds: this game, or every recorded game of its best-of-three match. */
type Scope = 'game' | 'match';
const SCOPES: readonly Scope[] = ['game', 'match'];

/** How long the dialog waits for the game's saved AI Coach answer before the report goes without it. */
const REVIEW_READ_TIMEOUT_MS = 4000;

/**
 * The game's newest saved AI Coach answer (one local read: never a request to
 * an AI provider), or null. Any failure counts as none: the route answers 403
 * while Settings → AI or Game review is off, 404 from a tracker without it.
 */
interface MatchReviews {
  reviews: Record<string, AiSavedReview>;
  coach: AiSavedReview | null;
}

function readSavedReview(gameId: string, kind: 'match' | 'game' = 'game'): { promise: Promise<AiSavedReview | null>; cancel: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REVIEW_READ_TIMEOUT_MS);
  const promise = (kind === 'match' ? fetchGameReviews(gameId, controller.signal, kind) : fetchGameReviews(gameId, controller.signal))
    .then((body) => {
      const review = Array.isArray(body?.reviews) ? body.reviews[0] : undefined;
      if (!review || review.kind !== kind) return null;
      const usable = review.status === 'structured' ? Boolean(review.reply) : Boolean(String(review.text ?? '').trim());
      return usable ? review : null;
    })
    .catch(() => null)
    .finally(() => window.clearTimeout(timer));
  return { promise, cancel: () => controller.abort() };
}

const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** "gpt-6-luna, 1 Dec 2026". */
function reviewByline(review: AiSavedReview): string {
  const made = new Date(review.created_at);
  return Number.isNaN(made.getTime()) ? review.model : `${review.model}, ${DAY_YEAR.format(made)}`;
}

/** What the PDF tab's drawing needs to know of the review: its shape, never its words. */
function previewOf(review: AiSavedReview): PdfPreviewReview {
  const reply = review.status === 'structured' ? review.reply : null;
  return {
    plain: !reply,
    question: Boolean(review.question),
    moments: (reply?.moments ?? []).map((moment) => ({ turn: moment.turn, assessment: moment.assessment })),
    takeaways: reply?.takeaways.length ?? 0,
  };
}

export default function ShareDialog({
  detail,
  share,
  returnHash,
  returnFocus,
  onClose,
  onReady,
}: {
  detail: GameDetail;
  /** Called once the dialog is on screen (the page's Share button stops showing it is busy). */
  onReady?: () => void;
  /**
   * The game's share extras (`/api/game/share`), started when Share was
   * clicked; null when they could not be read. The dialog waits for them
   * (inside the page's Suspense) so its text starts from the reason as
   * stored, as the report says it.
   */
  share: Promise<GameShare | null>;
  /** The game page's address, for the replay's back link. */
  returnHash: string;
  returnFocus: HTMLElement | null;
  onClose: () => void;
}) {
  const stored = use(share);
  // Read once: the page refreshes its payload while the dialog is open. The
  // game page merges older "conceded/disconnected" reasons into "conceded";
  // shared text says the reason as stored, like the report.
  const [game] = useState(() => {
    const base = shareGameFromDetail(detail);
    return stored ? { ...base, outcomeReason: stored.outcome_reason?.trim() || null } : base;
  });
  const [extras] = useState(() => {
    const turnsOf = turnFacts(detail);
    return {
    turnsOf,
    fileFacts: fileFactsOf(detail),
    pdf: {
      life: (detail.life_curve ?? [])
        .filter((point) => point.turn_number !== null)
        .map((point): PdfPreviewLife => ({ turn: point.turn_number ?? 0, you: point.player_life, them: point.opponent_life })),
      hand: [...(detail.opening_hand ?? [])]
        .sort((a, b) => a.hand_position - b.hand_position)
        .map((card) => handCardKind(card.type_category)),
      // The report leaves out a turn table that runs past the game's turns (another game's events).
      hasTurns: (detail.timeline ?? []).length > 0 && !turnsOf.logRunsPast,
      turnRows: turnsOf.agree ? turnsOf.turns : turnsOf.logTurn,
      logStopsAt: turnsOf.logStopsEarly ? turnsOf.logTurn : null,
      logRunsPast: turnsOf.logRunsPast,
      hasDraws: (detail.draw_quality?.total_draws ?? 0) > 0,
    } satisfies PdfPreviewFacts,
    replayUnavailable: replayState(detail.game.replay) === 'unavailable' ? (detail.game.replay?.reason ?? null) : undefined,
    // This game | Whole match: offered only for a Bo3 game with two or more recorded games.
    match: matchChoiceOf(detail),
    };
  });
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  const [tabs] = useState(() => shareTabs('game'));
  const [tab, setTab] = useState(tabs[0]);
  const [hideName, setHideName] = useState(true);
  const summary = useMemo(() => shareSummary(game, hideName), [game, hideName]);

  const list = useMemo(() => suggestions(game, hideName), [game, hideName]);
  const { post, hideName: clearIdentifyingEdits } = usePostDrafts(tab, list);

  // YouTube
  const [ytTitle, setYtTitle] = useState(() => youtubeTitle(game, true));
  const [ytDesc, setYtDesc] = useState(() => youtubeDescription(game, true));
  const ytTitleRef = useRef<HTMLInputElement>(null);
  const ytDescRef = useRef<HTMLTextAreaElement>(null);
  const [copied, copy] = useCopied();

  // PDF
  const [pdfTheme, setPdfTheme] = useState<'light' | 'dark'>('dark');
  // Colors start from the dashboard's palette each time the dialog opens; never remembered.
  const [pdfColors, setPdfColors] = useState<ReportPalette>(() => readPalette());
  // The saved AI Coach answer, read as the dialog opens; its switch is on every time the dialog opens.
  const [review, setReview] = useState<{ done: boolean; review: AiSavedReview | null }>({ done: false, review: null });
  const reviewRead = useRef<Promise<AiSavedReview | null>>(Promise.resolve(null));
  const [withReview, setWithReview] = useState(true);
  useEffect(() => {
    let live = true;
    const read = readSavedReview(game.gameId);
    reviewRead.current = read.promise;
    read.promise.then((found) => {
      if (live) setReview({ done: true, review: found });
    });
    return () => {
      live = false;
      read.cancel();
    };
  }, [game.gameId]);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const mounted = useRef(true);
  const cancelReads = useRef<Array<() => void>>([]);
  const matchReviewsRead = useRef<Promise<MatchReviews> | null>(null);
  useEffect(() => {
    mounted.current = true;
    // The same array the reads push their cancels onto.
    const cancels = cancelReads.current;
    return () => {
      mounted.current = false;
      matchReviewsRead.current = null;
      for (const cancel of cancels.splice(0)) cancel();
    };
  }, []);

  const [scope, setScope] = useState<Scope>(extras.match ? 'match' : 'game');
  const wholeMatch = scope === 'match' && extras.match !== null;
  const scopeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const numberOf = (gameId: string) => {
    const games = extras.match?.games ?? [];
    const index = games.findIndex((row) => row.game_id === gameId);
    return games[index]?.game_number ?? index + 1;
  };
  // Read the other games' saved answers once, only when the match PDF is shown.
  const [withMatchReview, setWithMatchReview] = useState(true);
  const [matchReviews, setMatchReviews] = useState<MatchReviews & { done: boolean }>({ done: false, reviews: {}, coach: null });
  const readMatchReviews = useCallback(() => {
    if (matchReviewsRead.current) return matchReviewsRead.current;
    const others = (extras.match?.games ?? []).map((row) => row.game_id).filter((id) => id !== game.gameId);
    const reads = [readSavedReview(game.gameId, 'match'), ...others.map((id) => readSavedReview(id))];
    cancelReads.current.push(...reads.map((read) => read.cancel));
    const all = Promise.all(reads.map((read) => read.promise)).then(([coach, ...found]) => {
      const reviews: Record<string, AiSavedReview> = {};
      found.forEach((saved, index) => {
        if (saved) reviews[others[index]] = saved;
      });
      return { reviews, coach };
    });
    matchReviewsRead.current = all;
    all.then((reviews) => {
      if (matchReviewsRead.current === all) setMatchReviews({ done: true, ...reviews });
    });
    return all;
  }, [extras.match, game.gameId]);
  useEffect(() => {
    if (tab === 'pdf' && wholeMatch) readMatchReviews();
  }, [tab, wholeMatch, readMatchReviews]);

  function chooseScope(next: Scope, focus = false) {
    setScope(next);
    if (focus) scopeRefs.current[SCOPES.indexOf(next)]?.focus();
  }
  function onScopeKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    chooseScope(scope === 'game' ? 'match' : 'game', true);
  }
  // Which games' saved answers the file would print: this game's, and in Whole match the others' too.
  const savedFor = [
    ...(review.review ? [game.gameId] : []),
    ...(wholeMatch ? Object.keys(matchReviews.reviews) : []),
  ].sort((a, b) => numberOf(a) - numberOf(b));
  const reviewIncluded = savedFor.length > 0 && withReview;

  // The video's length: the replay is fetched once a video tab is open.
  const [pacing] = useState(() => loadPrefs().pacing);
  const [video, setVideo] = useState<ShareVideo>(() =>
    extras.replayUnavailable !== undefined ? { status: 'none', reason: extras.replayUnavailable } : { status: 'loading' },
  );
  // Clip tabs open the picker directly. Only the full video tabs need a length estimate.
  const fetchVideo = (tab === 'x' || tab === 'youtube') && video.status === 'loading';
  useEffect(() => {
    if (!fetchVideo) return;
    // Cancel a pending read when leaving the full video tabs.
    const controller = new AbortController();
    fetchReplay(game.gameId, controller.signal).then(
      (stream) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(stream?.events) || !stream.events.length) {
          setVideo({ status: 'none', reason: null });
          return;
        }
        setVideo({ status: 'ready', lengths: videoLengths(stream.events, pacing) });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ReplayUnavailableError) setVideo({ status: 'none', reason: error.reason });
        else setVideo({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => controller.abort();
  }, [fetchVideo, game.gameId, pacing]);
  // One base name for the video and the report; the export it opens is handed the same base and the switch.
  const fileBase = gameFileBase(extras.fileFacts, hideName);
  const fileName = `${fileBase}.mp4`;
  const pdfFileName = `${wholeMatch ? matchFileBase(fileBase) : fileBase}.pdf`;
  const exportHref = (speed: 1 | 2 | 4, exportClip = false) =>
    replayRouteHash(game.gameId, { exportSpeed: speed, exportClip, exportHide: hideName, exportName: fileBase, returnHash });
  const pacingLabel = pacing === 'realtime' ? 'real time' : 'paced';

  function onHideName(next: boolean) {
    setHideName(next);
    if (next) clearIdentifyingEdits((text) => mentionsName(text, game.opponentName));
    // A title or description you haven't changed follows the switch; one that names them goes back to ours.
    const leaks = (value: string) => next && mentionsName(value, game.opponentName);
    if (ytTitle === youtubeTitle(game, hideName) || leaks(ytTitle)) setYtTitle(youtubeTitle(game, next));
    if (ytDesc === youtubeDescription(game, hideName) || leaks(ytDesc)) setYtDesc(youtubeDescription(game, next));
  }

  function downloadPdf() {
    setPdfBusy(true);
    setPdfError(null);
    const base = { theme: pdfTheme, palette: pdfColors, hideOpponentName: hideName };
    const withIt = withReview;
    // Unticked, or with no saved review, the report is made exactly as it was before the AI Coach.
    const make = (found: AiSavedReview | null) => downloadGameReport(game.gameId, found && withIt ? { ...base, review: found } : base);
    // The whole match: every game's saved answer while the switch is on.
    const makeMatch = (found: AiSavedReview | null, {reviews: others, coach}: MatchReviews) => {
      const options: GameReportOptions = { ...base, wholeMatch: true };
      if (withIt && found) options.review = found;
      if (withMatchReview && coach) options.matchReview = coach;
      if (withIt && Object.keys(others).length) options.otherReviews = others;
      return downloadGameReport(game.gameId, options);
    };
    // Clicked before a read came back: wait for it (each gives up after REVIEW_READ_TIMEOUT_MS).
    const made = !wholeMatch
      ? review.done
        ? make(review.review)
        : reviewRead.current.then(make)
      : review.done && matchReviews.done
        ? makeMatch(review.review, matchReviews)
        : Promise.all([reviewRead.current, readMatchReviews()]).then(([found, others]) => makeMatch(found, others));
    made.then(
      () => {
        if (mounted.current) setPdfBusy(false);
      },
      (error: unknown) => {
        if (!mounted.current) return;
        setPdfBusy(false);
        setPdfError(error instanceof Error ? error.message : String(error));
      },
    );
  }

  const matchPreview: PdfPreviewMatch | null =
    wholeMatch && extras.match
      ? {
          coach: !!matchReviews.coach && withMatchReview,
          games: extras.match.games.map((row, index) => ({
            number: row.game_number ?? index + 1,
            outcome: row.outcome,
            current: row.game_id === game.gameId,
            review: reviewIncluded && savedFor.includes(row.game_id),
            turns: row.game_id === game.gameId ? extras.pdf.hasTurns : true,
          })),
          result: matchResultText(
            extras.match.games.map((row) => row.outcome),
            stored?.match_result,
          ),
        }
      : null;
  const reviewNumbers = savedFor.map(numberOf);
  const reviewLine = !withReview
    ? 'Left out of the PDF'
    : !wholeMatch && review.review
      ? `The answer saved for this game (${reviewByline(review.review)}), on its own page after page 1`
      : reviewNumbers.length === 1
        ? `The answer saved for game ${reviewNumbers[0]}, on its own page after that game's page 1`
        : `The answers saved for games ${reviewNumbers.slice(0, -1).join(', ')} and ${reviewNumbers[reviewNumbers.length - 1]}, each on its own page after that game's page 1`;

  const ytTitleCount = Array.from(ytTitle).length;
  // YouTube counts a description in UTF-8 bytes.
  const ytDescCount = new TextEncoder().encode(ytDesc).length;
  const ytTitleWarning = /[<>]/.test(ytTitle)
    ? "YouTube doesn't allow < or > in a title."
    : ytTitleCount > YOUTUBE_TITLE_LIMIT
      ? `YouTube titles stop at ${YOUTUBE_TITLE_LIMIT} characters.`
      : '';
  const ytDescWarning = /[<>]/.test(ytDesc)
    ? "YouTube doesn't allow < or > in a description."
    : ytDescCount > YOUTUBE_DESCRIPTION_LIMIT
      ? `YouTube descriptions stop at ${YOUTUBE_DESCRIPTION_LIMIT.toLocaleString('en-US')} bytes (accents, emoji and other scripts take more than one).`
      : '';

  const privacyNote = hideName
    ? 'Applies to all sharing options'
    : `${game.opponentName ? `“${game.opponentName}”` : 'Their name'} may appear in shared text and files`;

  const subtitle: ReactNode = (
    <p className="share-summary">
      <span className={`share-result share-result-${outcomeTone(game.outcome)}`}>{summary.result}</span>
      <span className="share-sep" aria-hidden="true">·</span>
      <span>{summary.decks}</span>
      {summary.format ? (
        <>
          <span className="share-sep" aria-hidden="true">·</span>
          <span>{summary.format}</span>
        </>
      ) : null}
      {summary.turns ? (
        <>
          <span className="share-sep" aria-hidden="true">·</span>
          <span>{summary.turns}</span>
        </>
      ) : null}
    </p>
  );

  return (
    <DeckModal title="Share this game" subtitle={subtitle} busy={false} onClose={onClose} returnFocus={returnFocus} className="share-modal">
      <ShareTabs prefix="share" tabs={tabs} tab={tab} onChange={setTab} busy={pdfBusy} />

      <div className="share-privacy">
        <div className="share-privacy-text">
          <b id="share-hide-name-label">Hide opponent&apos;s name</b>
          <small>{privacyNote}</small>
        </div>
        <FeatureSwitch
          label="Hide opponent's name"
          labelledBy="share-hide-name-label"
          checked={hideName}
          busy={pdfBusy}
          onChange={onHideName}
        />
      </div>

      <div className="share-panels">
        <section className="share-panel share-panel-fill" id="share-panel-post" role="tabpanel"
          aria-labelledby={post ? `share-tab-${tab}` : undefined} hidden={!post}>
          {post && <>
            <ShareVideoBlock mode={post.id} video={video} fileName={fileName} pacingLabel={pacingLabel} exportHref={exportHref}>
              {post.id === 'x' ? (
                <div className="share-link-field">
                  <label htmlFor="share-youtube-link">{tabs.includes('youtube') ? 'YouTube link' : 'Video link'}</label>
                  <input
                    id="share-youtube-link"
                    className="share-input"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    placeholder="Optional · adds it to the post"
                    title="X counts any link as 23 characters"
                    value={post.linkInput}
                    onChange={(event) => post.onLink(event.target.value)}
                  />
                </div>
              ) : (
                <p className="share-video-note">
                  {post.id === 'instagram'
                    ? 'Copy the caption, then choose Create → Post on Instagram and add your video.'
                    : `Open ${SHARE_LABELS[post.id]} with your text ready. Attach the MP4 there before posting.`}
                </p>
              )}
            </ShareVideoBlock>
            <PostField key={post.id} {...post} />
          </>}
        </section>

        {tabs.includes('youtube') && (
          <section className="share-panel share-panel-fill" id="share-panel-youtube" role="tabpanel" aria-labelledby="share-tab-youtube" hidden={tab !== 'youtube'}>
            <ShareVideoBlock mode="youtube" video={video} fileName={fileName} pacingLabel={pacingLabel} exportHref={exportHref} />
            <div>
              <div className="share-field-head">
                <label htmlFor="share-yt-title">Title</label>
                <span className="share-field-right">
                  <Counter count={ytTitleCount} limit={YOUTUBE_TITLE_LIMIT} />
                  <CopyButton small copied={copied === 'title'} label="Copy" onClick={() => copy('title', ytTitle, ytTitleRef.current)} />
                </span>
              </div>
              <input
                ref={ytTitleRef}
                id="share-yt-title"
                className="share-input"
                type="text"
                autoComplete="off"
                value={ytTitle}
                aria-describedby={ytTitleWarning ? 'share-yt-title-warn' : undefined}
                onChange={(event) => setYtTitle(event.target.value)}
              />
              <FieldWarning id="share-yt-title-warn" text={ytTitleWarning} />
            </div>
            <div className="share-grow">
              <div className="share-field-head">
                <label htmlFor="share-yt-desc">Description</label>
                <span className="share-field-right">
                  <Counter count={ytDescCount} limit={YOUTUBE_DESCRIPTION_LIMIT} />
                  <CopyButton small copied={copied === 'desc'} label="Copy" onClick={() => copy('desc', ytDesc, ytDescRef.current)} />
                </span>
              </div>
              <textarea
                ref={ytDescRef}
                id="share-yt-desc"
                className="share-area share-yt-desc"
                value={ytDesc}
                aria-describedby={ytDescWarning ? 'share-yt-desc-warn' : undefined}
                onChange={(event) => setYtDesc(event.target.value)}
              />
              <FieldWarning id="share-yt-desc-warn" text={ytDescWarning} />
            </div>
            <div className="share-go">
              <p>
                <strong>YouTube opens in a new tab.</strong> Upload your video, then paste the title and description.
              </p>
              <a className="share-open-youtube" href={YOUTUBE_UPLOAD_URL} target="_blank" rel="noopener noreferrer">
                <YouTubeGlyph play="currentColor" />
                <span>Open YouTube</span>
              </a>
            </div>
          </section>
        )}

        <section className="share-panel share-panel-fill" id="share-panel-pdf" role="tabpanel" aria-labelledby="share-tab-pdf" hidden={tab !== 'pdf'}>
          {extras.match ? (
            <div className="share-pdf-scope">
              <div className="share-pdf-scope-text">
                <b id="share-pdf-scope-label">Best-of-3 match</b>
                <small>Saved as {pdfFileName}</small>
              </div>
              <div
                className="opponents-section-switch share-pdf-scope-switch"
                role="radiogroup"
                aria-labelledby="share-pdf-scope-label"
                onKeyDown={onScopeKey}
              >
                {SCOPES.map((value, index) => (
                  <button
                    key={value}
                    ref={(node) => {
                      scopeRefs.current[index] = node;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={scope === value}
                    tabIndex={scope === value ? 0 : -1}
                    disabled={pdfBusy}
                    onClick={() => chooseScope(value)}
                  >
                    {value === 'game' ? 'This game' : 'Whole match'}{' '}
                    <small>{value === 'game' ? extras.match?.gameText : extras.match?.gamesText}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="share-pdf-row">
            {wholeMatch ? (
              <p>
                A summary of the match, then each of its {extras.match?.games.length} games in order: the result and both
                decks, opening hand, life by turn, the game&apos;s numbers, draw status and notes
                {reviewIncluded ? ', the AI Coach answers saved for them' : ''}, then every turn.
              </p>
            ) : (
              <p>
                The result and both decks, opening hand, life by turn, the game&apos;s numbers and draw status
                {game.note ? ' and your notes' : ''}
                {reviewIncluded ? ', the AI Coach answer saved for this game' : ''}
                {extras.pdf.hasTurns ? ', then every turn of the game.' : '.'}
              </p>
            )}
            <div className="opponents-section-switch share-pdf-theme" role="group" aria-label="PDF theme">
              {(['light', 'dark'] as const).map((theme) => (
                <button key={theme} type="button" aria-pressed={pdfTheme === theme} disabled={pdfBusy} onClick={() => setPdfTheme(theme)}>
                  {theme === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
            <div className="opponents-section-switch share-pdf-theme" role="group" aria-label="PDF colors">
              {(['standard', 'colorblind'] as const).map((colors) => (
                <button key={colors} type="button" aria-pressed={pdfColors === colors} disabled={pdfBusy} onClick={() => setPdfColors(colors)}>
                  {colors === 'standard' ? 'Standard' : 'Colorblind'}
                </button>
              ))}
            </div>
          </div>
          {wholeMatch && matchReviews.coach && (
            <div className="share-pdf-opinion">
              <div className="share-pdf-opinion-text">
                <b id="share-match-review-label">AI Coach · Match review</b>
                <small>{withMatchReview ? reviewByline(matchReviews.coach) : 'Left out of the PDF'}</small>
              </div>
              <FeatureSwitch label="Match review" labelledBy="share-match-review-label" checked={withMatchReview} busy={pdfBusy} onChange={setWithMatchReview} />
            </div>
          )}
          {savedFor.length ? (
            <div className="share-pdf-opinion">
              <div className="share-pdf-opinion-text">
                <span className="share-pdf-opinion-title">
                  <b id="share-review-label">AI Coach</b>
                </span>
                <small>{reviewLine}</small>
              </div>
              <FeatureSwitch label="AI Coach" labelledBy="share-review-label" checked={withReview} busy={pdfBusy} onChange={setWithReview} />
            </div>
          ) : null}
          <div className="share-grow share-pdf-preview">
            <SharePdfPreview
              theme={pdfTheme}
              colors={pdfColors}
              game={game}
              facts={extras.pdf}
              hideName={hideName}
              review={reviewIncluded && review.review ? previewOf(review.review) : null}
              match={matchPreview}
            />
          </div>
          {pdfError ? (
            <p className="share-warn" role="alert">
              {pdfError}
            </p>
          ) : null}
          <div className="share-pdf-row">
            <ReportPaletteBubble look={pdfTheme} />
            <button type="button" className="deck-export-button share-pdf-download" disabled={pdfBusy} aria-busy={pdfBusy} onClick={downloadPdf}>
              {pdfBusy ? <span className="share-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
              {pdfBusy ? 'Preparing PDF…' : 'Download PDF'}
            </button>
          </div>
        </section>
      </div>
    </DeckModal>
  );
}
