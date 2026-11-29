import { useEffect, useMemo, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, SnapshotFilters } from '../api';
import { groupMatchups, hasBo3, rateOf, usableMatchupRows, type Rate } from '../matchups';
import { NOT_NAMED, SOURCE_LABELS } from '../opponentGrid';
import { ColorPips } from './ColorPips';
import { MatchupFocus } from './MatchupFocus';
import { RateCell } from './RateCell';
import { SortableTable, type Column } from './SortableTable';

const EMPTY_TEXT = 'No constructed games in view.';
const NO_MATCH_TEXT = 'No opponent decks match.';

interface MatchupsTableProps {
  rows: MatchupRow[];
  /** Pips and name tag per opponent deck. */
  info?: MatchupDeckInfo[];
  /** The page's filters, already carrying the deck; passed on to the focus view. */
  filters: SnapshotFilters;
}

/** One table line: an opponent deck, summed over the rows. */
interface MatchupLine {
  key: string;
  /** Null on the "Not named" line; every sort value is then null, so it sorts last. */
  opponentDeck: string | null;
  info?: MatchupDeckInfo;
  games: number;
  wins: number;
  losses: number;
  winRate: Rate;
  g1: Rate;
  later: Rate;
}

type OpenLine = (line: MatchupLine, opener: HTMLElement) => void;

/** A sort value that keeps the "Not named" line last in both directions. */
function sortValue<T>(value: (line: MatchupLine) => T) {
  return (line: MatchupLine): T | null => (line.opponentDeck === null ? null : value(line));
}

/** Win rate sort: lines with no decided games go last, like "Not named". */
function rateSort(rate: (line: MatchupLine) => Rate) {
  return sortValue((line) => rate(line).rate);
}

/** Pips, the name (a button that opens the deck) and its name tag, as in the Overview grid. */
function DeckLabel({ line, onOpen }: { line: MatchupLine; onOpen: OpenLine }) {
  const label = line.opponentDeck ?? NOT_NAMED;
  const text = <span className="opponent-grid-label-text">{label}</span>;
  const source = line.info ? SOURCE_LABELS[line.info.source] : undefined;
  return (
    <span className="opponent-grid-label-inner">
      {line.info?.colors ? <ColorPips colors={line.info.colors} size={14} /> : null}
      {line.opponentDeck === null ? (
        <span className="opponent-grid-label-plain" title={label}>
          {text}
        </span>
      ) : (
        <button
          className="opponent-grid-label-link opponent-grid-open"
          type="button"
          title={label}
          onClick={(event) => onOpen(line, event.currentTarget)}
        >
          {text}
        </button>
      )}
      {source ? (
        <span
          className={line.info?.source === 'list' ? 'opponent-grid-source opponent-grid-source-list' : 'opponent-grid-source'}
        >
          {source}
        </span>
      ) : null}
    </span>
  );
}

function FacedBar({ games, maxGames }: { games: number; maxGames: number }) {
  // With no named row there is no scale: a row with games is the most faced.
  const width = maxGames > 0 ? Math.min(100, (100 * games) / maxGames) : games > 0 ? 100 : 0;
  return (
    <span className="opponent-grid-faced-inner">
      <span className="opponent-grid-bar" aria-hidden="true">
        <span className="opponent-grid-bar-fill" style={{ width: `${width}%` }} />
      </span>
      <span className="opponent-grid-faced-count">{games}</span>
    </span>
  );
}

/** A win/loss bar beside the record; the Win rate column prints the number. */
function RecordCell({ wins, losses }: { wins: number; losses: number }) {
  const decided = wins + losses;
  return (
    <span className="deck-matchups-record">
      {decided > 0 ? (
        <span className="win-rate-track" aria-hidden="true">
          <span className="win-rate-fill" style={{ width: `${(100 * wins) / decided}%` }} />
        </span>
      ) : null}
      <span className="deck-matchups-record-text">
        {wins}–{losses}
      </span>
    </span>
  );
}

function makeColumns(bo3: boolean, maxGames: number, onOpen: OpenLine): Column<MatchupLine>[] {
  const columns: Column<MatchupLine>[] = [
    {
      key: 'opponentDeck',
      header: 'Opponent deck',
      render: (line) => <DeckLabel line={line} onOpen={onOpen} />,
      sortValue: sortValue((line) => line.opponentDeck),
    },
    {
      key: 'games',
      header: 'Faced',
      numeric: true,
      render: (line) => <FacedBar games={line.games} maxGames={maxGames} />,
      sortValue: sortValue((line) => line.games),
    },
    {
      key: 'wins',
      header: 'Record',
      numeric: true,
      render: (line) => <RecordCell wins={line.wins} losses={line.losses} />,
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
        header: 'Games 2–3',
        numeric: true,
        render: (line) => <RateCell rate={line.later} />,
        sortValue: rateSort((line) => line.later),
      },
    );
  }
  return columns;
}

/**
 * One deck's record against each opponent deck name (constructed games only).
 * A named deck opens the focus view, scoped by the filters, in place of the list.
 */
export function MatchupsTable({ rows, info, filters }: MatchupsTableProps) {
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  // The name that opened the focus view, to give keyboard focus back on close.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const usable = useMemo(() => usableMatchupRows(rows), [rows]);
  const lines = useMemo(() => {
    const infoByName = new Map((Array.isArray(info) ? info : []).map((item) => [item.opponent_deck, item]));
    return groupMatchups(usable).map(
      (group): MatchupLine => ({
        key: group.opponentDeck ?? '\u0000not-named',
        opponentDeck: group.opponentDeck,
        info: group.opponentDeck === null ? undefined : infoByName.get(group.opponentDeck),
        games: group.games,
        wins: group.wins,
        losses: group.losses,
        winRate: rateOf(group.wins, group.losses),
        g1: group.g1,
        later: group.later,
      }),
    );
  }, [info, usable]);
  // The faced bar is scaled to named decks; "Not named" would flatten it.
  const maxGames = useMemo(
    () => lines.reduce((most, line) => (line.opponentDeck === null ? most : Math.max(most, line.games)), 0),
    [lines],
  );
  const columns = useMemo(
    () =>
      makeColumns(hasBo3(usable), maxGames, (line, element) => {
        setOpener(element);
        setFocused(line.opponentDeck);
      }),
    [usable, maxGames],
  );
  const query = search.trim().toLocaleLowerCase();
  const visibleLines = useMemo(
    () =>
      query
        ? // "Not named" is not a deck name, so a search leaves it out (as on the Overview).
          lines.filter((line) => line.opponentDeck !== null && line.opponentDeck.toLocaleLowerCase().includes(query))
        : lines,
    [lines, query],
  );

  const focusLine = focused === null ? null : (lines.find((line) => line.opponentDeck === focused) ?? null);
  if (focused !== null && focusLine === null) {
    // The filters left that deck out: back to the list.
    setFocused(null);
  }

  useEffect(() => {
    if (focused === null && opener?.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }, [focused, opener]);

  if (usable.length === 0) {
    return <p className="empty-state">{EMPTY_TEXT}</p>;
  }

  return (
    <div className="deck-matchups">
      {focusLine && focusLine.opponentDeck !== null ? (
        <div className="opponents-section-focus">
          <MatchupFocus
            opponentDeck={focusLine.opponentDeck}
            info={focusLine.info}
            filters={filters}
            onClose={() => setFocused(null)}
          />
        </div>
      ) : null}
      {/* Hidden, not unmounted, while a deck is open: the table keeps its sort and page. */}
      <div hidden={focusLine !== null}>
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
            getRowClassName={(line) => (line.opponentDeck === null ? 'deck-matchups-not-named' : undefined)}
            getRowKey={(line) => line.key}
            initialSort={{ key: 'games', direction: 'desc' }}
            pageSize={10}
            paginationControls="full"
            paginationKey={query}
            rows={visibleLines}
          />
        )}
      </div>
    </div>
  );
}
