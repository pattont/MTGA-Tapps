import { useMemo, useState } from 'react';
import type { MatchupRow } from '../api';
import { LOW_SAMPLE, groupMatchups, hasBo3, rateOf, usableMatchupRows, type Rate } from '../matchups';
import { DeckLink } from './DeckLink';
import { SortableTable, type Column } from './SortableTable';

const NOT_NAMED = 'Not named';
const EMPTY_TEXT = 'No constructed games in view.';
const NO_MATCH_TEXT = 'No opponent decks match.';
const EXPANDER_LABELS = { show: 'Show your decks', hide: 'Hide your decks' };

interface MatchupsTableProps {
  rows: MatchupRow[];
  /** Overview: each opponent deck opens to the player's own decks against it. */
  expandable: boolean;
}

/** One table line: an opponent deck, or (under it) one of your decks against it. */
interface MatchupLine {
  key: string;
  /** Null on the "Not named" line; every sort value is then null, so it sorts last. */
  opponentDeck: string | null;
  /** Set on a sub-row: the own deck it counts. */
  deckName?: string;
  games: number;
  wins: number;
  losses: number;
  winRate: Rate;
  g1: Rate;
  later: Rate;
  subRows?: MatchupLine[];
}

function RateCell({ rate }: { rate: Rate }) {
  if (rate.rate === null) {
    return <>—</>;
  }
  const text = `${Math.round(rate.rate)}%`;
  if (rate.wins + rate.losses < LOW_SAMPLE) {
    return (
      <span className="low-sample" title={`Fewer than ${LOW_SAMPLE} games`}>
        ({text})
      </span>
    );
  }
  return <>{text}</>;
}

function isNotNamed(line: MatchupLine): boolean {
  return line.opponentDeck === null && line.deckName === undefined;
}

/** A sort value that keeps the "Not named" line last in both directions. */
function sortValue<T>(value: (line: MatchupLine) => T) {
  return (line: MatchupLine): T | null => (isNotNamed(line) ? null : value(line));
}

/** Win rate sort: lines with no decided games go last, like "Not named". */
function rateSort(rate: (line: MatchupLine) => Rate) {
  return sortValue((line) => rate(line).rate);
}

function makeColumns(bo3: boolean): Column<MatchupLine>[] {
  const columns: Column<MatchupLine>[] = [
    {
      key: 'opponentDeck',
      header: 'Opponent deck',
      render: (line) =>
        line.deckName !== undefined ? <DeckLink deckName={line.deckName} /> : (line.opponentDeck ?? NOT_NAMED),
      sortValue: sortValue((line) => line.opponentDeck),
    },
    { key: 'games', header: 'Games', numeric: true, sortValue: sortValue((line) => line.games) },
    {
      key: 'wins',
      header: 'Record',
      numeric: true,
      render: (line) => `${line.wins}–${line.losses}`,
      sortValue: sortValue((line) => line.wins - line.losses),
    },
    {
      key: 'winRate',
      header: 'Win rate',
      numeric: true,
      render: (line) => <RateCell rate={line.winRate} />,
      sortValue: rateSort((line) => line.winRate),
    },
  ];
  if (bo3) {
    columns.push(
      {
        key: 'g1',
        header: 'Game 1',
        numeric: true,
        render: (line) => <RateCell rate={line.g1} />,
        sortValue: rateSort((line) => line.g1),
      },
      {
        key: 'later',
        header: 'Games 2-3',
        numeric: true,
        render: (line) => <RateCell rate={line.later} />,
        sortValue: rateSort((line) => line.later),
      },
    );
  }
  return columns;
}

function deckLine(groupKey: string, row: MatchupRow): MatchupLine {
  return {
    key: `${groupKey}\u0000${row.deck_name}`,
    opponentDeck: row.opponent_deck,
    deckName: row.deck_name,
    games: row.games,
    wins: row.wins,
    losses: row.losses,
    winRate: rateOf(row.wins, row.losses),
    g1: rateOf(row.g1_wins, row.g1_losses),
    later: rateOf(row.later_wins, row.later_losses),
  };
}

/** Your record against each opponent deck name (constructed games only). */
export function MatchupsTable({ rows, expandable }: MatchupsTableProps) {
  const [search, setSearch] = useState('');
  const usable = useMemo(() => usableMatchupRows(rows), [rows]);
  const columns = useMemo(() => makeColumns(hasBo3(usable)), [usable]);
  const lines = useMemo(
    () =>
      groupMatchups(usable).map((group): MatchupLine => {
        const key = group.opponentDeck ?? '\u0000not-named';
        return {
          key,
          opponentDeck: group.opponentDeck,
          games: group.games,
          wins: group.wins,
          losses: group.losses,
          winRate: rateOf(group.wins, group.losses),
          g1: group.g1,
          later: group.later,
          subRows: expandable ? group.decks.map((deck) => deckLine(key, deck)) : undefined,
        };
      }),
    [expandable, usable],
  );
  const query = search.trim().toLocaleLowerCase();
  const visibleLines = useMemo(
    () =>
      query
        ? lines.filter((line) => (line.opponentDeck ?? NOT_NAMED).toLocaleLowerCase().includes(query))
        : lines,
    [lines, query],
  );

  if (usable.length === 0) {
    return <p className="empty-state">{EMPTY_TEXT}</p>;
  }

  return (
    <>
      <div className="table-filter table-filter-row">
        <div className="table-filter-controls">
          <input
            type="search"
            aria-label="Search opponent decks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search opponent decks"
          />
        </div>
      </div>
      {visibleLines.length === 0 ? (
        <p className="empty-state">{NO_MATCH_TEXT}</p>
      ) : (
        <SortableTable
          caption="Record against opponent decks"
          columns={columns}
          expanderLabels={EXPANDER_LABELS}
          getRowKey={(line) => line.key}
          getSubRows={expandable ? (line) => line.subRows : undefined}
          initialSort={{ key: 'games', direction: 'desc' }}
          pageSize={10}
          paginationControls="full"
          paginationKey={query}
          rows={visibleLines}
        />
      )}
    </>
  );
}
