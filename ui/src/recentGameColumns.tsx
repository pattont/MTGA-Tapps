import type { DrawQualityRow, RecentGameRow } from './api';
import { Badge } from './components/Badge';
import { ColorPips } from './components/ColorPips';
import { DeckLink } from './components/DeckLink';
import { DrawStatusBadge } from './components/DrawStatusBadge';
import { ReplayLink } from './components/ReplayLink';
import type { Column } from './components/SortableTable';
import { drawStatusSortValue } from './drawStatus';
import { formatDateTime, formatDuration, formatNumber, outcomeLabel, outcomeTone, shortFormatLabel } from './format';
import { matchScore } from './matchResult';
import { gameRouteHash } from './routes';

/** A Recent Games row: the game, its draw numbers, and the Bo3 rollup's fields. */
export type RecentGameWithDrawQuality = RecentGameRow &
  Pick<DrawQualityRow, 'cards_seen' | 'lands_seen' | 'land_seen_pct'> & {
    /** True for a synthetic Bo3 match rollup row. */
    match_row?: boolean;
    /** "Game N" label on the per-game sub-rows of a match rollup. */
    game_label?: string;
    /** The games of a Bo3 match, nested under its rollup row. */
    sub_games?: RecentGameWithDrawQuality[];
    /** The opponent's deck name (the matchup page's latest games). */
    opponent_deck?: string | null;
  };

/** Time of day only — the match rollup row already shows the date. */
export function formatTimeOnly(value: string): string {
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) {
    return formatDateTime(value);
  }
  return stamp.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatLandsSeen(
  landsSeen: number | null | undefined,
  landSeenPct: number | null | undefined,
): string {
  const count = formatNumber(landsSeen);
  return landSeenPct === null || landSeenPct === undefined
    ? count
    : `${count} (${Math.ceil(landSeenPct)}%)`;
}

function resultLabel(row: RecentGameWithDrawQuality): string {
  const label = outcomeLabel(row.outcome);
  const { match_wins: wins, match_losses: losses } = row;
  // Only a decisive game score belongs beside the result. The flyout explains early endings.
  if (!row.match_row || wins == null || losses == null || Math.max(wins, losses) !== 2 || wins === losses) {
    return label;
  }
  const { score, note } = matchScore(row);
  return note ? label : `${label} ${score}`;
}

/**
 * The Overview's Recent Games columns, in one place so every table of games
 * that shows them reads the same: the Overview and All Games (both with
 * `matchRollup.groupRecentGames`' Bo3 rollups) and the matchup page's latest
 * games. ``returnHash`` is where a game's page and
 * its replay come back to. ``opponentDeck`` adds the opponent's deck name
 * after the opponent's colours, for a list whose games can differ in it (an
 * archetype group's).
 */
export function makeRecentGameColumns({
  returnHash,
  opponentDeck = false,
}: {
  returnHash: string;
  opponentDeck?: boolean;
}): Column<RecentGameWithDrawQuality>[] {
  const columns: Column<RecentGameWithDrawQuality>[] = [
    {
      key: 'started_at',
      header: 'Started',
      render: (row) =>
        row.game_label ? (
          <a className="subrow-link" href={gameRouteHash(row.game_id, returnHash)}>
            <span className="subrow-game-label">{row.game_label}</span>
            <span className="subrow-time">{formatTimeOnly(row.started_at)}</span>
          </a>
        ) : (
          <a href={gameRouteHash(row.game_id, returnHash)}>{formatDateTime(row.started_at)}</a>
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
      render: (row) => <Badge tone={outcomeTone(row.outcome)}>{resultLabel(row)}</Badge>,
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
      render: (row) => (
        <span className={row.match_row ? 'match-draw-status' : undefined}>
          <DrawStatusBadge row={row} />
        </span>
      ),
      sortValue: drawStatusSortValue,
      center: true,
    },
    {
      key: 'went_first',
      header: 'Play/Draw',
      render: (row) =>
        row.went_first == null ? null : (
          <Badge tone={row.went_first ? 'play' : 'drawside'} title={row.match_row ? 'Play/Draw in Game 1' : undefined}>
            {row.went_first ? 'Play' : 'Draw'}
          </Badge>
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
        row.match_row ? <span className="match-replay-space replay-wide-only" aria-hidden="true" /> : (
          <ReplayLink
            availability={row.replay}
            gameId={row.game_id}
            returnHash={returnHash}
            variant="icon"
          />
        ),
    },
  ];
  if (opponentDeck) {
    const at = columns.findIndex((column) => column.key === 'opp_colors') + 1;
    columns.splice(at, 0, {
      key: 'opponent_deck',
      header: 'Opp Deck',
      render: (row) => <span className="recent-opp-deck">{row.opponent_deck ?? '—'}</span>,
      sortValue: (row) => row.opponent_deck?.toLocaleLowerCase() ?? null,
    });
  }
  return columns;
}
