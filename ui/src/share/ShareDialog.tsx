/**
 * "Share this game": a post for X, a title and description for YouTube, and
 * the PDF report, each from the game's own data. Nothing is sent anywhere:
 * the links open X's composer and YouTube's upload page for you to finish.
 * Lazy-loaded by the game page, so none of this is in the main bundle.
 */
import { Check, Copy, Download, FileText } from 'lucide-react';
import { use, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ReplayUnavailableError, fetchReplay, type AiSavedReview, type GameDetail, type GameShare } from '../api';
import { fetchGameReviews } from '../ai/aiApi';
import { DeckModal } from '../components/DeckModal';
import { FeatureSwitch } from '../components/FeatureSwitch';
import { outcomeTone } from '../format';
import { replayState } from '../replayAvailability';
import { replayRouteHash } from '../routes';
import { loadPrefs } from '../replay/prefs';
import { gameFileBase } from './fileName';
import { matchChoiceOf, matchFileBase, matchResultText } from './matchReport';
import { downloadGameReport, type GameReportOptions } from './pdfLoader';
import {
  SharePdfPreview,
  type PdfPreviewFacts,
  type PdfPreviewLife,
  type PdfPreviewMatch,
  type PdfPreviewReview,
} from './SharePdfPreview';
import { fileFactsOf, handCardKind, mentionsName, shareGameFromDetail, turnFacts } from './shareGame';
import { loadSharePref, saveSharePref } from './sharePrefs';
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
import {
  X_POST_LIMIT,
  YOUTUBE_UPLOAD_URL,
  composePost,
  postCore,
  validLink,
  xIntentUrl,
  xLength,
  type PostOptions,
} from './xPost';
import './share.css';

type Tab = 'x' | 'youtube' | 'pdf';
const TABS: readonly Tab[] = ['x', 'youtube', 'pdf'];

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
function readSavedReview(gameId: string): { promise: Promise<AiSavedReview | null>; cancel: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REVIEW_READ_TIMEOUT_MS);
  const promise = fetchGameReviews(gameId, controller.signal)
    .then((body) => {
      const review = Array.isArray(body?.reviews) ? body.reviews[0] : undefined;
      if (!review || review.kind !== 'game') return null;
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

const X_PATH =
  'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z';

function XGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d={X_PATH} fill="currentColor" />
    </svg>
  );
}

function YouTubeGlyph({ play = 'var(--panel)' }: { play?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="currentColor" />
      <path d="m10 9 5 3-5 3z" fill={play} />
    </svg>
  );
}

/** A count against a limit, with X's ring when `ring` is set. */
function Counter({ count, limit, ring = false }: { count: number; limit: number; ring?: boolean }) {
  const over = count > limit;
  const warn = !over && count > limit - 20;
  const fmt = (n: number) => n.toLocaleString('en-US');
  return (
    <span className={['share-count', over ? 'is-over' : '', warn ? 'is-warn' : ''].filter(Boolean).join(' ')}>
      {ring ? (
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle className="share-count-track" cx="10" cy="10" r="8" fill="none" strokeWidth="2.5" />
          <circle
            className="share-count-ring"
            cx="10"
            cy="10"
            r="8"
            fill="none"
            strokeWidth="2.5"
            strokeDasharray="50.27"
            strokeDashoffset={50.27 * (1 - Math.min(1, count / limit))}
          />
        </svg>
      ) : null}
      <span>
        {fmt(count)} / {fmt(limit)}
      </span>
    </span>
  );
}

function useCopied(): [string | null, (key: string, text: string, field?: HTMLInputElement | HTMLTextAreaElement | null) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const copy = (key: string, text: string, field?: HTMLInputElement | HTMLTextAreaElement | null) => {
    const done = () => {
      setCopied(key);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(null), 1600);
    };
    const fallback = () => {
      if (!field) return;
      field.select();
      try {
        if (document.execCommand('copy')) done();
      } catch {
        // Nothing more to try: the text is selected for a manual copy.
      }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };
  return [copied, copy];
}

function CopyButton({ copied, label, onClick, small = false }: { copied: boolean; label: string; onClick: () => void; small?: boolean }) {
  return (
    <button type="button" className={['deck-neutral-button', 'share-copy', small ? 'share-copy-small' : '', copied ? 'is-copied' : ''].filter(Boolean).join(' ')} onClick={onClick}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}

function FieldWarning({ id, text }: { id: string; text: string }) {
  return text ? (
    <p className="share-warn" id={id} role="alert">
      {text}
    </p>
  ) : null;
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

  const [tab, setTab] = useState<Tab>('x');
  const [hideName, setHideName] = useState(true);
  const summary = useMemo(() => shareSummary(game, hideName), [game, hideName]);

  // X
  const [brandLine, setBrandLine] = useState(() => loadSharePref('brandLine'));
  const [hashtag, setHashtag] = useState(() => loadSharePref('hashtag'));
  const [link, setLink] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const list = useMemo(() => suggestions(game, hideName), [game, hideName]);
  const [pick, setPick] = useState(0);
  const options: PostOptions = { link, brandLine, hashtag };
  const [xText, setXText] = useState(() => composePost(suggestions(game, true)[0]?.text ?? '', options));
  const xTextRef = useRef<HTMLTextAreaElement>(null);
  const pickRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const xCount = xLength(xText);

  // YouTube
  const [ytTitle, setYtTitle] = useState(() => youtubeTitle(game, true));
  const [ytDesc, setYtDesc] = useState(() => youtubeDescription(game, true));
  const ytTitleRef = useRef<HTMLInputElement>(null);
  const ytDescRef = useRef<HTMLTextAreaElement>(null);
  const [copied, copy] = useCopied();

  // PDF
  const [pdfTheme, setPdfTheme] = useState<'light' | 'dark'>('dark');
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
  useEffect(() => {
    mounted.current = true;
    // The same array the reads push their cancels onto.
    const cancels = cancelReads.current;
    return () => {
      mounted.current = false;
      for (const cancel of cancels) cancel();
    };
  }, []);

  // This game | Whole match: This game every time the dialog opens.
  const [scope, setScope] = useState<Scope>('game');
  const wholeMatch = scope === 'match' && extras.match !== null;
  const scopeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const numberOf = (gameId: string) => {
    const games = extras.match?.games ?? [];
    const index = games.findIndex((row) => row.game_id === gameId);
    return games[index]?.game_number ?? index + 1;
  };
  // The other games' saved AI Coach answers, read once, when Whole match is first chosen.
  const [matchReviews, setMatchReviews] = useState<{ done: boolean; reviews: Record<string, AiSavedReview> }>({ done: false, reviews: {} });
  const matchReviewsRead = useRef<Promise<Record<string, AiSavedReview>> | null>(null);
  function readMatchReviews(): Promise<Record<string, AiSavedReview>> {
    if (matchReviewsRead.current) return matchReviewsRead.current;
    const others = (extras.match?.games ?? []).map((row) => row.game_id).filter((id) => id !== game.gameId);
    const reads = others.map((id) => readSavedReview(id));
    cancelReads.current.push(...reads.map((read) => read.cancel));
    const all = Promise.all(reads.map((read) => read.promise)).then((found) => {
      const reviews: Record<string, AiSavedReview> = {};
      found.forEach((saved, index) => {
        if (saved) reviews[others[index]] = saved;
      });
      return reviews;
    });
    matchReviewsRead.current = all;
    all.then((reviews) => {
      if (mounted.current) setMatchReviews({ done: true, reviews });
    });
    return all;
  }
  function chooseScope(next: Scope, focus = false) {
    if (next === 'match') readMatchReviews();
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
  const fetchVideo = tab !== 'pdf' && video.status === 'loading';
  useEffect(() => {
    if (!fetchVideo) return;
    // Left for the PDF tab (or closed) before it arrived: asked again on the next video tab.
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
  const exportHref = (speed: 1 | 2 | 4) =>
    replayRouteHash(game.gameId, { exportSpeed: speed, exportHide: hideName, exportName: fileBase, returnHash });
  const pacingLabel = pacing === 'realtime' ? 'real time' : 'paced';

  function selectTab(next: Tab, focus = false) {
    setTab(next);
    if (focus) document.getElementById(`share-tab-${next}`)?.focus();
  }

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.indexOf(tab);
    const next =
      event.key === 'ArrowRight'
        ? TABS[(i + 1) % TABS.length]
        : event.key === 'ArrowLeft'
          ? TABS[(i + TABS.length - 1) % TABS.length]
          : event.key === 'Home'
            ? TABS[0]
            : event.key === 'End'
              ? TABS[TABS.length - 1]
              : null;
    if (next) {
      event.preventDefault();
      selectTab(next, true);
    }
  }

  function choose(index: number, nextList = list, opts = options) {
    setPick(index);
    setXText(composePost(nextList[index]?.text ?? '', opts));
  }

  function onPickKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const next = (Math.max(0, pick) + step + list.length) % list.length;
    choose(next);
    pickRefs.current[next]?.focus();
  }

  function onXText(value: string) {
    setXText(value);
    if (pick >= 0 && postCore(value, link) !== list[pick]?.text) setPick(-1);
  }

  function setPostOption(name: 'brandLine' | 'hashtag', on: boolean) {
    const next = { ...options, [name]: on };
    if (name === 'brandLine') setBrandLine(on);
    else setHashtag(on);
    saveSharePref(name, on);
    setXText(composePost(postCore(xText, link), next));
  }

  function onLink(value: string) {
    setLinkInput(value);
    const next = validLink(value);
    if (next === link) return;
    const core = postCore(xText, link);
    setLink(next);
    setXText(composePost(core, { ...options, link: next }));
  }

  function onHideName(next: boolean) {
    setHideName(next);
    const nextList = suggestions(game, next);
    const core = postCore(xText, link);
    const untouched = pick >= 0 && core === list[pick]?.text;
    if (untouched) choose(pick, nextList);
    else if (next && mentionsName(core, game.opponentName)) choose(0, nextList);
    // A title or description you haven't changed follows the switch; one that names them goes back to ours.
    const leaks = (value: string) => next && mentionsName(value, game.opponentName);
    if (ytTitle === youtubeTitle(game, hideName) || leaks(ytTitle)) setYtTitle(youtubeTitle(game, next));
    if (ytDesc === youtubeDescription(game, hideName) || leaks(ytDesc)) setYtDesc(youtubeDescription(game, next));
  }

  function downloadPdf() {
    setPdfBusy(true);
    setPdfError(null);
    const base = { theme: pdfTheme, hideOpponentName: hideName };
    const withIt = withReview;
    // Unticked, or with no saved review, the report is made exactly as it was before the AI Coach.
    const make = (found: AiSavedReview | null) => downloadGameReport(game.gameId, found && withIt ? { ...base, review: found } : base);
    // The whole match: every game's saved answer while the switch is on.
    const makeMatch = (found: AiSavedReview | null, others: Record<string, AiSavedReview>) => {
      const options: GameReportOptions = { ...base, wholeMatch: true };
      if (withIt && found) options.review = found;
      if (withIt && Object.keys(others).length) options.otherReviews = others;
      return downloadGameReport(game.gameId, options);
    };
    // Clicked before a read came back: wait for it (each gives up after REVIEW_READ_TIMEOUT_MS).
    const made = !wholeMatch
      ? review.done
        ? make(review.review)
        : reviewRead.current.then(make)
      : review.done && matchReviews.done
        ? makeMatch(review.review, matchReviews.reviews)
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
    ? 'everywhere you share: post, YouTube, PDF and video'
    : game.opponentName
      ? `“${game.opponentName}” can appear in the post, on YouTube, in the PDF and in the video`
      : 'their name can appear in the post, on YouTube, in the PDF and in the video';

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

  const tabProps = (id: Tab) => ({
    id: `share-tab-${id}`,
    role: 'tab' as const,
    type: 'button' as const,
    'aria-selected': tab === id,
    'aria-controls': `share-panel-${id}`,
    tabIndex: tab === id ? 0 : -1,
    className: 'share-tab',
    onClick: () => setTab(id),
  });

  return (
    <DeckModal title="Share this game" subtitle={subtitle} busy={false} onClose={onClose} returnFocus={returnFocus} className="share-modal">
      <div className="share-tabs" role="tablist" aria-label="Share to" onKeyDown={onTabKey}>
        <button {...tabProps('x')} aria-label="X" title="X">
          <XGlyph className="share-tab-x" />
        </button>
        <button {...tabProps('youtube')}>
          <YouTubeGlyph />
          YouTube
        </button>
        <button {...tabProps('pdf')}>
          <FileText aria-hidden="true" />
          PDF
        </button>
      </div>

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
        <section className="share-panel share-panel-fill" id="share-panel-x" role="tabpanel" aria-labelledby="share-tab-x" hidden={tab !== 'x'}>
          <ShareVideoBlock mode="x" video={video} fileName={fileName} pacingLabel={pacingLabel} exportHref={exportHref}>
            <div className="share-link-field">
              <label htmlFor="share-youtube-link">YouTube link</label>
              <input
                id="share-youtube-link"
                className="share-input"
                type="url"
                inputMode="url"
                autoComplete="off"
                placeholder="Optional · adds it to the post"
                title="Adds the link to the post; X counts any link as 23 characters"
                value={linkInput}
                onChange={(event) => onLink(event.target.value)}
              />
            </div>
          </ShareVideoBlock>
          <div className="share-post share-grow">
            <div className="share-field-head">
              <h4 id="share-post-label">Post</h4>
              <span className="share-field-right">
                <Counter count={xCount} limit={X_POST_LIMIT} ring />
              </span>
            </div>
            <div className="share-picks" role="radiogroup" aria-label="Suggested posts" onKeyDown={onPickKey}>
              {list.map((item, index) => (
                <button
                  key={item.tag}
                  ref={(node) => {
                    pickRefs.current[index] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={index === pick}
                  tabIndex={index === Math.max(0, pick) ? 0 : -1}
                  className="share-pick"
                  title={item.text}
                  onClick={() => choose(index)}
                >
                  <span className="share-pick-tag">{item.tag}</span>
                  <span className="share-pick-text">{item.text.replace(/\n+/g, ' ')}</span>
                </button>
              ))}
            </div>
            <textarea
              ref={xTextRef}
              className="share-area share-x-text"
              aria-labelledby="share-post-label"
              aria-describedby={xCount > X_POST_LIMIT ? 'share-x-over' : undefined}
              value={xText}
              onChange={(event) => onXText(event.target.value)}
            />
            <div className="share-x-row">
              <div className="share-x-options">
                <FeatureSwitch label="@tappstracker line" checked={brandLine} busy={false} onChange={(on) => setPostOption('brandLine', on)} text="@tappstracker line" />
                <FeatureSwitch label="#MTGArena" checked={hashtag} busy={false} onChange={(on) => setPostOption('hashtag', on)} text="#MTGArena" />
              </div>
              <div className="share-x-buttons">
                <CopyButton copied={copied === 'x'} label="Copy text" onClick={() => copy('x', xText, xTextRef.current)} />
                <a className="share-open-x" href={xIntentUrl(xText)} target="_blank" rel="noopener noreferrer">
                  <XGlyph />
                  <span>Open X</span>
                </a>
              </div>
            </div>
            <FieldWarning
              id="share-x-over"
              // The same words for as long as it is over, so it is announced once, not on every key.
              text={xCount > X_POST_LIMIT ? "Over X's 280-character limit: X opens, but asks you to shorten it before posting." : ''}
            />
          </div>
        </section>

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
              <strong>YouTube opens in a new tab.</strong> Drop the video in, paste the title and description, then put
              the video&apos;s link in your X post.
            </p>
            <a className="share-open-youtube" href={YOUTUBE_UPLOAD_URL} target="_blank" rel="noopener noreferrer">
              <YouTubeGlyph play="currentColor" />
              <span>Open YouTube</span>
            </a>
          </div>
        </section>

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
            <button type="button" className="deck-export-button share-pdf-download" disabled={pdfBusy} aria-busy={pdfBusy} onClick={downloadPdf}>
              {pdfBusy ? <span className="share-spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
              {pdfBusy ? 'Preparing PDF…' : 'Download PDF'}
            </button>
          </div>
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
          {pdfError ? (
            <p className="share-warn" role="alert">
              {pdfError}
            </p>
          ) : null}
          <div className="share-grow share-pdf-preview">
            <SharePdfPreview
              theme={pdfTheme}
              game={game}
              facts={extras.pdf}
              hideName={hideName}
              review={reviewIncluded && review.review ? previewOf(review.review) : null}
              match={matchPreview}
            />
          </div>
        </section>
      </div>
    </DeckModal>
  );
}
