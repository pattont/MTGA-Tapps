import './historyTools.css';
import { ChartNoAxesCombined, Flame, HeartCrack, Swords, TrendingDown, Trophy } from 'lucide-react';
import type { ReactNode } from 'react';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pageTitle } from './branding';
import {
  fetchDashboardSnapshot,
  type CombatSplitRow,
  type DashboardSnapshot,
  type DeckRow,
  type OpenerLandRow,
  type OutcomeReasonRow,
  type MomentumRow,
  type DayRow,
  type SnapshotFilters,
} from './api';
import { ON_THE_DRAW, ON_THE_PLAY, withPlayDrawShare, type PlayDrawShareRow } from './playDrawShare';
import { ReplayListPage } from './components/ReplayListPage';
import {
  columnSortLabel,
  damageCell,
  reliableDamage,
  DECK_SORT_OPTIONS,
  deckSortOptionId,
  readDeckSort,
  storeDeckSort,
  type DeckSort,
} from './deckColumns';
import { makeRecentGameColumns } from './recentGameColumns';
import { MatchRecordDetail } from './components/MatchRecordDetail';
import { CardDetailPage } from './components/CardDetailPage';
import { commandersFromJoined } from './commanderNames';
import { CommanderLine } from './components/CommanderLine';
import { DeckMinimumGames } from './components/DeckMinimumGames';
import { DeckTable } from './components/DeckTable';
import { ColorSelect } from './components/ColorSelect';
import { countColorOptions, hasColors } from './colorOptions';
import { makeCommanderColumns } from './commanderColumns';
import { ArtLayer } from './components/ArtLayer';
import { BrawlSummary } from './components/BrawlSummary';
import { FilterBar } from './components/FilterBar';
import { FormatsTable } from './components/FormatsTable';
import { OpponentsSection } from './components/OpponentsSection';
import { ChallengesPage } from './components/ChallengesPage';
import { GamesPage } from './components/GamesPage';
import { AllDecksPage } from './components/AllDecksPage';
import { MetricCard } from './components/MetricCard';
import { WildcardStrip } from './components/WildcardStrip';
import { AuditPage } from './components/AuditPage';
import { ResetPage } from './components/ResetPage';
import { OpponentDetailPage } from './components/OpponentDetailPage';
import { OpponentsPage } from './components/OpponentsPage';
import { PeopleMatchups } from './components/PeopleMatchups';
import { RankProgressChart } from './components/RankProgressChart';
import { SortableTable, type Column } from './components/SortableTable';
import { TrendChart } from './components/TrendChart';
import { WinRateBar } from './components/WinRateBar';
import { AppShell } from './components/AppShell';
import { Section } from './components/Section';
import { LandAvailability } from './components/LandAvailability';
import { bestDeckMetric, formatPercent, metricCards } from './dashboardData';
import type { MetricDefinition } from './dashboardData';
import { formatCardName, formatDateTime, formatDay, formatDuration, formatHoursMinutes, formatNumber } from './format';
import { auditNavItems, resetNavItems,
  challengesNavItems, deckFinderNavItems, deckManagerNavItems, cardNavItems, deckNavItems, gameNavItems, gamesNavItems, decksNavItems, matchupNavItems, opponentNavItems,
  opponentsNavItems, liveNavItems, replayNavItems, reviewNavItems, settingsNavItems, streamKitNavItems } from './nav';
import { quickFilterPredicate, recentGameSelection } from './quickFilters';
import { groupRecentGames } from './matchRollup';
import { FormatQuickFilters } from './components/FormatQuickFilters';
import { RouteFiltersContext } from './routeFilters';
import {
  dashboardRouteHash,
  deckRouteHashWithFilters,
  gamesRouteHash,
  decksRouteHash,
  parseOpponentsRoute,
  parseAuditRoute,
  parseResetRoute,
  parseDeckFinderRoute,
  parseDeckManagerRoute,
  parseLiveRoute,
  parseSettingsRoute,
  parseStreamKitRoute,
  parseCardRoute,
  parseChallengesRoute,
  parseGamesRoute,
  parseDecksRoute,
  parseDashboardRouteFilters,
  parseDeckRoute,
  parseGameRoute,
  matchupRouteHash,
  parseMatchupRoute,
  parseOpponentRoute,
  parseReplayRoute,
  parseReviewRoute,
  reviewRouteHash,
} from './routes';
import { scrollToReturnPlace, takeReturnPlace } from './returnSection';
import { importOrReload, reloadIfBuildChanged } from './staleBuild';
import './styles.css';
import { HabitsSection } from './components/HabitsSection';

import { getInitialTheme, hasStoredTheme, persistTheme, systemTheme, type ThemeName } from './theme';

const loadReplayPage = () => import('./replay/components/ReplayPage');
// Opening it from a page left open across an update reloads the page; warming it up never does.
const ReplayPage = lazy(() => importOrReload(loadReplayPage));
const DeckManagerPage = lazy(() =>
  importOrReload(() => import('./components/DeckManagerPage')).then((m) => ({ default: m.DeckManagerPage })),
);
// Suspense can keep its fallback visible for ~300 ms even after this small
// chunk arrives. Mount it immediately so the local site and inventory reads
// can start, while still loading nothing for Finder on other routes.
function DeckFinderRoute() {
  const [page, setPage] = useState<typeof import('./components/DeckFinderPage') | 'failed' | null>(null);
  useEffect(() => {
    let active = true;
    void importOrReload(() => import('./components/DeckFinderPage')).then(
      (loaded) => { if (active) setPage(loaded); },
      () => { if (active) setPage('failed'); },
    );
    return () => { active = false; };
  }, []);
  if (page === 'failed') {
    return <p className="state-panel error-state" role="alert">Couldn't load Deck Finder. Reload the page to try again.</p>;
  }
  return page ? <page.DeckFinderPage /> : <p className="state-panel" role="status">Loading Deck Finder…</p>;
}

const SettingsPage = lazy(() =>
  importOrReload(() => import('./components/SettingsPage')).then((m) => ({ default: m.SettingsPage })),
);
const StreamKitSettings = lazy(() =>
  importOrReload(() => import('./components/StreamKitSettings')).then((m) => ({ default: m.StreamKitSettings })),
);
const ReviewPage = lazy(() =>
  importOrReload(() => import('./review/ReviewPage')).then((m) => ({ default: m.ReviewPage })),
);
const LiveLogPage = lazy(() =>
  importOrReload(() => import('./components/LiveLogPage')).then((m) => ({ default: m.LiveLogPage })),
);
const MatchupPage = lazy(() =>
  importOrReload(() => import('./components/MatchupPage')).then((m) => ({ default: m.MatchupPage })),
);
const DeckDetailPage = lazy(() =>
  importOrReload(() => import('./components/DeckDetailPage')).then((m) => ({ default: m.DeckDetailPage })),
);
const GameDetailPage = lazy(() =>
  importOrReload(() => import('./components/GameDetailPage')).then((m) => ({ default: m.GameDetailPage })),
);

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; snapshot: DashboardSnapshot; lastUpdated: string; refreshError?: string }
  | { status: 'error'; message: string };

const SNAPSHOT_REFRESH_MS = 20_000;
const DASHBOARD_TITLE = 'Performance Overview';

function readInitialTheme(): ThemeName {
  try {
    return getInitialTheme();
  } catch {
    return 'dark';
  }
}

function applyTheme(theme: ThemeName): void {
  try {
    persistTheme(theme);
  } catch {
    document.documentElement.dataset.theme = theme;
  }
}

function readHasStoredTheme(): boolean {
  try {
    return hasStoredTheme();
  } catch {
    return false;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}


function SetupCard() {
  return (
    <section className="setup-card" id="overview">
      <div className="setup-card-pips" aria-hidden="true">
        {['W', 'U', 'B', 'R', 'G'].map((color) => (
          <img key={color} alt="" height={28} src={`/icons/${color}.svg`} width={28} />
        ))}
      </div>
      <h3>No tracked games yet</h3>
      <p>
        You're all set — the tracker is running. Play a game of MTG Arena and it will show up
        here automatically when it finishes.
      </p>
      <p className="setup-card-hint">
        Keep the tracker running while you play. This page refreshes on its own.
      </p>
      <div className="setup-card-warning" role="alert">
        <strong>Games not showing up?</strong> The tracker can only see games when{' '}
        <strong>Detailed Logs</strong> are enabled in MTG Arena. In Arena, click the gear icon
        (top right) → <em>Adjust Options</em> → <em>Account</em> → check{' '}
        <em>"Detailed Logs (Plugin Support)"</em>, then restart Arena.
      </div>
    </section>
  );
}

/** Maps metric icon keys to lucide icons; icons inherit the card's colors. */
const METRIC_ICONS: Record<string, ReactNode> = {
  matches: <Swords />,
  wins: <Trophy />,
  losses: <HeartCrack />,
  winRate: <ChartNoAxesCombined />,
  winStreak: <Flame />,
  lossStreak: <TrendingDown />,
};

/** A Brawl metric card with its commander's art behind it. */
function BestDeckBar({
  metric,
  visual,
}: {
  metric: MetricDefinition;
  visual?: DeckRow['deck_visual'];
}) {
  return (
    <section className="best-deck-bar" aria-label={metric.label}>
      <ArtLayer className="best-deck-art" fallback={visual?.image_fallback_url} primary={visual?.image_url} />
      <span className="best-deck-label">{metric.label}</span>
      {metric.href ? (
        <a className="best-deck-name" href={metric.href}>
          {metric.value}
        </a>
      ) : (
        <span className="best-deck-name">{metric.value}</span>
      )}
      {metric.detail ? <span className="best-deck-detail">{metric.detail}</span> : null}
    </section>
  );
}

const playDrawColumns: Column<PlayDrawShareRow>[] = [
  {
    key: 'play_draw',
    // The panel heading already says "Play / Draw" — no need to repeat it.
    header: '',
    sortable: false,
    render: (row) =>
      row.play_draw === ON_THE_PLAY ? (
        <span className="text-play">Play</span>
      ) : row.play_draw === ON_THE_DRAW ? (
        <span className="text-drawside">Draw</span>
      ) : (
        (row.play_draw ?? 'Unknown')
      ),
  },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'avg_mulligans',
    header: 'Avg Mulligans',
    render: (row) => formatNumber(row.avg_mulligans),
    sortValue: (row) => row.avg_mulligans,
    numeric: true,
  },
  {
    key: 'share',
    header: '% of Games',
    render: (row) =>
      row.share == null ? (
        '—'
      ) : (
        <span className={row.play_draw === ON_THE_PLAY ? 'text-play' : 'text-drawside'}>
          {row.share.toFixed(1)}%
        </span>
      ),
    sortValue: (row) => row.share,
    numeric: true,
  },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const momentumColumns: Column<MomentumRow>[] = [
  { key: 'split', header: 'Split' },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'avg_mulligans',
    header: 'Avg Mulligans',
    render: (row) => formatNumber(row.avg_mulligans),
    sortValue: (row) => row.avg_mulligans,
    numeric: true,
  },
  {
    key: 'on_play_pct',
    header: 'On Play',
    render: (row) => formatPercent(row.on_play_pct),
    sortValue: (row) => row.on_play_pct,
    numeric: true,
  },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const combatSplitColumns: Column<CombatSplitRow>[] = [
  {
    key: 'split',
    header: 'Result',
    render: (row) => (
      <span className={row.split === 'Wins' ? 'result-label-win' : 'result-label-loss'}>
        {row.split}
      </span>
    ),
    // Ascending puts Wins first, matching the tinted card order up top.
    sortValue: (row) => (row.split === 'Wins' ? 0 : 1),
  },
  { key: 'games', header: 'Games', numeric: true },
  {
    key: 'avg_damage_dealt',
    header: 'Dmg Dealt',
    render: (row) => damageCell(row, row.avg_damage_dealt),
    sortValue: (row) => reliableDamage(row, row.avg_damage_dealt),
    numeric: true,
  },
  {
    key: 'avg_damage_taken',
    header: 'Dmg Taken',
    render: (row) => damageCell(row, row.avg_damage_taken),
    sortValue: (row) => reliableDamage(row, row.avg_damage_taken),
    numeric: true,
  },
  {
    key: 'avg_attack_steps',
    header: 'Attacks',
    render: (row) => formatNumber(row.avg_attack_steps),
    sortValue: (row) => row.avg_attack_steps,
    numeric: true,
  },
  {
    key: 'avg_life_gained',
    header: 'Life Gained',
    render: (row) => formatNumber(row.avg_life_gained),
    sortValue: (row) => row.avg_life_gained,
    numeric: true,
  },
  {
    key: 'avg_cards_drawn',
    header: 'Cards Drawn',
    render: (row) => formatNumber(row.avg_cards_drawn),
    sortValue: (row) => row.avg_cards_drawn,
    numeric: true,
  },
  {
    key: 'avg_cards_denied',
    header: 'Discarded + Milled',
    render: (row) => formatNumber(row.avg_cards_denied),
    sortValue: (row) => row.avg_cards_denied,
    numeric: true,
  },
  {
    key: 'avg_duration_seconds',
    header: 'Avg Game Time',
    render: (row) => formatDuration(row.avg_duration_seconds),
    sortValue: (row) => row.avg_duration_seconds ?? null,
    numeric: true,
  },
];

interface OutcomeReasonGroupRow {
  reason: string;
  games: number;
}

/** Share of a side's total, e.g. 289 of 431 → "67.1%". */
function formatShare(games: number, total: number): string {
  return total > 0 ? `${((100 * games) / total).toFixed(1)}%` : '—';
}

/** Split outcome reasons into win-condition and loss-condition lists. */
function groupOutcomeReasons(rows: OutcomeReasonRow[]): {
  wins: OutcomeReasonGroupRow[];
  losses: OutcomeReasonGroupRow[];
  winTotal: number;
  lossTotal: number;
} {
  const wins = rows
    .filter((row) => row.wins > 0)
    .map((row) => ({ reason: row.reason, games: row.wins }))
    .sort((a, b) => b.games - a.games);
  const losses = rows
    .filter((row) => row.losses > 0)
    .map((row) => ({ reason: row.reason, games: row.losses }))
    .sort((a, b) => b.games - a.games);
  return {
    wins,
    losses,
    winTotal: wins.reduce((sum, row) => sum + row.games, 0),
    lossTotal: losses.reduce((sum, row) => sum + row.games, 0),
  };
}

const openerLandColumns: Column<OpenerLandRow>[] = [
  { key: 'label', header: 'Kept Opener' },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'avg_mulligans',
    header: 'Avg Mulligans',
    render: (row) => formatNumber(row.avg_mulligans),
    sortValue: (row) => row.avg_mulligans,
    numeric: true,
  },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const yourCommanderColumns = makeCommanderColumns('Your Commander');
const facedCommanderColumns = makeCommanderColumns('Opponent Commander');

const recentColumns = makeRecentGameColumns({ returnHash: '#recent-games' });

/** "4 / 22": games on the play (teal) and on the draw (purple). */
function DayPlayDraw({ onPlay, onDraw }: { onPlay: number; onDraw: number }) {
  if (onPlay + onDraw === 0) return '—';
  return (
    <span title={`${onPlay} on the play, ${onDraw} on the draw`}>
      <span className="text-play">{onPlay}</span>
      {' / '}
      <span className="text-drawside">{onDraw}</span>
    </span>
  );
}

const dayColumns: Column<DayRow>[] = [
  {
    key: 'day',
    header: 'Day',
    render: (row) => formatDay(row.day),
    sortValue: (row) => row.day,
  },
  {
    key: 'duration_seconds',
    header: 'Time Played',
    // Summed game lengths, and how many separate stretches of play they came in.
    render: (row) => {
      const time = formatHoursMinutes(row.duration_seconds);
      if (!row.sittings) return time;
      return (
        <span title="A game an hour or more after the last one ended starts a new sitting">
          {time} · {row.sittings} {row.sittings === 1 ? 'sitting' : 'sittings'}
        </span>
      );
    },
    sortValue: (row) => row.duration_seconds,
  },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  { key: 'draws', header: 'Draws', numeric: true },
  {
    key: 'on_draw',
    header: 'Play / Draw',
    render: (row) => <DayPlayDraw onPlay={row.on_play ?? 0} onDraw={row.on_draw ?? 0} />,
    // Sorts by the share of games on the draw, so the rough days rise to the top.
    sortValue: (row) => {
      const known = (row.on_play ?? 0) + (row.on_draw ?? 0);
      return known ? (row.on_draw ?? 0) / known : null;
    },
    numeric: true,
  },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

export default function App() {
  const [theme, setTheme] = useState<ThemeName>(() => readInitialTheme());
  const themeChosenRef = useRef<boolean>(readHasStoredTheme());
  const [nameRevision, setNameRevision] = useState(0);
  const [filters, setFilters] = useState<SnapshotFilters>(() => parseDashboardRouteFilters(window.location.hash) ?? {});
  const [trendRange, setTrendRange] = useState('days:30');
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [routeHash, setRouteHash] = useState<string>(() => window.location.hash);
  const deckRoute = useMemo(() => parseDeckRoute(routeHash), [routeHash]);
  const gameRoute = useMemo(() => parseGameRoute(routeHash), [routeHash]);
  const cardRoute = useMemo(() => parseCardRoute(routeHash), [routeHash]);
  const opponentRoute = useMemo(() => parseOpponentRoute(routeHash), [routeHash]);
  const matchupRoute = useMemo(() => parseMatchupRoute(routeHash), [routeHash]);
  const auditRoute = useMemo(() => parseAuditRoute(routeHash), [routeHash]);
  const resetRoute = useMemo(() => parseResetRoute(routeHash), [routeHash]);
  const deckFinderRoute = useMemo(() => parseDeckFinderRoute(routeHash), [routeHash]);
  const deckManagerRoute = useMemo(() => parseDeckManagerRoute(routeHash), [routeHash]);
  const settingsRoute = useMemo(() => parseSettingsRoute(routeHash), [routeHash]);
  const [settingsSearchHost, setSettingsSearchHost] = useState<HTMLDivElement | null>(null);
  const streamKitRoute = useMemo(() => parseStreamKitRoute(routeHash), [routeHash]);
  const liveRoute = useMemo(() => parseLiveRoute(routeHash), [routeHash]);
  const replayRoute = useMemo(() => parseReplayRoute(routeHash), [routeHash]);
  // The player (three.js, ~1 MB) downloads on first use. Fetch it while the
  // Replay list is open so choosing a game does not wait for it.
  const onReplayList = Boolean(replayRoute && !replayRoute.gameId);
  useEffect(() => {
    if (!onReplayList) return;
    const timer = window.setTimeout(() => {
      void loadReplayPage().catch(() => {});
      // Warm the local Arena keyword index once per dashboard process.
      void fetch('/api/replay/warm').catch(() => {});
    }, 300);
    return () => window.clearTimeout(timer);
  }, [onReplayList]);
  const gamesRoute = useMemo(() => parseGamesRoute(routeHash), [routeHash]);
  const decksRoute = useMemo(() => parseDecksRoute(routeHash), [routeHash]);
  const opponentsRoute = useMemo(() => parseOpponentsRoute(routeHash), [routeHash]);
  const challengesRoute = useMemo(() => parseChallengesRoute(routeHash), [routeHash]);
  const reviewRoute = useMemo(() => parseReviewRoute(routeHash), [routeHash]);
  const deckName = deckRoute?.name ?? null;
  const gameId = gameRoute?.id ?? null;
  const cardName = cardRoute?.name ?? null;
  const deckRouteFilters = deckRoute?.filters ?? {};
  const activeRouteFilters = deckRoute ? deckRouteFilters : matchupRoute ? matchupRoute.filters : filters;
  const deckBackHref = deckRoute ? dashboardRouteHash(deckRoute.filters) : '#overview';
  const deckPageNavItems = useMemo(
    () =>
      deckRoute
        ? deckNavItems.map((item) =>
            item.id === 'back-to-dashboard' ? { ...item, route: dashboardRouteHash(deckRoute.filters) } : item,
          )
        : deckNavItems,
    [deckRoute],
  );
  const gamePageNavItems = useMemo(
    () =>
      gameRoute
        ? gameNavItems.map((item) =>
            item.id === 'back-to-dashboard' ? { ...item, route: gameRoute.returnHash } : item,
          )
        : gameNavItems,
    [gameRoute],
  );
  const cardPageNavItems = useMemo(
    () =>
      cardRoute
        ? cardNavItems.map((item) =>
            item.id === 'back-to-dashboard'
              ? {
                  ...item,
                  label: cardRoute.returnHash.startsWith('#/game/') ? '← Back to game' : cardRoute.returnHash === '#/deck-manager' ? '← Back to collection' : '← Back to dashboard',
                  route: cardRoute.returnHash,
                }
              : item,
          )
        : cardNavItems,
    [cardRoute],
  );

  useEffect(() => {
    let lastPage = window.location.hash.split('?')[0];
    function onHashChange() {
      const nextHash = window.location.hash;
      // Moving to another page is the moment to pick up a new build: a page
      // left open across an update cannot load its lazy parts any more.
      const page = nextHash.split('?')[0];
      if (page !== lastPage) {
        lastPage = page;
        void reloadIfBuildChanged();
      }
      setRouteHash(nextHash);
      const dashboardFilters = parseDashboardRouteFilters(nextHash);
      if (dashboardFilters) {
        setFilters(dashboardFilters);
      }
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (themeChosenRef.current) {
      applyTheme(theme);
    } else {
      // No explicit preference yet: reflect the theme without persisting it,
      // so the dashboard keeps following the OS setting.
      document.documentElement.dataset.theme = theme;
    }
  }, [theme]);

  useEffect(() => {
    // Follow OS theme changes live while the user has no explicit preference.
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: light)');
    function onSystemThemeChange() {
      try {
        if (!hasStoredTheme()) {
          setTheme(systemTheme());
        }
      } catch {
        // Ignore storage failures; the explicit toggle still works.
      }
    }
    media.addEventListener?.('change', onSystemThemeChange);
    return () => media.removeEventListener?.('change', onSystemThemeChange);
  }, []);

  useEffect(() => {
    if (
      deckRoute
      || gameRoute
      || cardRoute
      || opponentRoute
      || matchupRoute
      || auditRoute
      || resetRoute
      || deckFinderRoute
      || deckManagerRoute
      || settingsRoute
      || streamKitRoute
      || liveRoute
      || replayRoute
      || gamesRoute
      || decksRoute
      || opponentsRoute
      || challengesRoute
      || reviewRoute
      || loadState.status !== 'loaded'
      || !routeHash.startsWith('#')
    ) {
      return;
    }
    // Back from a page opened from Matchups lands where the link was, scrolled as it was.
    const place = takeReturnPlace();
    if (place) {
      scrollToReturnPlace(place.sectionId, place.offset);
      return;
    }
    const sectionId = routeHash.slice(1).split('?')[0];
    if (sectionId === 'overview') {
      window.scrollTo({ top: 0, left: 0 });
    } else if (sectionId && !sectionId.startsWith('/')) {
      document.getElementById(sectionId)?.scrollIntoView?.({ block: 'start' });
    }
  }, [auditRoute, cardRoute, challengesRoute, deckFinderRoute, deckManagerRoute, deckRoute, decksRoute, gameRoute, gamesRoute, liveRoute, loadState.status, matchupRoute, opponentRoute, opponentsRoute, replayRoute, resetRoute, reviewRoute, routeHash, settingsRoute, streamKitRoute]);

  useEffect(() => {
    if (replayRoute?.gameId) {
      // The replay player titles its own tab.
      return;
    }
    document.title = replayRoute
      ? pageTitle('Replay')
      : deckManagerRoute
      ? pageTitle('Deck Manager (Beta)')
      : deckRoute
      ? pageTitle(deckRoute.name)
      : gameRoute
        ? pageTitle('Game')
        : cardRoute
          ? pageTitle(cardRoute.name)
          : opponentRoute
            ? pageTitle(opponentRoute.name)
            : matchupRoute
            ? pageTitle(matchupRoute.name || 'Opponent deck')
            : auditRoute
              ? pageTitle('DB Health')
              : resetRoute
              ? pageTitle('Reset Tracker Data')
              : gamesRoute
                ? pageTitle('All Games')
                : decksRoute
                ? pageTitle('All Decks')
                : opponentsRoute
                  ? pageTitle('Opponents')
                  : challengesRoute
                  ? pageTitle('Challenges')
                  : reviewRoute
                  ? pageTitle('Review')
                  : deckFinderRoute
                    ? pageTitle('Deck Finder')
                    : streamKitRoute
                    ? pageTitle('Stream Kit')
                    : pageTitle('Overview');
  }, [auditRoute, resetRoute, deckRoute, gameRoute, gamesRoute, decksRoute, cardRoute, opponentRoute, matchupRoute, opponentsRoute, challengesRoute, reviewRoute, deckFinderRoute, deckManagerRoute, replayRoute, streamKitRoute]);

  useEffect(() => {
    // Live Scoreboard and Settings show nothing from the snapshot; without
    // them here the Overview kept refetching its 400 KB every 20 s there.
    if (deckManagerRoute || deckName || gameId || cardName || opponentRoute || matchupRoute || auditRoute || resetRoute || gamesRoute || decksRoute || opponentsRoute || challengesRoute || reviewRoute || deckFinderRoute || replayRoute || liveRoute || settingsRoute || streamKitRoute) {
      return;
    }
    let ignore = false;
    // A different view (including its trend range) starts with a full read.
    let previous: Awaited<ReturnType<typeof fetchDashboardSnapshot>> | undefined;
    let requestSequence = 0;
    let activeController: AbortController | null = null;

    async function loadSnapshot() {
      const sequence = requestSequence + 1;
      requestSequence = sequence;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      try {
        const result = await fetchDashboardSnapshot(filters, controller.signal, trendRange, previous);
        if (!ignore && sequence === requestSequence) {
          previous = result;
          setLoadState({ status: 'loaded', snapshot: result.snapshot, lastUpdated: new Date().toISOString() });
        }
      } catch (error: unknown) {
        if (!ignore && sequence === requestSequence && !isAbortError(error)) {
          const message = error instanceof Error ? error.message : 'Dashboard API failed';
          setLoadState((current) =>
            current.status === 'loaded' ? { ...current, refreshError: message } : { status: 'error', message },
          );
        }
      }
    }

    void loadSnapshot();
    const refreshId = window.setInterval(() => {
      if (!document.hidden) {
        void loadSnapshot();
      }
    }, SNAPSHOT_REFRESH_MS);

    return () => {
      ignore = true;
      activeController?.abort();
      window.clearInterval(refreshId);
    };
  }, [nameRevision, filters, trendRange, deckName, gameId, cardName, opponentRoute, matchupRoute, auditRoute, resetRoute, gamesRoute, decksRoute, opponentsRoute, challengesRoute, reviewRoute, deckFinderRoute, deckManagerRoute, replayRoute, liveRoute, settingsRoute, streamKitRoute]);

  const playerName =
    loadState.status === 'loaded' ? loadState.snapshot.summary.player_name : undefined;
  // Feedback can include the page, never a personalized heading or route parameters.
  const pageName = replayRoute ? 'Replay'
    : opponentsRoute ? 'Opponents'
    : challengesRoute ? 'Challenges'
    : reviewRoute ? 'Review'
    : gamesRoute ? 'All Games'
    : decksRoute ? 'All Decks'
    : auditRoute ? 'Database Health'
    : resetRoute ? 'Reset Tracker Data'
    : deckManagerRoute ? 'Deck Manager'
    : deckFinderRoute ? 'Deck Finder'
    : settingsRoute ? 'Settings'
    : streamKitRoute ? 'Stream Kit'
    : liveRoute ? 'Live Scoreboard'
    : cardName ? 'Card Details'
    : gameRoute ? 'Game Detail'
    : deckName ? 'Deck Details'
    : opponentRoute ? 'Opponent Information'
    : matchupRoute ? 'Matchup'
    : 'Overview';
  const dashboardTitle = playerName
    ? `${playerName}${playerName.endsWith('s') ? "'" : "'s"} Performance Overview`
    : DASHBOARD_TITLE;

  function chooseTheme(next: ThemeName) {
    themeChosenRef.current = true;
    setTheme(next);
  }

  function toggleTheme() {
    themeChosenRef.current = true;
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }

  const updateFilters = useCallback((nextFilters: SnapshotFilters) => {
    setFilters(nextFilters);
    // Keep the dashboard URL shareable/bookmarkable without triggering a
    // scroll jump or an extra hashchange round-trip.
    if (!deckRoute && !gameRoute && !cardRoute && !opponentRoute && !matchupRoute) {
      try {
        window.history.replaceState(null, '', dashboardRouteHash(nextFilters));
        setRouteHash(window.location.hash);
      } catch {
        // history API unavailable: fall back to plain state updates.
      }
    }
  }, [deckRoute, gameRoute, cardRoute, opponentRoute, matchupRoute]);
  const refreshNames = useCallback(() => setNameRevision((n) => n + 1), []);

  return (
    <RouteFiltersContext.Provider value={activeRouteFilters}>
      <AppShell
        theme={theme}
        search={settingsRoute ? <div className="card-search" ref={setSettingsSearchHost} /> : undefined}
        onToggleTheme={toggleTheme}
        navItems={
          replayRoute
            ? (replayRoute.gameId ? undefined : replayNavItems)
          : opponentsRoute
            ? opponentsNavItems
          : challengesRoute
            ? challengesNavItems
          : reviewRoute
            ? reviewNavItems
          : gamesRoute
            ? gamesNavItems
          : decksRoute
            ? decksNavItems
          : auditRoute
            ? auditNavItems
          : resetRoute
            ? resetNavItems
          : deckManagerRoute
            ? deckManagerNavItems
          : deckFinderRoute
            ? deckFinderNavItems
          : settingsRoute
            ? settingsNavItems
          : streamKitRoute
            ? streamKitNavItems
          : liveRoute
            ? liveNavItems
          : cardRoute
            ? cardPageNavItems
            : gameId
              ? gamePageNavItems
              : deckName
                ? deckPageNavItems
                : opponentRoute
                  ? opponentNavItems
                  : matchupRoute
                    ? matchupNavItems
                    : undefined
        }
        pageName={pageName}
        heading={pageName === 'Overview' ? dashboardTitle : cardName ? formatCardName(cardName) : pageName}
        headingBadge={deckManagerRoute ? <span className="deck-manager-beta deck-manager-heading-beta">Beta</span>
          : replayRoute ? <span className="deck-manager-beta deck-manager-heading-beta replay-heading-beta">Beta</span> : undefined}
        mainClassName={
          liveRoute ? 'live-page-main' : replayRoute?.gameId ? 'replay-page-main' :
            replayRoute ? 'replay-list-main' : gamesRoute || decksRoute ? 'list-page-main' : undefined
        }
      >
        <Suspense fallback={<p className="state-panel" role="status">Loading…</p>}>
          {replayRoute ? (
            replayRoute.gameId ? (
              <Suspense fallback={<div className="replay-loading">Loading replay…</div>}>
                <ReplayPage
                  key={replayRoute.gameId}
                  at={replayRoute.at}
                  row={replayRoute.row}
                  step={replayRoute.step}
                  turn={replayRoute.turn}
                  gameId={replayRoute.gameId}
                  returnHash={replayRoute.returnHash}
                  exportSpeed={replayRoute.exportSpeed}
                  exportClip={replayRoute.exportClip}
                  exportHide={replayRoute.exportHide === true}
                  exportName={replayRoute.exportName ?? null}
                />
              </Suspense>
            ) : (
              <ReplayListPage />
            )
          ) : opponentsRoute ? (
            <OpponentsPage />
          ) : challengesRoute ? (
            <ChallengesPage />
          ) : reviewRoute ? (
            <ReviewPage key={reviewRouteHash(reviewRoute)} route={reviewRoute} />
          ) : gamesRoute ? (
            <GamesPage
              filters={gamesRoute.filters}
              onFiltersChange={(nextFilters) => {
                window.location.hash = gamesRouteHash(nextFilters);
              }}
            />
          ) : decksRoute ? (
            <AllDecksPage
              filters={decksRoute.filters}
              onFiltersChange={(nextFilters) => {
                window.location.hash = decksRouteHash(nextFilters);
              }}
            />
          ) : auditRoute ? (
            <AuditPage />
          ) : resetRoute ? (
            <ResetPage />
          ) : deckManagerRoute ? (
            <DeckManagerPage />
          ) : deckFinderRoute ? (
            <DeckFinderRoute />
          ) : settingsRoute ? (
            <SettingsPage theme={theme} onThemeChange={chooseTheme} searchHost={settingsSearchHost} />
          ) : streamKitRoute ? (
            <StreamKitSettings />
          ) : liveRoute ? (
            <LiveLogPage />
          ) : cardRoute ? (
            <CardDetailPage
              key={`${cardRoute.name}-${cardRoute.returnHash}`}
              backHref={cardRoute.returnHash}
              cardName={cardRoute.name}
              filters={cardRoute.filters}
            />
          ) : gameRoute ? (
            <GameDetailPage
              key={gameRoute.id}
              backHref={gameRoute.returnHash}
              focusId={gameRoute.focusId}
              focusTurn={gameRoute.turn}
              gameId={gameRoute.id}
              openShare={gameRoute.share === true}
            />
          ) : deckName ? (
            <DeckDetailPage
              key={`${deckName}-${deckBackHref}`}
              backHref={deckBackHref}
              deckName={deckName}
              filters={deckRouteFilters}
              onFiltersChange={(nextFilters) => {
                window.location.hash = deckRouteHashWithFilters(deckName, nextFilters);
              }}
            />
          ) : opponentRoute ? (
            <OpponentDetailPage key={opponentRoute.name} filters={opponentRoute.filters} opponentName={opponentRoute.name} />
          ) : matchupRoute ? (
            <MatchupPage key={matchupRouteHash(matchupRoute.name, { group: matchupRoute.group, filters: matchupRoute.filters })} route={matchupRoute} />
          ) : (
            <>
              {loadState.status === 'loading' ? <p className="state-panel">Loading dashboard snapshot...</p> : null}
              {loadState.status === 'error' ? (
                <div className="state-panel error-state" role="alert">
                  {loadState.message}
                </div>
              ) : null}
              {loadState.status === 'loaded' ? (
                <>
                  <div className={loadState.refreshError ? 'refresh-status refresh-status-error' : 'refresh-status'} role="status">
                    {loadState.refreshError
                      ? `Latest refresh failed: ${loadState.refreshError}. Showing last dashboard snapshot.`
                      : `Updated ${formatDateTime(loadState.lastUpdated)}`}
                  </div>
                  <Dashboard
                    filters={filters}
                    onFiltersChange={updateFilters}
                    onNameChanged={refreshNames}
                    snapshot={loadState.snapshot}
                    trendRange={trendRange}
                    onTrendRangeChange={setTrendRange}
                  />
                </>
              ) : null}
            </>
          )}
        </Suspense>
      </AppShell>
    </RouteFiltersContext.Provider>
  );
}

const Dashboard = memo(function Dashboard({
  filters,
  onFiltersChange,
  onNameChanged,
  snapshot,
  trendRange,
  onTrendRangeChange,
}: {
  filters: SnapshotFilters;
  onFiltersChange: (filters: SnapshotFilters) => void;
  onNameChanged: () => void;
  snapshot: DashboardSnapshot;
  trendRange: string;
  onTrendRangeChange: (range: string) => void;
}) {
  const seasons = snapshot.filter_options.rank_seasons ?? [];
  const rankFiltered = Boolean(filters.deck || filters.format || filters.days || filters.since || filters.until);
  const [deckSearch, setDeckSearch] = useState('');
  // The Decks table's color picker: exact combinations, '' for any.
  const [deckColors, setDeckColors] = useState('');
  const [minGames, setMinGames] = useState(0);
  const [deckSort, setDeckSort] = useState<DeckSort>(readDeckSort);
  const changeDeckSort = (sort: DeckSort) => {
    setDeckSort(sort);
    storeDeckSort(sort);
  };
  const deckSortId = deckSortOptionId(deckSort);
  const [recentQuickFilter, setRecentQuickFilter] = useState('all');
  const topOpponents = snapshot.top_opponents ?? [];
  const deckColorOptions = useMemo(() => countColorOptions(snapshot.decks.map((row) => row.colors)), [snapshot.decks]);
  // A picked combination no deck in view has any more (a filter changed) is no filter.
  const pickedDeckColors = deckColorOptions.some((option) => option.value === deckColors) ? deckColors : '';
  const filteredDecks = useMemo(() => {
    const combatByDeck = new Map((snapshot.combat_decks ?? []).map((row) => [row.deck_name, row]));
    const merged = snapshot.decks.map((row) => ({ ...combatByDeck.get(row.deck_name), ...row }));
    const query = deckSearch.trim().toLocaleLowerCase();
    return merged.filter(
      (row) => row.games >= minGames && hasColors(row.colors, pickedDeckColors)
        && (!query || row.deck_name.toLocaleLowerCase().includes(query)),
    );
  }, [deckSearch, minGames, pickedDeckColors, snapshot.combat_decks, snapshot.decks]);
  const recentGames = useMemo(() => {
    const qualityByGame = new Map(snapshot.draw_quality.map((row) => [row.game_id, row]));
    return snapshot.recent.map((row) => {
      const quality = qualityByGame.get(row.game_id);
      const aggregateManaScrew =
        quality?.cards_seen !== null &&
        quality?.cards_seen !== undefined &&
        quality.cards_seen >= 10 &&
        quality?.lands_seen !== null &&
        quality?.lands_seen !== undefined &&
        quality.lands_seen <= 2;
      return {
        ...row,
        cards_seen: quality?.cards_seen ?? null,
        lands_seen: quality?.lands_seen ?? null,
        land_seen_pct: quality?.land_seen_pct ?? null,
        is_screw: Boolean(row.is_screw) || aggregateManaScrew,
      };
    });
  }, [snapshot.draw_quality, snapshot.recent]);

  const outcomeGroups = useMemo(
    () => groupOutcomeReasons(snapshot.outcome_reasons ?? []),
    [snapshot.outcome_reasons],
  );

  const filteredRecentGames = useMemo(() => {
    const matches = quickFilterPredicate(recentQuickFilter);
    return groupRecentGames(
      recentGames.filter((row) => matches(row.format_label.toLocaleLowerCase())),
    );
  }, [recentGames, recentQuickFilter]);
  const recentRange = recentGames.length === 1 ? 'last game' : `last ${recentGames.length} games`;
  const recentSelection = recentGameSelection(recentQuickFilter);

  return (
    <>
      {snapshot.summary.games === 0 ? (
        <SetupCard />
      ) : (
        <>
      <FilterBar filters={filters} onChange={onFiltersChange} options={snapshot.filter_options} />

      <section className="overview-section" id="overview" aria-label="Overview">
        <section className="metric-grid" aria-label="Overview metrics">
          {metricCards(snapshot).map((metric) => (
            <MetricCard
              key={metric.label}
              detail={metric.detail}
              href={metric.href}
              icon={metric.iconName ? METRIC_ICONS[metric.iconName] : undefined}
              label={metric.label}
              tone={metric.tone}
              value={metric.value}
            />
          ))}
        </section>
        <BestDeckBar
          metric={bestDeckMetric(snapshot, filters)}
          visual={
            snapshot.decks.find(
              (deck) => deck.deck_name === bestDeckMetric(snapshot, filters).value,
            )?.deck_visual
          }
        />
        <div className="overview-analytics">
          <section className="overview-panel" aria-labelledby="overview-wvl-title">
            <div className="section-heading">
              <div>
                <h3 id="overview-wvl-title">Wins vs Losses</h3>
                <p className="section-description">
                  How your games look when you win compared to when you lose. Per game.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Combat splits by result"
              columns={combatSplitColumns}
              getRowKey={(row) => row.split}
              rows={snapshot.combat_split ?? []}
            />
          </section>
        </div>
        <div className="overview-analytics overview-analytics-wide">
          <section className="overview-panel" aria-labelledby="overview-play-draw-title">
            <div className="section-heading">
              <div>
                <h3 id="overview-play-draw-title">Play / Draw</h3>
                <p className="section-description">
                  Your record when you started on the play versus on the draw.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Play and draw performance"
              columns={playDrawColumns}
              getRowKey={(row) => row.play_draw ?? 'unknown'}
              rows={withPlayDrawShare(snapshot.play_draw)}
            />
          </section>
          <section className="overview-panel" aria-labelledby="overview-momentum-title">
            <div className="section-heading">
              <div>
                <h3 id="overview-momentum-title">Momentum</h3>
                <p className="section-description">
                  Next-game results after wins and losses, including mulligans and on-play percentage.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Momentum splits"
              columns={momentumColumns}
              getRowKey={(row) => row.split}
              rows={snapshot.momentum}
            />
          </section>
        </div>
        <div className="overview-analytics">
          <section className="overview-panel" aria-labelledby="outcomes-reasons-title">
            <div className="section-heading">
              <div>
                <h3 id="outcomes-reasons-title">How Games End</h3>
                <p className="section-description">
                  Individual games — a Bo3 contributes each of its games, so totals run above the
                  match-level cards up top.
                </p>
              </div>
            </div>
            <div className="outcome-reason-pair">
              <div className="table-wrap" role="region" aria-label="How wins end" tabIndex={0}>
                <table className="outcome-reason-grid">
                  <caption>How wins end</caption>
                  <tbody>
                    <tr className="outcome-group-row outcome-group-row-win">
                      <th colSpan={2} scope="colgroup">
                        Wins
                      </th>
                    </tr>
                    {outcomeGroups.wins.map((row) => (
                      <tr key={`win-${row.reason}`}>
                        <td>{row.reason.replaceAll('_', ' ')}</td>
                        <td className="num">
                          {formatNumber(row.games)}
                          <span className="outcome-reason-pct">
                            {' '}
                            ({formatShare(row.games, outcomeGroups.winTotal)})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="table-wrap" role="region" aria-label="How losses end" tabIndex={0}>
                <table className="outcome-reason-grid">
                  <caption>How losses end</caption>
                  <tbody>
                    <tr className="outcome-group-row outcome-group-row-loss">
                      <th colSpan={2} scope="colgroup">
                        Losses
                      </th>
                    </tr>
                    {outcomeGroups.losses.map((row) => (
                      <tr key={`loss-${row.reason}`}>
                        <td>{row.reason.replaceAll('_', ' ')}</td>
                        <td className="num">
                          {formatNumber(row.games)}
                          <span className="outcome-reason-pct">
                            {' '}
                            ({formatShare(row.games, outcomeGroups.lossTotal)})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
          <section className="overview-panel" aria-labelledby="outcomes-opener-title">
            <div className="section-heading">
              <div>
                <h3 id="outcomes-opener-title">Kept Opener Lands</h3>
                <p className="section-description">
                  Results by how many lands were in the opening hand you kept.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Win rate by lands in kept opening hand"
              columns={openerLandColumns}
              getRowKey={(row) => row.label}
              rows={snapshot.opener_lands ?? []}
            />
          </section>
        </div>
      </section>

      <Section
        id="trend"
        title="Win Rate Trend"
        headingAction={
          <select aria-label="Range" value={trendRange} onChange={event => onTrendRangeChange(event.target.value)}>
            <optgroup label="By time">
              <option value="days:1">Day</option>
              <option value="days:7">7 days</option>
              <option value="days:30">30 days</option>
              <option value="days:60">60 days</option>
              <option value="days:90">90 days</option>
              <option value="days:0">All time</option>
            </optgroup>
            <optgroup label="By games">
              <option value="games:10">Last 10 games</option>
              <option value="games:25">Last 25 games</option>
              <option value="games:50">Last 50 games</option>
              <option value="games:100">Last 100 games</option>
            </optgroup>
          </select>
        }
      >
        <div className="trend-layout">
          <TrendChart
            rows={snapshot.trend}
            visibleGames={trendRange.startsWith('games:') ? Number(trendRange.slice(6)) : undefined}
            showSummary
          />
        </div>
      </Section>

      <Section
        id="rank-progress"
        title="Constructed Ranked"
        description={rankFiltered
          ? 'Rank shows the full season. Records and streaks follow Overview filters. Best-of-3 counts once, and Competitive Brawl is included.'
          : 'Includes Competitive Brawl. Best-of-3 counts as one match.'}
        headingAction={seasons.length > 0 && (
          <select aria-label="Season" value={filters.season === seasons[0] ? '' : filters.season ?? ''}
            onChange={event => onFiltersChange({
              ...filters,
              season: event.target.value ? Number(event.target.value) : undefined,
            })}>
            <option value="">Season {seasons[0]}</option>
            {seasons.slice(1).map(season => <option key={season} value={season}>Season {season}</option>)}
          </select>
        )}
      >
        <RankProgressChart
          rows={snapshot.rank_progress ?? []}
          season={snapshot.ranked_season_summary}
          all={snapshot.ranked_summary}
          filtered={rankFiltered}
          latestSeason={!filters.season || filters.season === seasons[0]}
        />
      </Section>

      <Section
        id="recent-games"
        title="Recent Games"
        description={recentGames.length > 1 ? `Your ${recentRange}, grouped by match.` : undefined}
      >
        <FormatQuickFilters value={recentQuickFilter} onChange={setRecentQuickFilter} />
        <SortableTable
          caption="Recent games"
          emptyMessage={recentGames.length && recentQuickFilter !== 'all'
            ? `No ${recentSelection} in your ${recentRange}.`
            : 'No recent games match your filters.'}
          fit
          columns={recentColumns}
          pageSize={15}
          paginationKey={recentQuickFilter}
          getRowKey={(row) => (row.match_row ? `match:${row.match_id}` : row.game_id)}
          getSubRows={(row) => row.sub_games}
          renderDetailRow={(row) =>
            row.match_row && row.match_wins !== null && row.match_wins !== undefined ? (
              // The flyout also explains results that differ from the game score.
              <MatchRecordDetail row={row} />
            ) : !row.match_row && (row.player_commander || row.opponent_commander) ? (
              <CommanderLine
                opponent={commandersFromJoined(row.opponent_commander)}
                opponentColors={row.opponent_commander_colors}
                you={commandersFromJoined(row.player_commander)}
                yourColors={row.player_commander_colors}
              />
            ) : null
          }
          initialSort={{ key: 'started_at', direction: 'desc' }}
          rows={filteredRecentGames}
        />
        <p className="section-footer-link">
          <a className="table-link" href={gamesRouteHash({ ...filters, quick: recentQuickFilter })}>
            View all {recentSelection} →
          </a>
        </p>
      </Section>

      <Section
        id="decks"
        title="Decks"
        description="Compare your decks by record, playstyle, and combat stats."
      >
        <div className="table-filter table-filter-row">
          <div className="table-filter-controls">
            <input
              type="search"
              aria-label="Search decks"
              value={deckSearch}
              onChange={(event) => setDeckSearch(event.target.value)}
              placeholder="Search decks"
            />
            <select
              aria-label="Sort decks"
              value={deckSortId}
              onChange={(event) => {
                const option = DECK_SORT_OPTIONS.find((item) => item.id === event.target.value);
                if (option) {
                  changeDeckSort(option.sort);
                }
              }}
            >
              {DECK_SORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
              {deckSortId === 'column' ? (
                <option value="column" disabled>
                  {columnSortLabel(deckSort)}
                </option>
              ) : null}
            </select>
            <ColorSelect
              label="Deck colors"
              unit="deck"
              options={deckColorOptions}
              value={pickedDeckColors}
              onChange={setDeckColors}
            />
            <DeckMinimumGames value={minGames} onChange={setMinGames} />
          </div>
          <WildcardStrip inventory={snapshot.inventory} />
        </div>
        <DeckTable
          caption="Deck performance"
          emptyMessage={minGames ? 'No decks match these filters. Try a lower minimum.' : undefined}
          sort={deckSort}
          onSortChange={changeDeckSort}
          pageSize={10}
          paginationKey={`${deckSearch.trim().toLocaleLowerCase()}:${pickedDeckColors}:${minGames}:${dashboardRouteHash(filters)}:${deckSortId}`}
          rows={filteredDecks}
        />
        <p className="section-footer-link">
          <a className="table-link" href={decksRouteHash({ ...filters, deck: undefined, minGames })}>
            View all decks →
          </a>
        </p>
      </Section>

      <OpponentsSection
        onNameChanged={onNameChanged}
        matchups={snapshot.matchups}
        matchupDecks={snapshot.matchup_decks}
        opponentColors={snapshot.opponent_colors}
        opponentColorDecks={snapshot.opponent_color_decks}
        filters={filters}
        people={<PeopleMatchups top={topOpponents} total={snapshot.opponents_total} filters={filters} />}
      />

      <LandAvailability profile={snapshot.land_profile} rows={snapshot.mana_readiness ?? []} />

      <HabitsSection schedule={snapshot.schedule} fatigue={snapshot.fatigue} filters={filters} />

      <Section
        id="brawl"
        title="Brawl"
        description="Commander win rates from your Brawl games — the commander is visible from the opening hand, so every tracked Brawl game counts."
      >
        {(snapshot.brawl?.games ?? 0) === 0 &&
        (snapshot.your_commanders ?? []).length === 0 &&
        (snapshot.faced_commanders ?? []).length === 0 ? (
          <p className="empty-state">
            No Brawl games tracked yet. Queue into Brawl or Standard Brawl and your commander
            records show up here.
          </p>
        ) : (
          <>
            {snapshot.brawl && snapshot.brawl.games > 0 ? (
              <BrawlSummary
                facedCommanders={snapshot.faced_commanders ?? []}
                summary={snapshot.brawl}
                yourCommanders={snapshot.your_commanders ?? []}
              />
            ) : null}
            <div className="section-heading">
              <div>
                <h3>Your Commanders</h3>
                <p className="section-description">
                  Record with each commander you brought to the ladder. Partner commanders count
                  under each partner.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Record by your commander"
              columns={yourCommanderColumns}
              getRowKey={(row) => row.commander}
              initialSort={{ key: 'games', direction: 'desc' }}
              pageSize={8}
              rows={snapshot.your_commanders ?? []}
            />
            <div className="section-heading">
              <div>
                <h3>Faced Commanders</h3>
                <p className="section-description">
                  The commanders your opponents brought, and your record against each.
                </p>
              </div>
            </div>
            <SortableTable
              caption="Record against opponent commanders"
              columns={facedCommanderColumns}
              getRowKey={(row) => row.commander}
              initialSort={{ key: 'games', direction: 'desc' }}
              pageSize={8}
              rows={snapshot.faced_commanders ?? []}
            />
          </>
        )}
      </Section>

      <FormatsTable rows={snapshot.formats} filters={filters} />

      <Section id="days" title="Days" description="Every day you played, with its games and record. A game belongs to the day it started, by your computer's clock.">
        <SortableTable
          caption="Days played"
          columns={dayColumns}
          pageSize={15}
          paginationControls="full"
          paginationKey={dashboardRouteHash(filters)}
          getRowKey={(row) => row.day}
          initialSort={{ key: 'day', direction: 'desc' }}
          rows={snapshot.days_played ?? []}
        />
      </Section>
        </>
      )}
    </>
  );
});
