// The Overview's Decks table, shared with the All Decks page (#/decks): its
// columns, the deck cell and the sort menu's choices (one sort for both,
// remembered in tapps.overview.deckSort).
import type { ReactNode } from 'react';
import type { CombatDeckRow, DeckRow } from './api';
import { Badge } from './components/Badge';
import { ColorPips } from './components/ColorPips';
import { DeckLink } from './components/DeckLink';
import { DeckVisual } from './components/DeckVisual';
import type { Column, TableSort } from './components/SortableTable';
import { WinRateBar } from './components/WinRateBar';
import { damageBasisOf, damageTitle, type DamageBasis } from './damageCount';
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

function renderDeckCell(row: DeckWithCombatRow, showLastPlayed: boolean, inlineColors = false) {
  const lastPlayed = showLastPlayed && row.last_played ? formatTimeAgo(row.last_played) : null;
  return (
    <div className="deck-cell">
      <DeckVisual deckName={row.deck_name} visual={row.deck_visual} />
      <div>
        <DeckLink deckName={row.deck_name}>
          <strong>{row.deck_name}</strong>
        </DeckLink>
        {inlineColors && <ColorPips colors={row.colors} size={13} />}
        {lastPlayed ? (
          <span title={formatDateTime(row.last_played ?? '')}>Played {lastPlayed}</span>
        ) : !inlineColors && (
          <span>{row.deck_visual.source === 'local_metadata' && row.deck_visual.card_name
            ? formatCardName(row.deck_visual.card_name) : 'No card data yet'}</span>
        )}
      </div>
    </div>
  );
}

/** Keep old server values out of both display and sorting. */
export function reliableDamage<T>(row: { damage_basis?: DamageBasis }, value: T): T | null {
  return damageBasisOf(row) === 'new' ? value : null;
}

export function damageCell(
  row: { damage_basis?: DamageBasis; damage_games?: number; games?: number },
  value: number | null | undefined,
): ReactNode {
  const damage = reliableDamage(row, value);
  if (damage == null) return '—';
  const title = damageTitle(row, row.games);
  return title ? <span title={title}>{formatNumber(damage)}</span> : formatNumber(damage);
}

function profileTitle(row: {
  damage_per_turn?: number | null;
  damage_basis?: DamageBasis;
  damage_games?: number;
  games?: number;
}): string | undefined {
  if (row.damage_per_turn == null) return undefined;
  const pace = `${row.damage_per_turn} damage per turn to the opponent`;
  const detail = damageTitle(row, row.games);
  return detail ? `${pace}. ${detail}` : pace;
}

const deckColumns: (Column<DeckWithCombatRow> & { detail?: boolean })[] = [
  {
    key: 'deck_visual',
    header: 'Deck',
    render: (row) => renderDeckCell(row, false),
    sortValue: (row) => row.deck_name,
  },
  {
    key: 'aggression_profile',
    header: 'Playstyle',
    detail: true,
    render: (row) =>
      reliableDamage(row, row.aggression_profile) ? (
        <span title={profileTitle(row)}>
          <Badge tone="flood">{row.aggression_profile}</Badge>
        </span>
      ) : (
        '—'
      ),
    sortValue: (row) => reliableDamage(row, row.aggression_profile) ?? '',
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
    render: (row) => <WinRateBar showRecord losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
  {
    key: 'avg_damage_dealt',
    header: 'Dmg Dealt / Game',
    detail: true,
    render: (row) => damageCell(row, row.avg_damage_dealt),
    sortValue: (row) => reliableDamage(row, row.avg_damage_dealt),
    numeric: true,
  },
  {
    key: 'avg_damage_taken',
    header: 'Dmg Taken / Game',
    detail: true,
    render: (row) => damageCell(row, row.avg_damage_taken),
    sortValue: (row) => reliableDamage(row, row.avg_damage_taken),
    numeric: true,
  },
  {
    key: 'avg_attack_steps',
    header: 'Attacks / Game',
    detail: true,
    render: (row) => formatNumber(row.avg_attack_steps),
    sortValue: (row) => row.avg_attack_steps,
    numeric: true,
  },
  {
    key: 'attackers_per_attack',
    header: 'Attackers / Attack',
    detail: true,
    render: (row) => formatNumber(row.attackers_per_attack),
    sortValue: (row) => row.attackers_per_attack,
    numeric: true,
  },
  {
    key: 'avg_player_turns',
    header: 'Avg Turns',
    detail: true,
    render: (row) => formatNumber(row.avg_player_turns),
    sortValue: (row) => row.avg_player_turns,
    numeric: true,
  },
];

export type DeckLayout = 'full' | 'compact' | 'phone';

export function deckColumnsFor(sortKey: string, layout: DeckLayout): Column<DeckWithCombatRow>[] {
  return deckColumns.map((column) => {
    if (column.key === 'deck_visual') {
      return { ...column, render: (row) => renderDeckCell(row, sortKey === 'last_played', layout === 'phone') };
    }
    if ((column.detail && layout !== 'full') || (column.key === 'colors' && layout === 'phone')) {
      return { ...column, hidden: true };
    }
    return column;
  });
}

const details = deckColumns.filter((column) => column.detail);

export function deckDetails(row: DeckWithCombatRow) {
  return (
    <dl className="deck-table-details">
      {details.map((column) => (
        <div key={column.key}>
          <dt>{column.header}</dt>
          <dd>{column.render?.(row)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The sort menu's label for a header sort that matches none of its choices. */
export function columnSortLabel(sort: DeckSort): string {
  return `Column: ${deckColumns.find((column) => column.key === sort.key)?.header ?? 'custom'} ${
    sort.direction === 'asc' ? '↑' : '↓'
  }`;
}
