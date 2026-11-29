import { ChartNoAxesCombined, Flame, HeartCrack, Swords, TrendingDown, Trophy } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { pageTitle } from './branding';
import {
  fetchDashboardSnapshot,
  type CombatDeckRow,
  type CombatSplitRow,
  type CommanderRow,
  type DashboardSnapshot,
  type DeckRow,
  type FatigueRow,
  type OpenerLandRow,
  type OutcomeReasonRow,
  type ScheduleRow,
  type DrawQualityRow,
  type MatchLevelSummary,
  type MomentumRow,
  type TopOpponentRow,
  type RecentGameRow,
  type DayRow,
  type SnapshotFilters,
} from './api';
import { ON_THE_DRAW, ON_THE_PLAY, withPlayDrawShare, type PlayDrawShareRow } from './playDrawShare';
import { lazy, Suspense } from 'react';
import { Badge } from './components/Badge';
import { DrawStatusBadge } from './components/DrawStatusBadge';
import { drawStatusSortValue } from './drawStatus';
import { ReplayListPage } from './components/ReplayListPage';
import { ReplayLink } from './components/ReplayLink';
import { CardDetailPage } from './components/CardDetailPage';
import { ColorPips } from './components/ColorPips';
import { makeCommanderColumns } from './commanderColumns';
import { commanderArtUrl } from './commanderArt';
import { DeckDetailPage } from './components/DeckDetailPage';
import { DeckLink } from './components/DeckLink';
import { DeckVisual } from './components/DeckVisual';
import { FilterBar } from './components/FilterBar';
import { FormatsTable } from './components/FormatsTable';
import { OpponentsSection } from './components/OpponentsSection';
import { GameDetailPage } from './components/GameDetailPage';
import { ChallengesPage } from './components/ChallengesPage';
import { GamesPage } from './components/GamesPage';
import { DeckFinderPage } from './components/DeckFinderPage';
import { DeckManagerPage } from './components/DeckManagerPage';
import { LiveLogPage } from './components/LiveLogPage';
import { SettingsPage } from './components/SettingsPage';
import { StreamKitSettings } from './components/StreamKitSettings';
import { MetricCard } from './components/MetricCard';
import { WildcardStrip } from './components/WildcardStrip';
import { AuditPage } from './components/AuditPage';
import { ResetPage } from './components/ResetPage';
import { MatchupPage } from './components/MatchupPage';
import { OpponentDetailPage } from './components/OpponentDetailPage';
import { OpponentsPage } from './components/OpponentsPage';
import { OpponentLink } from './components/OpponentLink';
import { RankProgressChart } from './components/RankProgressChart';
import { SortableTable, type Column, type TableSort } from './components/SortableTable';
import { TrendChart } from './components/TrendChart';
import { WinRateBar } from './components/WinRateBar';
import { AppShell } from './components/AppShell';
import { Section } from './components/Section';
import { ManaReadinessTable } from './components/ManaReadinessTable';
import { bestDeckMetric, formatPercent, metricCards } from './dashboardData';
import type { MetricDefinition } from './dashboardData';
import { formatCardName, formatDateTime, formatDay, formatDuration, formatHoursMinutes, formatNumber, formatTimeAgo, outcomeLabel, outcomeTone, shortFormatLabel } from './format';
import { auditNavItems, resetNavItems,
  challengesNavItems, deckFinderNavItems, deckManagerNavItems, cardNavItems, deckNavItems, gameNavItems, gamesNavItems, matchupNavItems, opponentNavItems,
  opponentsNavItems, liveNavItems, replayNavItems, settingsNavItems, streamKitNavItems } from './nav';
import { quickFilterPredicate } from './quickFilters';
import { FormatQuickFilters } from './components/FormatQuickFilters';
import { RouteFiltersContext } from './routeFilters';
import {
  dashboardRouteHash,
  deckRouteHashWithFilters,
  gameRouteHash,
  gamesRouteHash,
  parseOpponentsRoute,
  OPPONENTS_ROUTE_HASH,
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
  parseDashboardRouteFilters,
  parseDeckRoute,
  parseGameRoute,
  parseMatchupRoute,
  parseOpponentRoute,
  parseReplayRoute,
} from './routes';
import { takeReturnSection } from './returnSection';
import './styles.css';

const loadReplayPage = () => import('./replay/components/ReplayPage');
const ReplayPage = lazy(loadReplayPage);
import { getInitialTheme, hasStoredTheme, persistTheme, systemTheme, type ThemeName } from './theme';

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; snapshot: DashboardSnapshot; lastUpdated: string; refreshError?: string }
  | { status: 'error'; message: string };

type RecentGameWithDrawQuality = RecentGameRow &
  Pick<DrawQualityRow, 'cards_seen' | 'lands_seen' | 'land_seen_pct'> & {
    /** True for a synthetic Bo3 match rollup row. */
    match_row?: boolean;
    /** "Game N" label on the per-game sub-rows of a match rollup. */
    game_label?: string;
    /** The games of a Bo3 match, nested under its rollup row. */
    sub_games?: RecentGameWithDrawQuality[];
  };

/** Time of day only — the match rollup row already shows the date. */
function formatTimeOnly(value: string): string {
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) {
    return formatDateTime(value);
  }
  return stamp.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** WUBRG-ordered union of opponent color strings ("C" only when everything
    seen was colorless — it's noise next to real colors). */
function unionColors(values: Array<string | undefined>): string {
  const seen = new Set(values.flatMap((value) => (value ? value.split('') : [])));
  const colored = ['W', 'U', 'B', 'R', 'G']
    .filter((color) => seen.has(color))
    .join('');
  if (colored) {
    return colored;
  }
  return seen.has('C') ? 'C' : '';
}

function sumOrNull(values: Array<number | null | undefined>): number | null {
  const present = values.filter((value): value is number => value !== null && value !== undefined);
  return present.length ? present.reduce((total, value) => total + value, 0) : null;
}

/**
 * Collapse the games of each Bo3 match into one rollup row with the
 * individual games nested beneath it. Bo1 games pass through untouched.
 */
function groupRecentGames(rows: RecentGameWithDrawQuality[]): RecentGameWithDrawQuality[] {
  const grouped: RecentGameWithDrawQuality[] = [];
  const matchRowByMatchId = new Map<string, RecentGameWithDrawQuality>();
  for (const row of rows) {
    const matchId = row.match_id;
    if (!matchId || (row.best_of ?? 1) <= 1) {
      grouped.push(row);
      continue;
    }
    const subRow = { ...row, game_label: `Game ${row.game_number ?? '?'}` };
    const existing = matchRowByMatchId.get(matchId);
    if (existing?.sub_games) {
      existing.sub_games.push(subRow);
      continue;
    }
    const matchRow: RecentGameWithDrawQuality = { ...row, match_row: true, sub_games: [subRow] };
    matchRowByMatchId.set(matchId, matchRow);
    grouped.push(matchRow);
  }
  for (const matchRow of matchRowByMatchId.values()) {
    const games = (matchRow.sub_games ?? []).sort(
      (a, b) => (a.game_number ?? 0) - (b.game_number ?? 0),
    );
    matchRow.sub_games = games;
    const first = games[0];
    const wins = matchRow.match_wins ?? 0;
    const losses = matchRow.match_losses ?? 0;
    Object.assign(matchRow, {
      game_id: first?.game_id ?? matchRow.game_id,
      started_at: first?.started_at ?? matchRow.started_at,
      outcome: wins === losses ? matchRow.outcome : wins > losses ? 'win' : 'loss',
      opp_colors: unionColors(games.map((game) => game.opp_colors)),
      mulligans: sumOrNull(games.map((game) => game.mulligans)),
      total_turns: sumOrNull(games.map((game) => game.total_turns)),
      duration_seconds: sumOrNull(games.map((game) => game.duration_seconds)),
      cards_seen: sumOrNull(games.map((game) => game.cards_seen)),
      lands_seen: sumOrNull(games.map((game) => game.lands_seen)),
      is_flood: games.some((game) => game.is_flood),
      is_screw: games.some((game) => game.is_screw),
      is_land_streak: games.some((game) => game.is_land_streak),
    });
    const cards = matchRow.cards_seen;
    const lands = matchRow.lands_seen;
    matchRow.land_seen_pct = cards && lands !== null ? (100 * lands) / cards : null;
  }
  return grouped;
}

const SNAPSHOT_REFRESH_MS = 20_000;
const DASHBOARD_TITLE = 'Performance Overview';

function formatLandsSeen(
  landsSeen: number | null | undefined,
  landSeenPct: number | null | undefined,
): string {
  const count = formatNumber(landsSeen);
  return landSeenPct === null || landSeenPct === undefined
    ? count
    : `${count} (${Math.ceil(landSeenPct)}%)`;
}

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

/** Six ranked stat cards — shared by the lifetime and per-season rows. */
function rankedMetricCards(summary: MatchLevelSummary, matchesLabel: string): ReactNode {
  return (
    <>
      <MetricCard
        icon={METRIC_ICONS.matches}
        label={matchesLabel}
        value={formatNumber(summary.matches)}
      />
      <MetricCard icon={METRIC_ICONS.wins} label="Wins" tone="win" value={formatNumber(summary.wins)} />
      <MetricCard
        icon={METRIC_ICONS.losses}
        label="Losses"
        tone="loss"
        value={formatNumber(summary.losses)}
      />
      <MetricCard icon={METRIC_ICONS.winRate} label="Win Rate" value={formatPercent(summary.win_rate)} />
      <MetricCard
        icon={METRIC_ICONS.winStreak}
        label="Longest Win Streak"
        value={formatNumber(summary.longest_win)}
      />
      <MetricCard
        icon={METRIC_ICONS.lossStreak}
        label="Longest Loss Streak"
        value={formatNumber(summary.longest_loss)}
      />
    </>
  );
}


function BestDeckBar({
  metric,
  visual,
}: {
  metric: MetricDefinition;
  visual?: DeckRow['deck_visual'];
}) {
  return (
    <section className="best-deck-bar" aria-label={metric.label}>
      {visual?.image_url ? (
        <div
          className="best-deck-art"
          style={{ backgroundImage: `url(${visual.image_url})` }}
          aria-hidden="true"
        />
      ) : null}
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

type DeckWithCombatRow = DeckRow & Partial<CombatDeckRow>;

type DeckSort = TableSort<DeckWithCombatRow>;

const DECK_SORT_STORAGE_KEY = 'tapps.overview.deckSort';

// The Decks table's sort dropdown. Column headers still sort too; a header
// sort that matches none of these shows as "Column: <header>".
const DECK_SORT_OPTIONS: { id: string; label: string; sort: DeckSort }[] = [
  { id: 'games-desc', label: 'Most played', sort: { key: 'games', direction: 'desc' } },
  { id: 'recent-desc', label: 'Recently played', sort: { key: 'last_played', direction: 'desc' } },
  { id: 'name-asc', label: 'Name A–Z', sort: { key: 'deck_visual', direction: 'asc' } },
  { id: 'name-desc', label: 'Name Z–A', sort: { key: 'deck_visual', direction: 'desc' } },
  { id: 'winrate-desc', label: 'Highest win rate', sort: { key: 'win_rate', direction: 'desc' } },
];

function readDeckSort(): DeckSort {
  const fallback = DECK_SORT_OPTIONS[0].sort;
  try {
    const parsed = JSON.parse(localStorage.getItem(DECK_SORT_STORAGE_KEY) ?? 'null') as DeckSort | null;
    const validKey =
      parsed?.key === 'last_played' || deckColumns.some((column) => column.key === parsed?.key);
    if (parsed && validKey && (parsed.direction === 'asc' || parsed.direction === 'desc')) {
      return { key: parsed.key, direction: parsed.direction };
    }
  } catch {
    // Fall back to the default sort.
  }
  return fallback;
}

function storeDeckSort(sort: DeckSort): void {
  try {
    localStorage.setItem(DECK_SORT_STORAGE_KEY, JSON.stringify(sort));
  } catch {
    // Persistence is best-effort only.
  }
}

function deckSortOptionId(sort: DeckSort): string {
  return (
    DECK_SORT_OPTIONS.find(
      (option) => option.sort.key === sort.key && option.sort.direction === sort.direction,
    )?.id ?? 'column'
  );
}

function renderDeckCell(row: DeckWithCombatRow, showLastPlayed: boolean) {
  const lastPlayed = showLastPlayed && row.last_played ? formatTimeAgo(row.last_played) : null;
  return (
    <div className="deck-cell">
      <DeckVisual deckName={row.deck_name} visual={row.deck_visual} />
      <div>
        <DeckLink deckName={row.deck_name}>
          <strong>{row.deck_name}</strong>
        </DeckLink>
        <span>
          {lastPlayed ? (
            <span title={formatDateTime(row.last_played ?? '')}>Played {lastPlayed}</span>
          ) : row.deck_visual.source === 'local_metadata' && row.deck_visual.card_name ? (
            formatCardName(row.deck_visual.card_name)
          ) : (
            'No card data yet'
          )}
        </span>
      </div>
    </div>
  );
}

const deckColumns: Column<DeckWithCombatRow>[] = [
  {
    key: 'deck_visual',
    header: 'Deck',
    render: (row) => renderDeckCell(row, false),
    sortValue: (row) => row.deck_name,
  },
  {
    key: 'aggression_profile',
    header: 'Profile',
    render: (row) =>
      row.aggression_profile ? (
        <span title={row.damage_per_turn ? `${row.damage_per_turn} damage per turn` : undefined}>
          <Badge tone="flood">{row.aggression_profile}</Badge>
        </span>
      ) : (
        '—'
      ),
    sortValue: (row) => row.aggression_profile ?? '',
  },
  {
    key: 'colors',
    header: 'Colors',
    render: (row) => (row.colors ? <ColorPips colors={row.colors} /> : '—'),
    sortValue: (row) => row.colors ?? '',
  },
  { key: 'games', header: 'Games', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
  {
    key: 'avg_damage_dealt',
    header: 'Dmg Dealt / Game',
    render: (row) => formatNumber(row.avg_damage_dealt),
    sortValue: (row) => row.avg_damage_dealt,
    numeric: true,
  },
  {
    key: 'avg_damage_taken',
    header: 'Dmg Taken / Game',
    render: (row) => formatNumber(row.avg_damage_taken),
    sortValue: (row) => row.avg_damage_taken,
    numeric: true,
  },
  {
    key: 'avg_attack_steps',
    header: 'Attacks / Game',
    render: (row) => formatNumber(row.avg_attack_steps),
    sortValue: (row) => row.avg_attack_steps,
    numeric: true,
  },
  {
    key: 'attackers_per_attack',
    header: 'Attackers / Attack',
    render: (row) => formatNumber(row.attackers_per_attack),
    sortValue: (row) => row.attackers_per_attack,
    numeric: true,
  },
  {
    key: 'avg_player_turns',
    header: 'Avg Turns',
    render: (row) => formatNumber(row.avg_player_turns),
    sortValue: (row) => row.avg_player_turns,
    numeric: true,
  },
];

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
    render: (row) => formatNumber(row.avg_damage_dealt),
    sortValue: (row) => row.avg_damage_dealt,
    numeric: true,
  },
  {
    key: 'avg_damage_taken',
    header: 'Dmg Taken',
    render: (row) => formatNumber(row.avg_damage_taken),
    sortValue: (row) => row.avg_damage_taken,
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

const scheduleColumns: Column<ScheduleRow>[] = [
  {
    key: 'label',
    header: 'When',
    // Sort chronologically (Sunday..Saturday / morning..late night), not alphabetically.
    sortValue: (row) => row.weekday ?? row.bucket ?? 0,
  },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const fatigueColumns: Column<FatigueRow>[] = [
  { key: 'label', header: 'Game of the Day' },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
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

/** Your highest-win-rate commander (ties broken by games played). */
function bestCommander(rows: CommanderRow[]): CommanderRow | null {
  const played = rows.filter((row) => row.games > 0);
  if (played.length === 0) {
    return null;
  }
  return [...played].sort(
    (a, b) => (b.win_rate ?? -1) - (a.win_rate ?? -1) || b.games - a.games,
  )[0];
}

/** The opponent commander that has beaten you most often. */
function toughestOpponentCommander(rows: CommanderRow[]): CommanderRow | null {
  const beatUs = rows.filter((row) => row.losses > 0);
  if (beatUs.length === 0) {
    return null;
  }
  return [...beatUs].sort(
    (a, b) => b.losses - a.losses || (a.win_rate ?? 101) - (b.win_rate ?? 101),
  )[0];
}

const recentColumns: Column<RecentGameWithDrawQuality>[] = [
  {
    key: 'started_at',
    header: 'Started',
    render: (row) =>
      row.game_label ? (
        <a className="subrow-link" href={gameRouteHash(row.game_id, '#recent-games')}>
          <span className="subrow-game-label">{row.game_label}</span>
          <span className="subrow-time">{formatTimeOnly(row.started_at)}</span>
        </a>
      ) : (
        <a href={gameRouteHash(row.game_id, '#recent-games')}>{formatDateTime(row.started_at)}</a>
      ),
    sortValue: (row) => row.started_at,
  },
  {
    key: 'deck_name',
    header: 'Deck',
    render: (row) => (row.game_label ? null : <DeckLink deckName={row.deck_name} />),
    sortValue: (row) => row.deck_name,
  },
  {
    key: 'deck_colors',
    header: 'Colors',
    render: (row) =>
      row.game_label || !row.deck_colors ? null : <ColorPips colors={row.deck_colors} />,
    sortValue: (row) => row.deck_colors ?? '',
  },
  {
    key: 'format_label',
    header: 'Format',
    render: (row) =>
      row.game_label
        ? null
        : row.match_row
          ? `${shortFormatLabel(row.format_label)} · ${row.sub_games?.length ?? 0} game${
              (row.sub_games?.length ?? 0) === 1 ? '' : 's'
            }`
          : shortFormatLabel(row.format_label),
    sortValue: (row) => row.format_label,
  },
  {
    key: 'outcome',
    header: 'Outcome',
    render: (row) => <Badge tone={outcomeTone(row.outcome)}>{outcomeLabel(row.outcome)}</Badge>,
    sortValue: (row) => row.outcome,
    center: true,
  },
  {
    key: 'opp_colors',
    header: 'Opp',
    render: (row) => (row.game_label ? null : <ColorPips colors={row.opp_colors} />),
    sortValue: (row) => row.opp_colors ?? '',
  },
  {
    key: 'is_flood',
    header: 'Draw Status',
    render: (row) => <DrawStatusBadge row={row} />,
    sortValue: drawStatusSortValue,
    center: true,
  },
  {
    key: 'went_first',
    header: 'Play/Draw',
    render: (row) =>
      row.went_first == null ? null : (
        <Badge tone={row.went_first ? 'play' : 'drawside'}>{row.went_first ? 'Play' : 'Draw'}</Badge>
      ),
    sortValue: (row) => row.went_first ?? -1,
    center: true,
  },
  {
    key: 'cards_seen',
    header: 'Cards Seen',
    render: (row) => formatNumber(row.cards_seen),
    sortValue: (row) => row.cards_seen,
    numeric: true,
  },
  {
    key: 'lands_seen',
    header: 'Lands Seen',
    render: (row) => formatLandsSeen(row.lands_seen, row.land_seen_pct),
    sortValue: (row) => row.lands_seen,
    numeric: true,
  },
  {
    key: 'total_turns',
    header: 'Turns',
    render: (row) => formatNumber(row.total_turns),
    sortValue: (row) => row.total_turns,
    numeric: true,
  },
  {
    key: 'duration_seconds',
    header: 'Game Time',
    render: (row) => formatDuration(row.duration_seconds),
    sortValue: (row) => row.duration_seconds,
    numeric: true,
  },
  {
    key: 'replay',
    header: '',
    sortable: false,
    // Bo3 rollups have no single game to watch; each nested game row has one.
    render: (row) =>
      row.match_row ? null : (
        <ReplayLink
          availability={row.replay}
          gameId={row.game_id}
          returnHash="#recent-games"
          variant="icon"
        />
      ),
  },
];

/** Rows a page of the Opponents section's People view (the 50 most faced opponents in view). */
const PEOPLE_PAGE_SIZE = 15;

/** The line under the People table: how many of the opponents faced it holds. */
function peopleCountLine(shown: number, total: number | undefined): string | null {
  const everyone = total ?? shown;
  if (shown <= PEOPLE_PAGE_SIZE) return `Showing 1–${shown} of ${everyone} opponents`;
  return everyone > shown ? `The ${shown} most faced of ${everyone} opponents` : null;
}

const topOpponentColumns: Column<TopOpponentRow>[] = [
  {
    key: 'opponent_name',
    header: 'Opponent',
    render: (row) => <OpponentLink opponentName={row.opponent_name} />,
    sortValue: (row) => row.opponent_name.toLowerCase(),
  },
  // Match-level record: a Bo3 counts once, decided by its games.
  { key: 'games', header: 'Matches', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => (row.win_rate == null ? '—' : `${row.win_rate}%`),
    sortValue: (row) => row.win_rate ?? -1,
    numeric: true,
  },
  {
    key: 'last_played',
    header: 'Last Played',
    render: (row) => (row.last_played ? String(row.last_played).slice(0, 10) : '—'),
    sortValue: (row) => row.last_played ?? '',
    numeric: true,
  },
];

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
  const streamKitRoute = useMemo(() => parseStreamKitRoute(routeHash), [routeHash]);
  const liveRoute = useMemo(() => parseLiveRoute(routeHash), [routeHash]);
  const replayRoute = useMemo(() => parseReplayRoute(routeHash), [routeHash]);
  // The player (three.js, ~1 MB) downloads on first use. Fetch it while the
  // Replay list is open so choosing a game does not wait for it.
  const onReplayList = Boolean(replayRoute && !replayRoute.gameId);
  useEffect(() => {
    if (!onReplayList) return;
    const timer = window.setTimeout(() => { void loadReplayPage().catch(() => {}); }, 300);
    return () => window.clearTimeout(timer);
  }, [onReplayList]);
  const gamesRoute = useMemo(() => parseGamesRoute(routeHash), [routeHash]);
  const opponentsRoute = useMemo(() => parseOpponentsRoute(routeHash), [routeHash]);
  const challengesRoute = useMemo(() => parseChallengesRoute(routeHash), [routeHash]);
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
    function onHashChange() {
      const nextHash = window.location.hash;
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
      || opponentsRoute
      || challengesRoute
      || loadState.status !== 'loaded'
      || !routeHash.startsWith('#')
    ) {
      return;
    }
    // Back from an opponent deck's page lands on the section its link was in.
    const sectionId = takeReturnSection() ?? routeHash.slice(1).split('?')[0];
    if (sectionId === 'overview') {
      window.scrollTo({ top: 0, left: 0 });
    } else if (sectionId && !sectionId.startsWith('/')) {
      document.getElementById(sectionId)?.scrollIntoView?.({ block: 'start' });
    }
  }, [auditRoute, cardRoute, challengesRoute, deckFinderRoute, deckManagerRoute, deckRoute, gameRoute, gamesRoute, liveRoute, loadState.status, matchupRoute, opponentRoute, opponentsRoute, replayRoute, resetRoute, routeHash, settingsRoute, streamKitRoute]);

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
                : opponentsRoute
                  ? pageTitle('Opponents')
                  : challengesRoute
                  ? pageTitle('Challenges')
                  : deckFinderRoute
                    ? pageTitle('Deck Finder')
                    : streamKitRoute
                    ? pageTitle('Stream Kit')
                    : pageTitle('Overview');
  }, [auditRoute, resetRoute, deckRoute, gameRoute, gamesRoute, cardRoute, opponentRoute, matchupRoute, opponentsRoute, challengesRoute, deckFinderRoute, deckManagerRoute, replayRoute, streamKitRoute]);

  useEffect(() => {
    // Live Scoreboard and Settings show nothing from the snapshot; without
    // them here the Overview kept refetching its 400 KB every 20 s there.
    if (deckManagerRoute || deckName || gameId || cardName || opponentRoute || matchupRoute || auditRoute || resetRoute || gamesRoute || opponentsRoute || challengesRoute || deckFinderRoute || replayRoute || liveRoute || settingsRoute || streamKitRoute) {
      return;
    }
    let ignore = false;
    let requestSequence = 0;
    let activeController: AbortController | null = null;

    async function loadSnapshot() {
      const sequence = requestSequence + 1;
      requestSequence = sequence;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      try {
        const snapshot = await fetchDashboardSnapshot(filters, controller.signal, trendRange);
        if (!ignore && sequence === requestSequence) {
          setLoadState({ status: 'loaded', snapshot, lastUpdated: new Date().toISOString() });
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
  }, [filters, trendRange, deckName, gameId, cardName, opponentRoute, matchupRoute, auditRoute, resetRoute, gamesRoute, opponentsRoute, challengesRoute, deckFinderRoute, deckManagerRoute, replayRoute, liveRoute, settingsRoute, streamKitRoute]);

  const playerName =
    loadState.status === 'loaded' ? loadState.snapshot.summary.player_name : undefined;
  const dashboardTitle = playerName
    ? `${playerName}${playerName.endsWith('s') ? "'" : "'s"} Performance Overview`
    : DASHBOARD_TITLE;

  function toggleTheme() {
    themeChosenRef.current = true;
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }

  function updateFilters(nextFilters: SnapshotFilters) {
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
  }

  return (
    <RouteFiltersContext.Provider value={activeRouteFilters}>
      <AppShell
        theme={theme}
        onToggleTheme={toggleTheme}
        navItems={
          replayRoute
            ? (replayRoute.gameId ? undefined : replayNavItems)
          : opponentsRoute
            ? opponentsNavItems
          : challengesRoute
            ? challengesNavItems
          : gamesRoute
            ? gamesNavItems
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
        heading={replayRoute ? 'Replay' : opponentsRoute ? 'Opponents' : challengesRoute ? 'Challenges' : gamesRoute ? 'All Games' : auditRoute ? 'Database Health' : resetRoute ? 'Reset Tracker Data' : deckManagerRoute ? 'Deck Manager' : deckFinderRoute ? 'Deck Finder' : settingsRoute ? 'Settings' : streamKitRoute ? 'Stream Kit' : liveRoute ? 'Live Scoreboard' : cardName ? formatCardName(cardName) : gameRoute ? 'Game Detail' : deckName ? 'Deck Details' : opponentRoute ? 'Opponent Information' : matchupRoute ? 'Opponent Deck' : dashboardTitle}
        headingBadge={deckManagerRoute ? <span className="deck-manager-beta deck-manager-heading-beta">Beta</span>
          : replayRoute ? <span className="deck-manager-beta deck-manager-heading-beta replay-heading-beta">Beta</span> : undefined}
        mainClassName={liveRoute ? 'live-page-main' : replayRoute?.gameId ? 'replay-page-main' : undefined}
      >
        {replayRoute ? (
          replayRoute.gameId ? (
            <Suspense fallback={<div className="replay-loading">Loading replay…</div>}>
              <ReplayPage
                key={replayRoute.gameId}
                at={replayRoute.at}
                row={replayRoute.row}
                gameId={replayRoute.gameId}
                returnHash={replayRoute.returnHash}
              />
            </Suspense>
          ) : (
            <ReplayListPage />
          )
        ) : opponentsRoute ? (
          <OpponentsPage />
        ) : challengesRoute ? (
          <ChallengesPage />
        ) : gamesRoute ? (
          <GamesPage
            filters={gamesRoute.filters}
            onFiltersChange={(nextFilters) => {
              window.location.hash = gamesRouteHash(nextFilters);
            }}
          />
        ) : auditRoute ? (
          <AuditPage />
        ) : resetRoute ? (
          <ResetPage />
        ) : deckManagerRoute ? (
          <DeckManagerPage />
        ) : deckFinderRoute ? (
          <DeckFinderPage />
        ) : settingsRoute ? (
          <SettingsPage />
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
            gameId={gameRoute.id}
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
          <MatchupPage key={routeHash} route={matchupRoute} />
        ) : (
          <>
            {loadState.status === 'loading' ? <p className="state-panel">Loading dashboard snapshot...</p> : null}
            {loadState.status === 'error' ? (
              <div className="state-panel error-state" role="alert">
                {loadState.message}
              </div>
            ) : null}
            {loadState.status === 'loaded' ? (
              <Dashboard
                filters={filters}
                lastUpdated={loadState.lastUpdated}
                onFiltersChange={updateFilters}
                refreshError={loadState.refreshError}
                snapshot={loadState.snapshot}
                trendRange={trendRange}
                onTrendRangeChange={setTrendRange}
              />
            ) : null}
          </>
        )}
      </AppShell>
    </RouteFiltersContext.Provider>
  );
}

function Dashboard({
  filters,
  lastUpdated,
  onFiltersChange,
  refreshError,
  snapshot,
  trendRange,
  onTrendRangeChange,
}: {
  filters: SnapshotFilters;
  lastUpdated: string;
  onFiltersChange: (filters: SnapshotFilters) => void;
  refreshError?: string;
  snapshot: DashboardSnapshot;
  trendRange: string;
  onTrendRangeChange: (range: string) => void;
}) {
  const [deckSearch, setDeckSearch] = useState('');
  const [deckSort, setDeckSort] = useState<DeckSort>(readDeckSort);
  const changeDeckSort = (sort: DeckSort) => {
    setDeckSort(sort);
    storeDeckSort(sort);
  };
  const deckSortId = deckSortOptionId(deckSort);
  // Sorting by last played shows each deck's last game in place of its card name.
  const visibleDeckColumns = useMemo(
    () =>
      deckSort.key === 'last_played'
        ? deckColumns.map((column) =>
            column.key === 'deck_visual'
              ? { ...column, render: (row: DeckWithCombatRow) => renderDeckCell(row, true) }
              : column,
          )
        : deckColumns,
    [deckSort.key],
  );
  const [recentQuickFilter, setRecentQuickFilter] = useState('all');
  const landProfile =
    snapshot.land_profile && snapshot.land_profile.classified_games > 0
      ? snapshot.land_profile
      : null;
  const topOpponents = snapshot.top_opponents ?? [];
  const filteredDecks = useMemo(() => {
    const combatByDeck = new Map((snapshot.combat_decks ?? []).map((row) => [row.deck_name, row]));
    const merged = snapshot.decks.map((row) => ({ ...combatByDeck.get(row.deck_name), ...row }));
    const query = deckSearch.trim().toLocaleLowerCase();
    if (!query) {
      return merged;
    }
    return merged.filter((row) => row.deck_name.toLocaleLowerCase().includes(query));
  }, [deckSearch, snapshot.combat_decks, snapshot.decks]);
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

  return (
    <>
      <div className={refreshError ? 'refresh-status refresh-status-error' : 'refresh-status'} role="status">
        {refreshError
          ? `Latest refresh failed: ${refreshError}. Showing last dashboard snapshot.`
          : `Updated ${formatDateTime(lastUpdated)}`}
      </div>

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
        description="Rolling win rate over the selected period."
      >
        <div className="trend-layout">
          <label className="filter-field trend-range">
            <span className="filter-field-label">Range</span>
            <select value={trendRange} onChange={(event) => onTrendRangeChange(event.target.value)}>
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
          </label>
          <div className="trend-wrap">
            <TrendChart
              rows={snapshot.trend}
              visibleGames={trendRange.startsWith('games:') ? Number(trendRange.slice(6)) : undefined}
              showSummary
            />
          </div>
        </div>
      </Section>

      <Section
        id="rank-progress"
        title="Constructed Ranked"
        description="Constructed ranked queues, including Competitive Brawl. Matches count once (including Bo3), and season stats use your locally recorded matches."
      >
        {snapshot.ranked_summary && snapshot.ranked_summary.matches > 0 ? (
          <>
            <div className="section-heading">
              <div>
                <h3>Lifetime Ranked Stats</h3>
              </div>
            </div>
            <section className="metric-grid ranked-metric-grid" aria-label="Lifetime ranked record">
              {rankedMetricCards(snapshot.ranked_summary, 'Ranked Matches')}
            </section>
          </>
        ) : null}
        <div className="section-heading">
          <div>
            <h3>
              {filters.season && snapshot.ranked_season_summary
                ? `Season ${snapshot.ranked_season_summary.season_ordinal} Stats`
                : 'Current Season Stats'}
            </h3>
            <p className="section-description">
              Resets every seasonal rollover; the dropdown swaps the chart and the boxes below it
              to that season.
            </p>
          </div>
        </div>
        {(snapshot.filter_options.rank_seasons ?? []).length > 0 ? (
          <div className="table-filter">
            <label className="filter-field">
              <span className="filter-field-label">Season</span>
              <select
                value={filters.season ?? ''}
                onChange={(event) =>
                  onFiltersChange({
                    ...filters,
                    season: event.target.value ? Number(event.target.value) : undefined,
                  })
                }
              >
                <option value="">Latest</option>
                {(snapshot.filter_options.rank_seasons ?? []).map((season) => (
                  <option key={season} value={season}>
                    Season {season}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
        <div className="trend-wrap">
          <RankProgressChart rows={snapshot.rank_progress ?? []} />
        </div>
        {snapshot.ranked_season_summary ? (
          <section className="metric-grid ranked-metric-grid" aria-label="Season ranked record">
            {rankedMetricCards(snapshot.ranked_season_summary, 'Season Matches')}
          </section>
        ) : null}
      </Section>

      <Section
        id="recent-games"
        title="Recent Games"
        description="Recent results with draw distribution, flood or mana-screw status, total turns, and game time."
      >
        <FormatQuickFilters value={recentQuickFilter} onChange={setRecentQuickFilter} />
        <SortableTable
          caption="Recent games"
          columns={recentColumns}
          pageSize={15}
          paginationKey={recentQuickFilter}
          getRowKey={(row) => (row.match_row ? `match:${row.match_id}` : row.game_id)}
          getSubRows={(row) => row.sub_games}
          renderDetailRow={(row) =>
            row.match_row && row.match_wins !== null && row.match_wins !== undefined ? (
              // Match record lives in the Bo3 flyout only — a win is a win at
              // the top level, whether it took two games or three.
              <div className="match-record-detail">
                Match record:{' '}
                <strong>
                  {row.match_wins}–{row.match_losses ?? 0}
                </strong>
              </div>
            ) : !row.match_row && (row.player_commander || row.opponent_commander) ? (
              <div className="commander-matchup">
                <span className="color-combo">
                  {row.player_commander_colors ? (
                    <ColorPips colors={row.player_commander_colors} />
                  ) : null}
                  {row.player_commander ?? 'Unknown commander'}
                </span>
                <span className="commander-matchup-vs">vs</span>
                <span className="color-combo">
                  {row.opponent_commander_colors ? (
                    <ColorPips colors={row.opponent_commander_colors} />
                  ) : null}
                  {row.opponent_commander ?? 'Unknown commander'}
                </span>
              </div>
            ) : null
          }
          initialSort={{ key: 'started_at', direction: 'desc' }}
          rows={filteredRecentGames}
        />
        <p className="section-footer-link">
          <a className="table-link" href={gamesRouteHash(filters)}>
            View all games →
          </a>
        </p>
      </Section>

      <Section
        id="decks"
        title="Decks"
        description="Record plus combat stats per deck: damage pace, attacks, and lifegain. Profile is judged by damage dealt per turn."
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
                  {`Column: ${deckColumns.find((column) => column.key === deckSort.key)?.header ?? 'custom'} ${
                    deckSort.direction === 'asc' ? '↑' : '↓'
                  }`}
                </option>
              ) : null}
            </select>
          </div>
          <WildcardStrip inventory={snapshot.inventory} />
        </div>
        <SortableTable
          caption="Deck performance"
          columns={visibleDeckColumns}
          getRowKey={(row) => row.deck_name}
          sort={deckSort}
          onSortChange={changeDeckSort}
          pageSize={10}
          paginationControls="full"
          paginationKey={`${deckSearch.trim().toLocaleLowerCase()}:${dashboardRouteHash(filters)}:${deckSortId}`}
          rows={filteredDecks}
        />
      </Section>

      <OpponentsSection
        matchups={snapshot.matchups}
        matchupDecks={snapshot.matchup_decks}
        opponentColors={snapshot.opponent_colors}
        opponentColorDecks={snapshot.opponent_color_decks}
        filters={filters}
        people={
          <>
            <SortableTable
              caption="Most-faced opponents"
              columns={topOpponentColumns}
              getRowKey={(row) => row.opponent_name}
              initialSort={{ key: 'games', direction: 'desc' }}
              pageSize={PEOPLE_PAGE_SIZE}
              paginationControls="full"
              paginationKey={dashboardRouteHash(filters)}
              rows={topOpponents}
            />
            <div className="opponents-tablefoot">
              {/* Past one page the table's own pager counts its rows; say when they are not everyone. */}
              <span className="opponents-count">{peopleCountLine(topOpponents.length, snapshot.opponents_total)}</span>
              <a className="pill-link" href={OPPONENTS_ROUTE_HASH}>
                All opponents →
              </a>
            </div>
          </>
        }
      />

      <Section
        id="land-drops"
        title="Land Statistics"
        description={
          landProfile
            ? `Across ${landProfile.classified_games} classified games`
            : 'How often you had N lands available by turn N (opening hand + tagged draws), and how win rate shifts when you fall behind.'
        }
      >
        {landProfile ? (
          <>
            <section className="metric-grid" aria-label="Land draw profile">
              <MetricCard
                label="Normal"
                value={
                  <span className="land-stat-normal">
                    {Math.round((100 * landProfile.normal_games) / landProfile.classified_games)}%
                  </span>
                }
                detail={`${landProfile.normal_games}/${landProfile.classified_games} games`}
              />
              <MetricCard
                label="Flood"
                value={
                  <span className="land-stat-flood">
                    {Math.round((100 * landProfile.flood_games) / landProfile.classified_games)}%
                  </span>
                }
                detail={`${landProfile.flood_games}/${landProfile.classified_games} games`}
              />
              <MetricCard
                label="Screw"
                value={
                  <span className="land-stat-screw">
                    {Math.round((100 * landProfile.screw_games) / landProfile.classified_games)}%
                  </span>
                }
                detail={`${landProfile.screw_games}/${landProfile.classified_games} games`}
              />
            </section>
            <div className="section-heading">
              <div>
                <h3>Land Availability</h3>
                <p className="section-description">
                  How often you had N lands available by turn N (opening hand + tagged draws), and
                  how win rate shifts when you fall behind.
                </p>
              </div>
            </div>
          </>
        ) : null}
        <ManaReadinessTable caption="Land availability on curve" rows={snapshot.mana_readiness ?? []} />
      </Section>

      <Section
        id="habits"
        title="Habits & Schedule"
        description="When you play and how many games into the day you are, versus how often you win."
      >
        <div className="overview-analytics">
          <section className="overview-panel" aria-labelledby="habits-weekday-title">
            <div className="section-heading">
              <div>
                <h3 id="habits-weekday-title">By Day of Week</h3>
              </div>
            </div>
            <SortableTable
              caption="Win rate by weekday"
              columns={scheduleColumns}
              getRowKey={(row) => row.label}
              initialSort={{ key: 'label', direction: 'asc' }}
              rows={snapshot.schedule?.by_weekday ?? []}
            />
          </section>
          <section className="overview-panel" aria-labelledby="habits-time-title">
            <div className="section-heading">
              <div>
                <h3 id="habits-time-title">By Time of Day</h3>
              </div>
            </div>
            <SortableTable
              caption="Win rate by time of day"
              columns={scheduleColumns}
              getRowKey={(row) => row.label}
              initialSort={{ key: 'label', direction: 'asc' }}
              rows={snapshot.schedule?.by_time_of_day ?? []}
            />
          </section>
        </div>
        <div className="section-heading">
          <div>
            <h3>Games Into the Day</h3>
            <p className="section-description">
              Win rate by how many games into the day you were (from midnight). Games 1–4 are the
              fresh baseline; fatigue only plausibly shows from game 5 on.
            </p>
          </div>
        </div>
        <SortableTable
          caption="Win rate by game of the day"
          columns={fatigueColumns}
          getRowKey={(row) => row.label}
          rows={snapshot.fatigue ?? []}
        />
      </Section>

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
              <section className="metric-grid" aria-label="Brawl record">
                <MetricCard label="Brawl Games" value={formatNumber(snapshot.brawl.games)} />
                <MetricCard
                  label="Brawl Record"
                  value={`${formatNumber(snapshot.brawl.wins)} – ${formatNumber(snapshot.brawl.losses)}`}
                />
                <MetricCard label="Brawl Win Rate" value={formatPercent(snapshot.brawl.win_rate)} />
                {(() => {
                  const best = bestCommander(snapshot.your_commanders ?? []);
                  return best ? (
                    <MetricCard
                      artUrl={commanderArtUrl(best.commander)}
                      label="Best Commander"
                      value={best.commander}
                      detail={`${formatNumber(best.wins)} – ${formatNumber(best.losses)} · ${formatPercent(best.win_rate)}`}
                    />
                  ) : null;
                })()}
                {(() => {
                  const toughest = toughestOpponentCommander(snapshot.faced_commanders ?? []);
                  return toughest ? (
                    <MetricCard
                      artUrl={commanderArtUrl(toughest.commander)}
                      label="Toughest Opponent Commander"
                      value={toughest.commander}
                      detail={`you're ${formatNumber(toughest.wins)} – ${formatNumber(toughest.losses)} vs it · ${formatPercent(toughest.win_rate)}`}
                    />
                  ) : null;
                })()}
                {snapshot.brawl.queues.map((queue) => (
                  <MetricCard
                    key={queue.format_label}
                    label={queue.format_label}
                    value={`${formatNumber(queue.wins)} – ${formatNumber(queue.losses)}`}
                    detail={formatPercent(queue.win_rate)}
                  />
                ))}
              </section>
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

      <Section
        id="formats"
        title="Formats"
        description="Games and win rate in each queue, Constructed and Limited apart. Draft and sealed queues group by format; open one to see each set."
      >
        <FormatsTable rows={snapshot.formats} />
      </Section>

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
}
