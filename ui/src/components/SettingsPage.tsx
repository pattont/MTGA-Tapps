import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { revealSetting } from './settings/revealSetting';
import { SettingsSearch } from './settings/SettingsSearch';
import { Bot, CalendarClock, Eye, Gamepad2, Radio, Settings2, Square, Tag } from 'lucide-react';
import { STREAM_KIT_ROUTE_HASH } from '../routes';
import { fetchOverlay } from '../stream/api';
import { usePoll } from '../stream/usePoll';
import { BackupCard } from './BackupCard';
import { DeckRenameRules } from './DeckRenameRules';
import { RESET_ROUTE } from './ResetPage';
import { MetricCard } from './MetricCard';
import {
  collectionDownloadUrl,
  fetchCollectionExportJob,
  fetchTrackerSettings,
  saveDeckFinderCreators,
  saveDeckNamesEnabled,
  savePostGameReview,
  saveStartupSettings,
  startCollectionExport,
  requestOverlay,
  setOverlayEnabled,
  setOverlayMinimized,
  setOverlayPanels,
  type CollectionExportFormat,
  type CollectionExportJob,
  type OverlayMinimized,
  type OverlayPanels,
  type OverlayStatus,
  type AiSettings,
  type BuyOnPaperSettings,
  type DeckAiSettings,
  type DeckFinderCreator,
  type DeckFinderCreatorSettings,
  type DeckNamesSettings,
  type PlatformSettings,
  type StartupSettings,
  type TrackerInfoSettings,
  type TrackingSettings,
} from '../api';
import { formatDateTime } from '../format';
import { FeatureSwitch } from './FeatureSwitch';
import { RestoreDefaults } from './RestoreDefaults';
import { AiSettingsGroup } from './settings/AiSettings';
import { SharingSettings } from './settings/SharingSettings';
import { AppearanceSettings } from './settings/AppearanceSettings';
import { OverlayMinimizedChooser } from './settings/OverlayMinimized';
import { PostGamePreview } from './settings/PostGamePreview';
import { ReviewReasons } from './settings/ReviewReasons';
import { ReviewReasonsHelpButton } from './settings/ReviewReasonsHelp';
import { REASONS_SECTION_ID } from '../review/reasonSettings';
import type { ReasonEntry } from '../review/reviewApi';
import './settings/overlayCard.css';
import { deckAiMissing, deckAiProvider, saveLabel, type SaveStatus } from './settings/settingsShared';
import { StatusBadge } from './settings/StatusBadge';
import { SavedGameModes } from './SavedGameModes';
import { savedModeCount } from '../savedGameModes';
import { screenshotUpdateStatus, screenshotVersion } from '../screenshotVersion';
import { Section } from './Section';
import { useSharedUpdateStatus } from './useUpdateStatus';
import {
  BLOCKED_BY_WINDOWS,
  displayVersion,
  isNewerVersion,
  saveUpdateSettings,
  updatePillModel,
  updateReasonText,
  versionCommit,
  type UpdateSettings,
  type UpdateSettingsChange,
  type UpdateStatus,
} from '../updateStatus';
import { saveBuyOnPaperEnabled } from '../buyOnPaperSetting';
import { PAPER_VENDORS } from '../paperVendors';
import { getInitialTheme, persistTheme, type ThemeName } from '../theme';

const CREATOR_SITES = [
  ['moxfield', 'Moxfield'],
  ['aetherhub', 'Aetherhub'],
  ['tcgplayer', 'TCGplayer'],
  ['youtube', 'YouTube'],
] as const;

function creatorLines(creators: DeckFinderCreator[]): string {
  return creators
    .map((creator) =>
      creator.short_name
        ? `${creator.channel ?? creator.name} | ${creator.short_name}`
        : creator.channel ?? creator.name,
    )
    .join('\n');
}

function parseCreatorLines(text: string): DeckFinderCreator[] {
  return text
    .split('\n')
    .map((line) => {
      const [name, short] = line.split('|', 2).map((part) => part.trim());
      return { name: name ?? '', short_name: short || null };
    })
    .filter((creator) => creator.name.length > 0);
}

const TRACKER_PATH_ROWS: Array<[keyof TrackerInfoSettings, string]> = [
  ['monitoring', 'Monitoring'],
  ['card_db', 'Local Card DB'],
  ['log_db', 'Log DB'],
];

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Today", "Yesterday", "3 days ago", then a short date. */
function dayLabel(date: Date, now: Date = new Date()): string {
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function TrackerOverview({
  info,
  deckAi,
  aiOn,
}: {
  info: TrackerInfoSettings;
  deckAi: DeckAiSettings | null;
  /** Settings → AI's switch: off stops Deck AI whatever its own switch says. */
  aiOn: boolean;
}) {
  const shownVersion = screenshotVersion();
  const status = screenshotUpdateStatus(useSharedUpdateStatus().status, shownVersion);
  const version = shownVersion ?? info.version;
  const first = parseDate(info.first_game_at);
  const last = parseDate(info.last_game_at);
  const games = info.games;
  const latest = status?.latest_version ?? null;
  // A build between releases prints its short version; the commit goes under it.
  const commit = versionCommit(version);
  const versionDetail =
    status?.state === 'up_to_date'
      ? 'Up to date'
      : latest && (status?.state === 'available' || status?.state === 'downloading' || status?.state === 'ready')
        ? `${displayVersion(latest)} available`
        : commit
          ? `Commit ${commit}`
          : undefined;
  const provider = deckAi ? deckAiProvider(deckAi) : undefined;
  const missing = deckAi ? deckAiMissing(deckAi) : null;
  const deckAiOn = Boolean(aiOn && deckAi?.enabled && !missing);

  return (
    <>
      <div className="settings-tiles">
        <MetricCard
          icon={<Gamepad2 />}
          label="Games captured"
          value={games == null ? '—' : games.toLocaleString()}
          detail={
            first
              ? `since ${first.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`
              : games === 0
                ? 'Play a game with the tracker running'
                : undefined
          }
        />
        <MetricCard
          icon={<CalendarClock />}
          label="Last game"
          value={last ? dayLabel(last) : '—'}
          detail={last ? formatDateTime(info.last_game_at as string) : undefined}
        />
        <MetricCard icon={<Tag />} label="Tracker version" value={displayVersion(version) || version} detail={versionDetail} />
        <MetricCard
          icon={<Bot />}
          label="Deck AI"
          value={!deckAi ? '—' : deckAiOn ? 'On' : aiOn && deckAi.enabled ? missing : 'Off'}
          detail={
            !aiOn
              ? 'AI is off'
              : deckAi?.enabled && provider
                ? `${provider.label} · ${provider.model || provider.default_model || 'no model chosen'}`
                : undefined
          }
        />
      </div>
      <dl className="settings-info settings-paths">
        {TRACKER_PATH_ROWS.map(([key, label]) => (
          <div key={key} className="settings-info-row">
            <dt>{label}</dt>
            <dd>{info[key] ?? 'not found (start the tracker to detect it)'}</dd>
            {key === 'log_db' ? (
              <span className="settings-quiet-links">
                <a className="settings-quiet-link" href="#/audit">
                  Database health
                </a>
                <span aria-hidden="true">|</span>
                <a className="settings-quiet-link" href={RESET_ROUTE}>
                  Reset tracker data
                </a>
              </span>
            ) : null}
          </div>
        ))}
      </dl>
    </>
  );
}

function startupBadge(startup: StartupSettings | null) {
  if (!startup?.available) return undefined;
  return startup.start_at_login ? (
    <StatusBadge tone="on">Starts at sign-in</StatusBadge>
  ) : (
    <StatusBadge tone="off">Manual start</StatusBadge>
  );
}

function savedModesBadge(tracking: TrackingSettings | null) {
  if (!tracking) return undefined;
  const count = savedModeCount(tracking);
  return <StatusBadge tone="off">{count === 0 ? 'None saved' : `${count} saved`}</StatusBadge>;
}

/** The update state when there is one; otherwise why this copy can't update itself. */
function UpdatesBadge({ settings }: { settings: UpdateSettings }) {
  const status = screenshotUpdateStatus(useSharedUpdateStatus().status, screenshotVersion());
  if (!settings.check) return <StatusBadge tone="off">Off</StatusBadge>;
  switch (status?.state) {
    case 'ready':
      return <StatusBadge tone="update">{settings.supported ? 'Ready to install' : 'Update available'}</StatusBadge>;
    case 'available':
    case 'downloading':
      return <StatusBadge tone="update">Update available</StatusBadge>;
    case 'up_to_date':
      return <StatusBadge tone="on">Up to date</StatusBadge>;
    case 'idle':
      // Checked, and no release has an update file yet: nothing newer.
      if (status.last_check) return <StatusBadge tone="on">Up to date</StatusBadge>;
      break;
    case 'error':
      return <StatusBadge tone="warn">Check failed</StatusBadge>;
    default:
      break;
  }
  if (settings.supported) return null;
  const kind = status?.install_kind ?? settings.install_kind;
  const reason = status?.reason;
  if (reason === 'source' || kind === 'source') return <StatusBadge tone="off">Update with git</StatusBadge>;
  if (reason === 'portable' || kind === 'windows-portable') return <StatusBadge tone="off">Portable copy</StatusBadge>;
  return <StatusBadge tone="off">Manual install</StatusBadge>;
}

function creatorCount(creators: DeckFinderCreatorSettings): number {
  return creators.moxfield.length + creators.aetherhub.length + creators.tcgplayer.length + (creators.youtube?.length ?? 0);
}

function creatorsBadge(creators: DeckFinderCreatorSettings | null) {
  if (!creators) return undefined;
  const count = creatorCount(creators);
  return <StatusBadge tone="off">{`${count} creator${count === 1 ? '' : 's'}`}</StatusBadge>;
}

/** A labelled band of settings cards laid out in equal columns. */
/** columns 'split' is a wide card beside a narrower one (60/40). */
function SettingsGroup({ title, columns, children }: { title: string; columns: 1 | 2 | 'split'; children: ReactNode }) {
  return (
    <div className="settings-group">
      <h2 className="settings-group-heading">{title}</h2>
      <div className={`settings-grid settings-grid-${columns}`}>{children}</div>
    </div>
  );
}

// Most-used first. The descriptions say what each file is for.
const EXPORT_FORMATS: Array<{ format: CollectionExportFormat; label: string; note: string }> = [
  { format: 'csv', label: 'Moxfield (.csv)', note: "Moxfield's collection import" },
  { format: 'archidekt', label: 'Archidekt (.csv)', note: 'Exact printings, by Scryfall ID' },
  { format: 'txt', label: 'Card list (.txt)', note: 'Pastes into most sites' },
  { format: 'json', label: 'JSON (.json)', note: 'Every field, for scripts' },
];

function formatDuration(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 60) return `${whole}s`;
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

function triggerDownload(fileName: string): void {
  const link = document.createElement('a');
  link.href = collectionDownloadUrl(fileName);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function CollectionExport({ platform, games }: { platform: PlatformSettings; games: number | null }) {
  const [job, setJob] = useState<CollectionExportJob | null>(null);
  const [running, setRunning] = useState(false);
  const [format, setFormat] = useState<CollectionExportFormat | null>(null);
  const pollRef = useRef<number | null>(null);
  // The scan finds the collection by cards the tracker has seen you play, so
  // it can't work before the first recorded game. Unknown (null) stays enabled.
  const needsGame = games === 0;
  const deliveredRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (pollRef.current !== null) {
        window.clearTimeout(pollRef.current);
      }
    },
    [],
  );

  const settle = (next: CollectionExportJob) => {
    setJob(next);
    setRunning(false);
    // Deliver the file straight to the browser's downloads once, so it
    // "pops up" the way a Save dialog would.
    if (next.state === 'done' && next.file && deliveredRef.current !== next.file) {
      deliveredRef.current = next.file;
      triggerDownload(next.file);
    }
  };

  const fail = (format: CollectionExportFormat, message: string) =>
    setJob({
      state: 'error',
      detail: message,
      format,
      file: null,
      unique: null,
      total: null,
      duration_seconds: null,
      warning: null,
      error_code: 'scan_failed',
    });

  const poll = (jobId: string) => {
    fetchCollectionExportJob(jobId)
      .then((next) => {
        if (next.state === 'running') {
          setJob(next);
          pollRef.current = window.setTimeout(() => poll(jobId), 600);
        } else {
          settle(next);
        }
      })
      .catch((exc: unknown) => {
        fail('json', exc instanceof Error ? exc.message : 'Export failed');
        setRunning(false);
      });
  };

  const runExport = (format: CollectionExportFormat) => {
    setRunning(true);
    deliveredRef.current = null;
    setJob({ state: 'running', detail: 'Starting…', format, file: null, unique: null, total: null, duration_seconds: null, warning: null, error_code: null });
    startCollectionExport(format)
      .then((started) => {
        if (started.job && started.state === 'running') {
          setJob(started);
          pollRef.current = window.setTimeout(() => poll(started.job as string), 600);
        } else {
          settle(started);
        }
      })
      .catch((exc: unknown) => {
        fail(format, exc instanceof Error ? exc.message : 'Export failed');
        setRunning(false);
      });
  };

  return (
    <div className="collection-export">
      <ul className="collection-export-reqs">
        <li>
          MTG Arena must be <strong>running</strong>, with your collection loaded —{' '}
          <span className="collection-export-flag">open the Decks tab in Arena once</span> before you
          export.
        </li>
        {platform.system === 'macos' ? (
          <li>
            macOS will show an <strong>administrator password prompt</strong> — reading another app's
            memory needs elevated access. The password only runs the scan; nothing is installed or
            changed.
          </li>
        ) : null}
        <li>
          <span className="collection-export-flag">Stay on this page for the automatic download.</span>{' '}
          A scan from the last five minutes can be reused. A deep scan may take longer.
        </li>
      </ul>

      <fieldset className="collection-export-formats" disabled={running || needsGame}>
        <legend className="collection-export-legend">File format</legend>
        <div className="collection-export-choices">
          {EXPORT_FORMATS.map((choice) => (
            <label key={choice.format} className="collection-export-choice">
              <input
                type="radio"
                name="collection-export-format"
                value={choice.format}
                checked={format === choice.format}
                onChange={() => setFormat(choice.format)}
              />
              <span className="collection-export-choice-text">
                <span className="collection-export-choice-label">{choice.label}</span>
                <span className="collection-export-choice-note">{choice.note}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="collection-export-actions">
        <button
          className="deck-export-button collection-export-run"
          type="button"
          disabled={running || needsGame || format === null}
          onClick={() => format && runExport(format)}
        >
          Export collection
        </button>
        {format === null && !needsGame ? (
          <span className="collection-export-hint">Choose a format to export.</span>
        ) : null}
      </div>

      {needsGame ? (
        <p className="collection-export-status collection-export-warning" role="note">
          Play a game with the tracker running first. The export finds your collection by the cards
          it has seen you play.
        </p>
      ) : null}

      {job && job.state === 'running' ? (
        <p className="collection-export-status" role="status" aria-busy="true">
          <span className="collection-export-spinner" aria-hidden="true" />
          {job.detail}
        </p>
      ) : null}

      {job && job.state === 'done' ? (
        <p className="collection-export-status collection-export-done" role="status">
          <span aria-hidden="true">✓</span>{' '}
          <span>
            Exported <strong>{(job.unique ?? 0).toLocaleString()}</strong> unique cards (
            {(job.total ?? 0).toLocaleString()} total)
            {formatDuration(job.duration_seconds)
              ? ` in ${formatDuration(job.duration_seconds)}`
              : ''}
            . Your download should start on its own
            {job.file ? (
              <>
                {' '}
                — if it doesn&rsquo;t,{' '}
                <a className="collection-export-download" href={collectionDownloadUrl(job.file)}>
                  download it here
                </a>
              </>
            ) : null}
            . A copy was also saved to your MTGA&nbsp;Tracker data folder.
          </span>
        </p>
      ) : null}

      {job && job.state === 'done' && job.warning ? (
        <p className="collection-export-status collection-export-warning" role="status">
          ⚠ {job.warning}
        </p>
      ) : null}

      {job && job.state === 'error' ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {job.detail}
        </p>
      ) : null}

      <p className="collection-export-fineprint">
        Unofficial: Arena doesn't expose your collection, so this reads it from the game's memory —
        the game is never modified. An Arena update can temporarily break this until the tool is
        adjusted. Quantities come straight from the game's own data. Extraction technique by{' '}
        <a
          href="https://github.com/NthPhantom10/MTGA-collection-exporter"
          rel="noreferrer"
          target="_blank"
        >
          NthPhantom10's MTGA-collection-exporter
        </a>
        .
      </p>
    </div>
  );
}

/** The theme when the page is shown without the app's (tests): this browser's choice. */
function storedTheme(): ThemeName {
  try {
    return getInitialTheme();
  } catch {
    return 'dark';
  }
}

export function SettingsPage({
  theme: appTheme,
  onThemeChange,
  searchHost,
}: {
  searchHost?: HTMLElement | null;
  /** The app's theme, the topbar toggle's state, so the two stay in step. */
  theme?: ThemeName;
  onThemeChange?: (theme: ThemeName) => void;
} = {}) {
  const [ownTheme, setOwnTheme] = useState<ThemeName>(() => appTheme ?? storedTheme());
  const theme = appTheme ?? ownTheme;
  function changeTheme(next: ThemeName) {
    if (onThemeChange) {
      onThemeChange(next);
      return;
    }
    setOwnTheme(next);
    try {
      persistTheme(next);
    } catch {
      document.documentElement.dataset.theme = next;
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [trackerInfo, setTrackerInfo] = useState<TrackerInfoSettings | null>(null);
  const [deckAi, setDeckAi] = useState<DeckAiSettings | null>(null);
  // null while loading, and from a tracker older than Settings → AI.
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [creators, setCreators] = useState<DeckFinderCreatorSettings | null>(null);
  const [platform, setPlatform] = useState<PlatformSettings | null>(null);
  const [startup, setStartup] = useState<StartupSettings | null>(null);
  const [overlay, setOverlay] = useState<OverlayStatus | null>(null);
  // undefined while loading; null when the tracker predates the updater.
  const [updates, setUpdates] = useState<UpdateSettings | null | undefined>(undefined);
  const [buyOnPaper, setBuyOnPaper] = useState<BuyOnPaperSettings | null>(null);
  const [deckNames, setDeckNames] = useState<DeckNamesSettings | null>(null);
  const [postGameReview, setPostGameReview] = useState<boolean>();
  const [reviewReasons, setReviewReasons] = useState<ReasonEntry[] | null>();
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [tracking, setTracking] = useState<TrackingSettings | null>(null);
  // The overlay, Buy on Paper and Deck naming switches sit in their card titles,
  // so the page owns saving them (Settings → AI's group saves its own).
  const [overlayBusy, setOverlayBusy] = useState(false);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [buyOnPaperBusy, setBuyOnPaperBusy] = useState(false);
  const [buyOnPaperError, setBuyOnPaperError] = useState<string | null>(null);
  const [deckNamesBusy, setDeckNamesBusy] = useState(false);
  const [deckNamesError, setDeckNamesError] = useState<string | null>(null);

  async function changePostGameReview(enabled: boolean) {
    setReviewBusy(true);
    setReviewError('');
    try {
      setPostGameReview(await savePostGameReview(enabled));
    } catch (exc: unknown) {
      setReviewError(exc instanceof Error ? exc.message : 'Could not change post-game review.');
    } finally {
      setReviewBusy(false);
    }
  }

  async function changeOverlayPanels(panels: OverlayPanels) {
    setOverlayBusy(true);
    setOverlayError(null);
    try {
      setOverlay(await setOverlayPanels(panels));
    } catch (exc: unknown) {
      setOverlayError(exc instanceof Error ? exc.message : 'The overlay could not be changed');
    } finally {
      setOverlayBusy(false);
    }
  }

  async function changeOverlayMinimized(minimized: OverlayMinimized) {
    setOverlayBusy(true);
    setOverlayError(null);
    try {
      setOverlay(await setOverlayMinimized(minimized));
    } catch (exc: unknown) {
      setOverlayError(exc instanceof Error ? exc.message : 'The overlay could not be changed');
    } finally {
      setOverlayBusy(false);
    }
  }

  async function changeOverlay(enabled: boolean) {
    setOverlayBusy(true);
    setOverlayError(null);
    try {
      setOverlay(await setOverlayEnabled(enabled));
    } catch (exc: unknown) {
      setOverlayError(exc instanceof Error ? exc.message : 'The overlay could not be changed');
    } finally {
      setOverlayBusy(false);
    }
  }

  async function changeBuyOnPaper(enabled: boolean) {
    setBuyOnPaperBusy(true);
    setBuyOnPaperError(null);
    try {
      setBuyOnPaper(await saveBuyOnPaperEnabled(enabled));
    } catch (exc: unknown) {
      setBuyOnPaperError(exc instanceof Error ? exc.message : 'Buy on Paper could not be changed');
    } finally {
      setBuyOnPaperBusy(false);
    }
  }

  async function changeDeckNames(enabled: boolean) {
    setDeckNamesBusy(true);
    setDeckNamesError(null);
    try {
      setDeckNames(await saveDeckNamesEnabled(enabled));
    } catch (exc: unknown) {
      setDeckNamesError(exc instanceof Error ? exc.message : 'Deck naming could not be changed');
    } finally {
      setDeckNamesBusy(false);
    }
  }

  // Bumped by Restore defaults: settings are read again. Once they arrive the
  // cards above Defaults are built anew from them (each carries cardsKey in
  // its key), since every form keeps its own copy of what it first loaded.
  const [generation, setGeneration] = useState(0);
  const [cardsKey, setCardsKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchTrackerSettings()
      .then((settings) => {
        if (!cancelled) {
          setTrackerInfo(settings.tracker);
          setDeckAi(settings.deck_ai);
          setAi(settings.ai ?? null);
          setCreators(settings.deck_finder);
          setPlatform(settings.platform);
          setStartup(settings.startup);
          setOverlay(settings.overlay ?? null);
          setUpdates(settings.updates ?? null);
          setBuyOnPaper(settings.buy_on_paper ?? { enabled: true, cache_bytes: 0 });
          // A tracker older than the Deck naming card: updates are on, no file is known.
          setDeckNames(settings.deck_names ?? { enabled: true, built: null });
          setTracking(settings.tracking ?? null);
          setPostGameReview(settings.post_game_review);
          setReviewError('');
          setCardsKey(generation);
        }
      })
      .catch((exc: unknown) => {
        if (!cancelled) {
          setError(exc instanceof Error ? exc.message : 'Settings failed to load');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  // "#/settings?section=<id>" (the AI Coach's "Set up in Settings → AI"):
  // once the cards are there, scroll to that group.
  const scrolledTo = useRef(false);
  useEffect(() => {
    if (scrolledTo.current || trackerInfo === null) return;
    const section = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('section');
    if (!section) return;
    scrolledTo.current = true;
    document.getElementById(section)?.scrollIntoView?.({ block: 'start' });
  }, [trackerInfo]);

  // Every card shows the load error, or a spinner until its settings arrive.
  function settingsBody<T>(value: T | null, render: (loaded: T) => ReactNode): ReactNode {
    if (error) return <p className="empty-state deckfinder-state">{error}</p>;
    if (value === null) {
      return (
        <p className="state-panel deckfinder-state" role="status" aria-busy="true">
          Loading...
        </p>
      );
    }
    return render(value);
  }

  return (
    <>
      {searchHost && createPortal(<SettingsSearch loading={!trackerInfo && !error} />, searchHost)}
      <Section
        key={`tracker-${cardsKey}`}
        id="settings-tracker"
        title="Tracker"
        description="What this tracker watches and records. Refreshed every time it starts."
      >
        {settingsBody(trackerInfo, (info) => (
          <TrackerOverview info={info} deckAi={deckAi} aiOn={ai?.enabled ?? true} />
        ))}
      </Section>

      <SettingsGroup key={`general-${cardsKey}`} title="General" columns={2}>
        {/* The left column: Startup at its own height, Appearance under it
            taking the rest, so the column ends level with Updates. */}
        <div className="settings-column">
          <Section
            id="settings-startup"
            title="Startup"
            badge={startupBadge(startup)}
            description="When Tapps Tracker starts, and whether it opens the dashboard."
          >
            {settingsBody(startup, (loaded) => (
              <StartupForm initial={loaded} platform={platform} onChange={setStartup} />
            ))}
          </Section>

          <Section id="settings-appearance" title="Appearance" description="How the dashboard looks in this browser.">
            <AppearanceSettings theme={theme} onThemeChange={changeTheme} />
          </Section>
        </div>

        <Section
          id="settings-updates"
          title="Updates"
          badge={updates ? <UpdatesBadge settings={updates} /> : undefined}
          description="New releases from GitHub, verified before they install. Nothing installs until you choose Restart to update."
        >
          {error ? (
            <p className="empty-state deckfinder-state">{error}</p>
          ) : updates === undefined ? (
            <p className="state-panel deckfinder-state" role="status" aria-busy="true">
              Loading...
            </p>
          ) : updates === null ? (
            <p className="settings-hint settings-standalone-hint">This tracker does not report update settings.</p>
          ) : (
            <UpdatesForm initial={updates} onChange={setUpdates} />
          )}
        </Section>
      </SettingsGroup>

      {tracking ? (
        <SettingsGroup key={`tracking-${cardsKey}`} title="Tracking" columns={1}>
          <Section
            id="settings-saved-modes"
            title="Saved game modes"
            badge={savedModesBadge(tracking)}
            description="Choose which Arena modes are saved to your history and stats."
          >
            <SavedGameModes initial={tracking} onChange={setTracking} />
          </Section>
        </SettingsGroup>
      ) : null}

      <SettingsGroup key={`features-${cardsKey}`} title="Features" columns={2}>
        <Section
          id="settings-overlay"
          title="In-game overlay"
          badge={
            !overlay ? undefined : overlay.running === null ? (
              <StatusBadge tone="warn">Status unavailable</StatusBadge>
            ) : overlay.available ? (
              <FeatureSwitch busy={overlayBusy} checked={overlay.enabled} label="In-game overlay" onChange={(next) => void changeOverlay(next)} />
            ) : (
              <StatusBadge tone="off">Not in this build</StatusBadge>
            )
          }
          description="Show deck information over Arena using data from Tapps Tracker."
        >
          {settingsBody(overlay, (loaded) => (
            <OverlayDetails
              busy={overlayBusy}
              error={overlayError}
              overlay={loaded}
              platform={platform}
              onStart={() => void changeOverlay(true)}
              onPanels={(panels) => void changeOverlayPanels(panels)}
              onMinimized={(minimized) => void changeOverlayMinimized(minimized)}
            />
          ))}
        </Section>

        {postGameReview !== undefined ? (
          <Section
            id="settings-post-game-review"
            title="Post-game review"
            collapsible={false}
            badge={
              <FeatureSwitch
                label="Post-game review"
                checked={postGameReview}
                busy={reviewBusy}
                onChange={(enabled) => void changePostGameReview(enabled)}
              />
            }
          >
            <div className="post-game-options">
              <p>
                Review each recorded win or loss in a popup over Arena. Pick what decided the game,
                add a note or choose <strong>Nothing to learn</strong>.
              </p>
              <p>
                Drag the header to move the review or click <strong>−</strong> to minimize it.
                You can keep typing while sideboarding and during the next game.
              </p>
              <div className="post-game-links section-description">
                <span>Works even when the in-game overlay is off.</span>
                <button
                  type="button"
                  className="review-link-button"
                  onClick={() => {
                    const reasons = document.getElementById(REASONS_SECTION_ID);
                    if (reasons) revealSetting(reasons);
                  }}
                >
                  Edit review reasons
                </button>
              </div>
              {reviewError ? <p className="collection-export-status collection-export-fail" role="alert">{reviewError}</p> : null}
            </div>
            <PostGamePreview reasons={reviewReasons} />
          </Section>
        ) : null}

        <Section
          id="settings-buy-on-paper"
          title="Buy on Paper"
          badge={
            buyOnPaper ? (
              <FeatureSwitch busy={buyOnPaperBusy} checked={buyOnPaper.enabled} label="Buy on Paper" onChange={(next) => void changeBuyOnPaper(next)} />
            ) : undefined
          }
          description="Price a deck in paper and open it at a store, from Deck Finder, Deck Manager and deck pages."
        >
          {settingsBody(buyOnPaper, (loaded) => (
            <BuyOnPaperDetails error={buyOnPaperError} settings={loaded} />
          ))}
        </Section>

        <Section
          id="settings-creators"
          title="Deck Finder Creators"
          badge={creatorsBadge(creators)}
          description="One creator per line. A short name after a pipe is added to their imported deck names."
        >
          {settingsBody(creators, (loaded) => (
            <CreatorsForm initial={loaded} onSaved={setCreators} />
          ))}
        </Section>

        <Section
          id="settings-deck-naming"
          title="Deck naming"
          badge={
            deckNames ? (
              <FeatureSwitch busy={deckNamesBusy} checked={deckNames.enabled} label="Deck naming" onChange={(next) => void changeDeckNames(next)} />
            ) : undefined
          }
        >
          {settingsBody(deckNames, (loaded) => (
            <DeckNamingDetails error={deckNamesError} settings={loaded} />
          ))}
        </Section>
      </SettingsGroup>

      <AiSettingsGroup
        key={`ai-${cardsKey}`}
        ai={ai}
        deckAi={deckAi}
        loadError={error}
        onAiChange={setAi}
        onDeckAiChange={setDeckAi}
      />

      <SettingsGroup key={`review-${cardsKey}`} title="Review" columns={1}>
        <Section
          id={REASONS_SECTION_ID}
          title="Review reasons"
          description="Wins and losses have separate lists. Changes apply only to the selected list, even when a name appears on both."
          headingAction={<ReviewReasonsHelpButton />}
        >
          <ReviewReasons onReasons={setReviewReasons} />
        </Section>
      </SettingsGroup>

      <SettingsGroup key={`sharing-${cardsKey}`} title="Sharing" columns={1}>
        <Section
          id="settings-sharing"
          title="Share options"
          description="Choose which tabs appear when you share a game or deck in this browser. YouTube is available for games only."
        >
          <SharingSettings />
        </Section>
      </SettingsGroup>

      <SettingsGroup key={`streaming-${cardsKey}`} title="Streaming" columns={1}>
        <Section
          id="settings-streaming"
          title="Stream Kit"
          description="Widgets for OBS and Streamlabs that show viewers your overlay, deck, record, recent games, matchup and the cards being cast. They have a page of their own."
        >
          <div className="settings-form settings-stream-kit-link">
            <a className="deck-neutral-button" href={STREAM_KIT_ROUTE_HASH}>
              <Radio aria-hidden="true" />
              Open Stream Kit
            </a>
          </div>
        </Section>
      </SettingsGroup>

      <SettingsGroup key={`your-data-${cardsKey}`} title="Your data" columns={platform?.collection_export ? 'split' : 1}>
        <Section
          id="settings-backup"
          title="Backup & restore"
          description="Games, settings, Deck Finder creators and overlay preferences in one file, to keep safe or move to another computer."
        >
          <BackupCard />
        </Section>

        {platform?.collection_export ? (
          <Section
            id="settings-collection-export"
            title="Export MTGA Collection"
            description="Read your card collection from the running game for Moxfield, Archidekt and similar sites."
          >
            <CollectionExport platform={platform} games={trackerInfo?.games ?? null} />
          </Section>
        ) : null}
      </SettingsGroup>

      {/* Outside the reloaded cards, so its result stays on screen. */}
      <SettingsGroup title="Defaults" columns={1}>
        <Section id="settings-restore-defaults" title="Restore defaults">
          <RestoreDefaults onRestored={() => setGeneration((value) => value + 1)} />
        </Section>
      </SettingsGroup>
    </>
  );
}

function StartupForm({
  initial,
  platform,
  onChange,
}: {
  initial: StartupSettings;
  platform: PlatformSettings | null;
  onChange?: (next: StartupSettings) => void;
}) {
  const [startup, setStartup] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loginLabel =
    platform?.system === 'macos'
      ? 'Start with macOS'
      : platform?.system === 'windows'
        ? 'Start with Windows'
        : 'Start at login';

  async function update(
    change: Partial<Pick<StartupSettings, 'start_at_login' | 'open_dashboard_on_launch'>>,
  ) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const saved = await saveStartupSettings(change);
      setStartup(saved);
      onChange?.(saved);
      setMessage('Saved. The change applies the next time Tapps Tracker launches.');
    } catch (exc: unknown) {
      setError(exc instanceof Error ? exc.message : 'The startup setting could not be saved');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-form startup-settings">
      <label className="settings-check" data-setting={loginLabel} data-keywords="login sign in automatic tray menu bar">
        <input
          checked={startup.start_at_login}
          disabled={busy || !startup.available}
          type="checkbox"
          onChange={(event) => void update({ start_at_login: event.target.checked })}
        />
        {loginLabel}
      </label>
      <p className="settings-hint">
        Start Tapps Tracker in the {platform?.system === 'macos' ? 'menu bar' : 'system tray'} when
        you sign in, so tracking is ready before you queue.
      </p>

      <label className="settings-check" data-setting="Open dashboard on launch" data-keywords="browser start">
        <input
          checked={startup.open_dashboard_on_launch}
          disabled={busy}
          type="checkbox"
          onChange={(event) => void update({ open_dashboard_on_launch: event.target.checked })}
        />
        Open dashboard on launch
      </label>
      <p className="settings-hint">
        When off, tracking still starts and the dashboard remains available from the Tapps Tracker
        menu.
      </p>

      {!startup.available ? (
        <p className="settings-hint" role="status">
          Start at login is available on Windows and macOS.
        </p>
      ) : startup.start_at_login && !startup.registered ? (
        <p className="collection-export-status collection-export-warning" role="status">
          Start at login is saved, but its operating-system registration is missing.
        </p>
      ) : null}
      {startup.error ? (
        <p className="collection-export-status collection-export-warning" role="status">
          {startup.error}
        </p>
      ) : null}
      {message ? (
        <p className="backup-note backup-note-done startup-save-status" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function updateStateText(status: UpdateStatus | null): string {
  if (!status) {
    return 'Update status is not available right now.';
  }
  const latest = displayVersion(status.latest_version);
  const newer =
    status.latest_version !== null && isNewerVersion(status.latest_version, status.current_version);
  switch (status.state) {
    case 'idle':
      // A finished check that found no update file: the newest published
      // release predates the updater, so nothing newer can be installed.
      return status.last_check ? 'Tapps Tracker is up to date.' : 'Not checked yet.';
    case 'checking':
      return 'Checking for updates…';
    case 'up_to_date':
      return 'Tapps Tracker is up to date.';
    case 'available':
      return status.skipped ? `${latest} is available (skipped).` : `${latest} is available.`;
    case 'downloading':
      return updatePillModel(status).label;
    case 'ready':
      return status.pending_install
        ? `${latest} is downloaded and verified. It will install after this game.`
        : `${latest} is downloaded and verified.`;
    case 'installing':
      return 'Restarting…';
    case 'error':
      if (status.error?.code === BLOCKED_BY_WINDOWS && status.error.message) {
        return status.error.message;
      }
      return status.error?.message ? `Update failed: ${status.error.message}` : 'Update failed.';
    case 'disabled':
      return 'Automatic checks are off. Check now looks once.';
    case 'unsupported':
      return newer ? `${latest} is available.` : 'This copy cannot update itself.';
    default:
      return '';
  }
}

function formatCheckTime(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function UpdatesForm({
  initial,
  onChange,
}: {
  initial: UpdateSettings;
  onChange?: (next: UpdateSettings) => void;
}) {
  const controller = useSharedUpdateStatus();
  const [updates, setUpdates] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = screenshotUpdateStatus(controller.status, screenshotVersion());

  async function update(change: UpdateSettingsChange) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const saved = await saveUpdateSettings(change);
      setUpdates(saved);
      onChange?.(saved);
      setMessage('Saved.');
      void controller.refresh();
    } catch (exc: unknown) {
      setError(exc instanceof Error ? exc.message : 'The update setting could not be saved');
    } finally {
      setBusy(false);
    }
  }

  async function skip(version: string | null) {
    await controller.skip(version);
    setUpdates((current) => ({ ...current, skipped_version: version }));
  }

  const automatic = updates.check && updates.supported;
  const state = status?.state;
  const working = busy || controller.busy;
  const moving = state === 'checking' || state === 'downloading' || state === 'installing';
  const latest = status?.latest_version ?? null;
  const offerable = status !== null && latest !== null && isNewerVersion(latest, status.current_version);
  const canDownload = status?.state === 'available' && status.can_install;
  const canInstall = status?.state === 'ready' && status.can_install;
  const skipped = Boolean(status?.skipped || updates.skipped_version);
  const lastCheck = formatCheckTime(status?.last_check ?? null);

  return (
    <div className="settings-form update-settings">
      <label className="settings-check" data-setting="Check for updates automatically">
        <input
          checked={updates.check}
          disabled={busy}
          type="checkbox"
          onChange={(event) => void update({ check: event.target.checked })}
        />
        Check for updates automatically
      </label>
      <p className="settings-hint">
        One small request to GitHub at startup and every few hours. No account, nothing about you or
        your games is sent.
      </p>

      <label className="settings-check" data-setting="Download updates automatically">
        <input
          checked={updates.auto_download}
          disabled={busy || !automatic}
          type="checkbox"
          onChange={(event) => void update({ auto_download: event.target.checked })}
        />
        Download updates automatically
      </label>
      <p className="settings-hint">When off, the sidebar offers a Download button instead.</p>

      <label className="settings-check" data-setting="Install updates automatically" data-keywords="restart">
        <input
          checked={updates.auto_install}
          disabled={busy || !automatic}
          type="checkbox"
          onChange={(event) => void update({ auto_install: event.target.checked })}
        />
        Install updates automatically when no game is running
      </label>
      <p className="settings-hint">Only while MTG Arena is closed. Your game history is backed up first.</p>

      {!updates.supported ? (
        <p className="settings-hint update-unsupported" role="note">
          {updateReasonText(status?.reason, updates.install_kind)}
        </p>
      ) : null}

      <div className="update-status-row">
        <dl className="settings-info update-status-versions">
          <div className="settings-info-row">
            <dt>Installed</dt>
            <dd>{displayVersion(status?.current_version) || '—'}</dd>
          </div>
          <div className="settings-info-row">
            <dt>Latest</dt>
            <dd>
              {latest ? (
                status?.notes_url ? (
                  <a href={status.notes_url} rel="noreferrer" target="_blank">
                    {displayVersion(latest)}
                  </a>
                ) : (
                  displayVersion(latest)
                )
              ) : (
                '—'
              )}
            </dd>
          </div>
          {lastCheck ? (
            <div className="settings-info-row">
              <dt>Last checked</dt>
              <dd>{lastCheck}</dd>
            </div>
          ) : null}
        </dl>
        <p className="settings-hint update-state" role="status">
          {updateStateText(status)}
        </p>
        <div className="update-actions">
          <button
            className="deck-neutral-button"
            disabled={working || moving}
            type="button"
            onClick={() => void controller.check()}
          >
            Check now
          </button>
          {canDownload ? (
            <button
              className="deck-export-button"
              disabled={working}
              type="button"
              onClick={() => void controller.download()}
            >
              Download
            </button>
          ) : null}
          {canInstall ? (
            <button
              className="deck-export-button"
              disabled={working}
              title={status?.needs_elevation ? 'Windows will ask for permission' : undefined}
              type="button"
              onClick={() => void controller.install()}
            >
              Restart to update
            </button>
          ) : null}
          {status && !status.mandatory && offerable && !skipped && state !== 'installing' ? (
            <button
              className="deck-neutral-button"
              disabled={working}
              type="button"
              onClick={() => void skip(latest)}
            >
              Skip this version
            </button>
          ) : null}
          {skipped && !status?.mandatory ? (
            <button
              className="deck-neutral-button"
              disabled={working}
              type="button"
              onClick={() => void skip(null)}
            >
              Un-skip
            </button>
          ) : null}
        </div>
        {controller.notice?.kind === 'game' ? (
          <div className="update-actions">
            <p className="collection-export-status collection-export-warning" role="status">
              {controller.notice.text}
            </p>
            <button
              className="deck-neutral-button"
              disabled={working}
              type="button"
              onClick={() => void controller.installAfterGame()}
            >
              Install after this game
            </button>
          </div>
        ) : controller.notice ? (
          <p className="collection-export-status collection-export-warning" role="alert">
            {controller.notice.text}
          </p>
        ) : null}
        {status?.db_newer_than_app ? (
          <p className="collection-export-status collection-export-warning" role="alert">
            Database is newer than this version. Update Tapps Tracker before recording more games.
          </p>
        ) : null}
      </div>

      {message ? (
        <p className="backup-note backup-note-done startup-save-status" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const OVERLAY_PANEL_CHOICES: Array<{ value: OverlayPanels; label: string; note: string }> = [
  { value: 'both', label: 'Both panels', note: 'See your remaining cards and draw odds alongside the cards your opponent has played.' },
  { value: 'deck', label: 'My deck only', note: 'See which cards are left and your chances of drawing each card or a land.' },
  { value: 'opponent', label: 'Opponent only', note: 'See their cards, their likely deck and your record against it.' },
];

function PanelDiagram({ panels }: { panels: OverlayPanels }) {
  return (
    <svg className="overlay-panel-diagram" aria-hidden="true" viewBox="0 0 88 54" fill="none">
      <rect x="1" y="1" width="86" height="52" rx="6" fill="var(--panel)" stroke="currentColor" strokeWidth="1.5" />
      <path d="M24 27h40M36 1l2 6h12l2-6M36 53l2-6h12l2 6" stroke="currentColor" opacity=".48" />
      {[16, 31].map((y) => <g key={y} opacity=".5">{[31, 41, 51].map((x) => <rect key={x} x={x} y={y} width="6" height="8" rx="1" fill="currentColor" />)}</g>)}
      {[5, 67].map((x, index) => (
        <g key={x} transform={`translate(${x},7)`} opacity={panels === (index ? 'deck' : 'opponent') ? 0 : 1}>
          <rect width="16" height="40" rx="2" fill="var(--accent)" />
          <path d="M3 5h10M3 11h7m2 0h1M3 16h7m2 0h1M3 21h7m2 0h1M3 26h7m2 0h1M3 31h7m2 0h1M3 36h7m2 0h1" stroke="var(--panel)" strokeWidth="1.5" />
        </g>
      ))}
    </svg>
  );
}

function OverlayPreview({ busy }: { busy: boolean }) {
  const [active, setActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const previewing = useRef(false);
  const etag = useRef<string | null>(null);
  // The shell also detects games independently while this tab is hidden.
  usePoll(async (signal) => {
    const result = await fetchOverlay(etag.current, signal);
    if (result && !signal.aborted) {
      etag.current = result.etag;
      const { tracker, state } = result.payload;
      if (tracker.state === 'live' || state?.game_active) {
        previewing.current = false;
        setActive(false);
        setError('');
      }
    }
    return 2000;
  }, active);
  useEffect(() => {
    const stop = () => {
      if (!previewing.current) return;
      previewing.current = false;
      void requestOverlay('end-preview').catch(() => undefined);
    };
    const leave = () => {
      stop();
      setActive(false);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      stop();
    };
  }, []);

  async function send(request: Parameters<typeof requestOverlay>[0]) {
    setPending(true);
    setError('');
    try {
      await requestOverlay(request);
      if (request === 'open-settings') return;
      etag.current = null;
      previewing.current = request === 'preview';
      setActive(previewing.current);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : 'Could not change the preview.');
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="overlay-preview" data-setting="Preview overlay" data-keywords="sample customize">
      <span id="overlay-preview-hint">
        {error || (active ? 'Edits save automatically. Stops at game start.' : 'Try a sample game without opening Arena.')}
      </span>
      {active && (
        <button className="deck-export-button customize-preview" type="button" disabled={pending || busy}
          onClick={() => void send('open-settings')}>
          <Settings2 aria-hidden="true" size={16} /> Customize
        </button>
      )}
      <button
        className="deck-export-button"
        type="button"
        aria-describedby="overlay-preview-hint"
        data-active={active}
        disabled={pending || busy}
        onClick={() => void send(active ? 'end-preview' : 'preview')}
      >
        {active ? <Square aria-hidden="true" size={15} fill="currentColor" /> : <Eye aria-hidden="true" size={16} />}
        {active ? 'Stop preview' : 'Preview overlay'}
      </button>
    </span>
  );
}

function OverlayDetails({
  overlay,
  platform,
  busy,
  error,
  onStart,
  onPanels,
  onMinimized,
}: {
  overlay: OverlayStatus;
  platform: PlatformSettings | null;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onPanels: (panels: OverlayPanels) => void;
  onMinimized: (minimized: OverlayMinimized) => void;
}) {
  if (overlay.running === null) {
    return (
      <div className="feature-body">
        <p className="feature-status feature-status-stopped" role="status">{overlay.error}</p>
      </div>
    );
  }
  const macos = platform?.system === 'macos';
  const panels = overlay.panels ?? 'both';
  // One sentence of state under the title's switch. "Off" is the whole story
  // for people who never want the overlay: no process runs and none will start.
  const state = !overlay.available
    ? { tone: 'off', text: 'Release builds ship the overlay. From a checkout, run scripts/build_overlay.sh first.' }
    : overlay.running
      ? { tone: 'on', text: 'Overlay is running. It appears automatically when you open Arena.' }
      : overlay.enabled
        ? { tone: 'stopped', text: 'Not running right now. It starts with the tracker next time.' }
        : { tone: 'off', text: 'Nothing runs. Turn it on to launch it now and with the tracker from then on.' };

  return (
    <div className={overlay.available ? 'feature-body overlay-body-split' : 'feature-body'}>
      <p className={`feature-status feature-status-${state.tone}`} role="status">
        <span aria-hidden="true" className="feature-dot" />
        <span>{state.text}</span>
        {overlay.available && overlay.running && <OverlayPreview busy={busy} />}
        {overlay.available && overlay.enabled && !overlay.running ? (
          <button className="deck-export-button" disabled={busy} type="button" onClick={onStart}>
            Start now
          </button>
        ) : null}
      </p>
      {overlay.available ? (
        <fieldset className="collection-export-formats overlay-panels" disabled={busy}
          data-setting="Which panels do you want?" data-keywords="deck opponent both">
          <legend className="collection-export-legend">Which panels do you want?</legend>
          <p className="overlay-choice-help">Pick the panels you can open during a game. Change them anytime.</p>
          <div className="collection-export-choices overlay-panel-choices">
            {OVERLAY_PANEL_CHOICES.map((choice) => (
              <label key={choice.value} className="collection-export-choice">
                <input type="radio" name="overlay-panels" value={choice.value} checked={panels === choice.value} onChange={() => onPanels(choice.value)} />
                <PanelDiagram panels={choice.value} />
                <span className="collection-export-choice-text">
                  <span className="collection-export-choice-label">{choice.label}</span>
                  <span className="collection-export-choice-note">{choice.note}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {overlay.available ? <OverlayMinimizedChooser value={overlay.minimized ?? 'rail'} disabled={busy} onChange={onMinimized} /> : null}
      {overlay.available ? (
        <div className="feature-keys" data-setting="Keyboard shortcuts" data-keywords="hotkeys hot keys bookmark hide show">
          {panels !== 'opponent' ? (
            <span className="overlay-key">
              Deck panel <kbd>{macos ? '⌥⇧T' : 'Alt+Shift+T'}</kbd>
            </span>
          ) : null}
          {panels !== 'deck' ? (
            <span className="overlay-key">
              Opponent panel <kbd>{macos ? '⌥⇧O' : 'Alt+Shift+O'}</kbd>
            </span>
          ) : null}
          <span className="overlay-key">
            Hide / show <kbd>{macos ? '⌥⇧H' : 'Alt+Shift+H'}</kbd>
          </span>
          <span className="overlay-key">
            Bookmark <kbd>{macos ? '⌥⇧B' : 'Alt+Shift+B'}</kbd>
          </span>
          <span className="overlay-key overlay-key-note">
            Looks and behaviour: the overlay's ⚙ menu. Also in the menu bar: Start / Stop Overlay.
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function formatMegabytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Settings → Buy on Paper: where each store's prices come from, by `PaperVendor.priceSource`. */
const STORE_PRICE_TEXT: Record<string, string> = {
  cardkingdom: 'Its own price list: near-mint copies in stock.',
  manapool: 'Its own price list: the cheapest copy in stock.',
  tcgplayer: 'Market prices from Scryfall. The store it starts on.',
};

/** The stores Settings lists: the ones the dialog can price. */
const PRICED_STORES = PAPER_VENDORS.filter((vendor) => !vendor.comingSoon && vendor.priceSource);

function BuyOnPaperDetails({ settings, error }: { settings: BuyOnPaperSettings; error: string | null }) {
  const summary = settings.cache_bytes > 0 ? `A ${formatMegabytes(settings.cache_bytes)} summary` : 'A small summary';
  return (
    <div className="feature-body">
      {settings.enabled ? (
        <>
          <div className="feature-how">
            <h4 className="feature-how-title">Where the prices come from</h4>
            <ul className="feature-rows feature-rows-stores">
              {PRICED_STORES.map((vendor) => (
                <li key={vendor.id} className="feature-row">
                  <span className="feature-row-name">
                    <img alt="" className="feature-row-icon" height={16} src={vendor.icon} width={16} />
                    {vendor.name}
                  </span>
                  <span className="feature-row-text">{STORE_PRICE_TEXT[vendor.priceSource ?? ''] ?? ''}</span>
                </li>
              ))}
            </ul>
            <p className="feature-text" role="status">
              The two store lists are about 120 MB together, downloaded the first time you open Buy on Paper each
              day. {summary} is kept in the data folder.
            </p>
          </div>
          <p className="feature-keys">
            Turning it off hides the button, stops any download and deletes the saved price lists.
          </p>
        </>
      ) : (
        <p className="feature-text" role="status">
          No button and no price downloads. The saved price lists have been deleted.
        </p>
      )}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Settings → Deck naming: the naming steps in the order `deck_names.match` and
 * `deck_names_games.shown_name` apply them, each under its Matchups tag. */
const DECK_NAMING_STEPS: Array<{ tag: string; text: string; list?: boolean }> = [
  {
    tag: 'Meta list',
    text: "Most of the cards seen are in one of this period's popular ladder decks, well ahead of any other list.",
    list: true,
  },
  { tag: 'Archetype', text: 'The cards seen match a named archetype rule, usually its signature cards.' },
  { tag: 'Deck AI', text: 'When Deck AI is on (Settings → AI), one short AI request names the deck after the game.' },
  {
    tag: 'Deck type',
    text: 'The cards fit a style: Aggro, Midrange, Control, Ramp, Combo or Tempo, from card lists or the mix of creatures, spells and costs.',
  },
  { tag: 'Colors', text: 'Nothing fits, or fewer than 3 cards were seen: the deck goes by its colors, such as Boros or Mono-Red, with no tag.' },
];

function DeckNamingDetails({ settings, error }: { settings: DeckNamesSettings; error: string | null }) {
  return (
    <div className="feature-body">
      <p className="feature-text">
        Deck naming rules, updated daily. Tapps downloads the current meta decks and compares the cards your
        opponent plays with them to name the deck you are facing, so you can see which decks beat the ones you
        play. Nothing about your games is sent.
      </p>
      <div className="deck-naming-how">
        <h4 className="deck-naming-how-title">How a deck gets its name</h4>
        <p className="feature-text">
          Once your opponent has played 3 cards that are not lands, Tapps tries these in order and keeps the first
          that fits. The tag beside a name in Matchups says which step named it.
        </p>
        <ol className="deck-naming-steps">
          {DECK_NAMING_STEPS.map((step) => (
            <li key={step.tag} className="deck-naming-step">
              <span className="deck-naming-step-tag">
                <span className={step.list ? 'opponent-grid-source opponent-grid-source-list' : 'opponent-grid-source'}>
                  {step.tag}
                </span>
              </span>
              <span className="deck-naming-step-text">{step.text}</span>
            </li>
          ))}
        </ol>
        <p className="feature-text">
          One name per match, and later games can only make it more exact. A name you set with Change on a game
          page, or Rename on a matchup, always wins. Brawl skips the meta list and archetype steps; limited and
          events use only Deck AI and colors. Turning the switch off stops the daily download; naming goes on with the deck data you
          have.
        </p>
      </div>
      <p className="feature-keys">
        {settings.built
          ? `Deck data from ${settings.built} · Sources: untapped.gg ladder data, MTGOFormatData (MIT)`
          : 'No deck data yet.'}
      </p>
      <DeckRenameRules />
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Settings → Deck Finder Creators: what each box takes and what Deck Finder shows for it. */
const CREATOR_HELP: Array<[string, string]> = [
  ['Moxfield', 'moxfield.com/users/<name>: their 15 most recently updated decks.'],
  ['Aetherhub', 'aetherhub.com/User/<name>: their latest decks.'],
  ['TCGplayer', 'tcgplayer.com/content/author/<name>: their latest decks.'],
  ['YouTube', 'A channel link or @handle: decklists from its 15 newest videos.'],
];

function CreatorsForm({
  initial,
  onSaved,
}: {
  initial: DeckFinderCreatorSettings;
  onSaved?: (next: DeckFinderCreatorSettings) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => ({
    moxfield: creatorLines(initial.moxfield),
    aetherhub: creatorLines(initial.aetherhub),
    tcgplayer: creatorLines(initial.tcgplayer),
    youtube: creatorLines(initial.youtube ?? []),
  }));
  const [status, setStatus] = useState<SaveStatus>('idle');

  async function save() {
    setStatus('saving');
    try {
      const saved = {
        moxfield: parseCreatorLines(drafts.moxfield ?? ''),
        aetherhub: parseCreatorLines(drafts.aetherhub ?? ''),
        tcgplayer: parseCreatorLines(drafts.tcgplayer ?? ''),
        youtube: parseCreatorLines(drafts.youtube ?? ''),
      };
      await saveDeckFinderCreators(saved);
      onSaved?.({ ...initial, ...saved });
      setStatus('saved');
      window.setTimeout(() => setStatus('idle'), 1800);
    } catch {
      setStatus('error');
    }
  }

  // Size each editor to its content so nothing scrolls out of view; the
  // side-by-side sites share the tallest one's height so they line up. The
  // YouTube box also takes whatever height the card has left (styles.css).
  const lineRows = (key: string) => Math.max((drafts[key] ?? '').split('\n').length, 3);
  const siteRows = Math.max(...CREATOR_SITES.filter(([key]) => key !== 'youtube').map(([key]) => lineRows(key)));

  function creatorField(key: string, label: string) {
    const value = drafts[key] ?? '';
    const rows = key === 'youtube' ? lineRows(key) : siteRows;
    return (
      <label key={key} className="settings-field" data-setting={label}>
        <span>{label}</span>
        <textarea
          placeholder={key === 'youtube' ? '@HelloGoodGame | HGG\n@SlothMtg | Sloth' : 'CreatorName | Short name'}
          rows={rows}
          spellCheck={false}
          value={value}
          onChange={(event) => setDrafts((current) => ({ ...current, [key]: event.target.value }))}
        />
      </label>
    );
  }

  return (
    <div className="settings-form settings-creators-form">
      {/* Short creator names sit side by side; YouTube's channel links need the full width. */}
      <div className="settings-creator-sites">
        {CREATOR_SITES.filter(([key]) => key !== 'youtube').map(([key, label]) => creatorField(key, label))}
      </div>
      {CREATOR_SITES.filter(([key]) => key === 'youtube').map(([key, label]) => creatorField(key, label))}
      <div className="feature-how">
        <h4 className="feature-how-title">What to enter</h4>
        <ul className="feature-rows">
          {CREATOR_HELP.map(([name, text]) => (
            <li key={name} className="feature-row">
              <span className="feature-row-name">{name}</span>
              <span className="feature-row-text">{text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="settings-creators-footer">
        <button
          className="deck-export-button"
          disabled={status === 'saving'}
          type="button"
          onClick={() => void save()}
        >
          {saveLabel(status, 'Save Creators')}
        </button>
      </div>
    </div>
  );
}
