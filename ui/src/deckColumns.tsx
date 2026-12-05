// The Overview's Decks table, shared with the All Decks page (#/decks): its
// columns, the deck cell and the sort menu's choices (one sort for both,
// remembered in tapps.overview.deckSort).
import type { ReactNode } from 'react';
import type { CombatDeckRow, DeckRow } from './api';
import { Badge } from './components/Badge';
import { ColorPips } from './components/ColorPips';
import { DeckLink } from './components/DeckLink';
import { DeckVisual } from './components/DeckVisual';
import { OldDamageValue } from './components/OldDamageCount';
import type { Column, TableSort } from './components/SortableTable';
import { WinRateBar } from './components/WinRateBar';
import { damageBasisOf, damageTitle, OLD_DAMAGE_LABEL, type DamageBasis } from './damageCount';
import { formatCardName, formatDateTime, formatNumber, formatTimeAgo } from './format';

export type DeckWithCombatRow = DeckRow & Partial<CombatDeckRow>;

export type DeckSort = TableSort<DeckWithCombatRow>;

const DECK_SORT_STORAGE_KEY = 'tapps.overview.deckSort';

// The Decks table's sort dropdown. Column headers still sort too; a header
// sort that matches none of these shows as "Column: <header>".
export const DECK_SORT_OPTIONS: { id: string; label: string; sort: DeckSort }[] = [
  { id: 'games-desc', label: 'Most played', sort: { key: 'games', direction: 'desc' } },
  { id: 'recent-desc', label: 'Recently played', sort: { key: 'last_played', direction: 'desc' } },
  { id: 'name-asc', label: 'Name A–Z', sort: { key: 'deck_visual', direction: 'asc' } },
  { id: 'name-desc', label: 'Name Z–A', sort: { key: 'deck_visual', direction: 'desc' } },
  { id: 'winrate-desc', label: 'Highest win rate', sort: { key: 'win_rate', direction: 'desc' } },
];

export function readDeckSort(): DeckSort {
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

export function storeDeckSort(sort: DeckSort): void {
  try {
    localStorage.setItem(DECK_SORT_STORAGE_KEY, JSON.stringify(sort));
  } catch {
    // Persistence is best-effort only.
  }
}

export function deckSortOptionId(sort: DeckSort): string {
  return (
    DECK_SORT_OPTIONS.find(
      (option) => option.sort.key === sort.key && option.sort.direction === sort.direction,
    )?.id ?? 'column'
  );
}

export function renderDeckCell(row: DeckWithCombatRow, showLastPlayed: boolean) {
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

/** A damage average: plain on the new basis; on the old one marked "old count"
    (the first column) or carrying the explanation as its tooltip. */
export function damageCell(
  row: { damage_basis?: DamageBasis; damage_games?: number; games?: number },
  value: number | null | undefined,
  marked = true,
): ReactNode {
  if (value === null || value === undefined) return '—';
  const title = damageTitle(row, row.games);
  if (damageBasisOf(row) === 'new' || !marked) {
    return title ? <span title={title}>{formatNumber(value)}</span> : formatNumber(value);
  }
  return <OldDamageValue value={formatNumber(value)} title={title} />;
}

function profileTitle(row: {
  damage_per_turn?: number | null;
  damage_basis?: DamageBasis;
  damage_games?: number;
  games?: number;
}): string | undefined {
  if (!row.damage_per_turn) return undefined;
  const pace =
    damageBasisOf(row) === 'new'
      ? `${row.damage_per_turn} damage per turn to the opponent`
      : `${row.damage_per_turn} damage per turn, ${OLD_DAMAGE_LABEL.toLowerCase()}`;
  const detail = damageTitle(row, row.games);
  return detail ? `${pace}. ${detail}` : pace;
}

export const deckColumns: Column<DeckWithCombatRow>[] = [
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
        <span title={profileTitle(row)}>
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
    render: (row) => damageCell(row, row.avg_damage_dealt),
    sortValue: (row) => row.avg_damage_dealt,
    numeric: true,
  },
  {
    key: 'avg_damage_taken',
    header: 'Dmg Taken / Game',
    render: (row) => damageCell(row, row.avg_damage_taken, false),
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

/** The columns for a sort: sorting by last played shows each deck's last game in place of its card name. */
export function deckColumnsFor(sortKey: string): Column<DeckWithCombatRow>[] {
  return sortKey === 'last_played'
    ? deckColumns.map((column) =>
        column.key === 'deck_visual'
          ? { ...column, render: (row: DeckWithCombatRow) => renderDeckCell(row, true) }
          : column,
      )
    : deckColumns;
}

/** The sort menu's label for a header sort that matches none of its choices. */
export function columnSortLabel(sort: DeckSort): string {
  return `Column: ${deckColumns.find((column) => column.key === sort.key)?.header ?? 'custom'} ${
    sort.direction === 'asc' ? '↑' : '↓'
  }`;
}
