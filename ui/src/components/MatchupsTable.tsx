import { useEffect, useMemo, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, SnapshotFilters } from '../api';
import { groupMatchups, hasBo3, rateOf, usableMatchupRows, type Rate } from '../matchups';
import {
  groupOpponentNames,
  hasGroups,
  matchesSearch,
  NOT_NAMED,
  readGrouping,
  SOURCE_LABELS,
  storeGrouping,
  type OpponentGrouping,
} from '../opponentGrid';
import { foldName } from '../deckNames';
import { ColorPips } from './ColorPips';
import { RenameDeckButton } from './DeckRenameDialog';
import { MatchupFocus, type MatchupFocusProps } from './MatchupFocus';
import { GroupingSwitch } from './OpponentGrid';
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
  /** Passed on to the focus view: drawn beside each opponent deck name it shows. */
  renderNameAction?: MatchupFocusProps['renderNameAction'];
  /** With this (and no renderNameAction), the focus view offers Rename beside its
   * names; called after a rename so the page fetches its data again. */
  onDeckRenamed?: () => void;
}

/** One table line: an opponent deck (or its archetype), summed over the rows. */
interface MatchupLine {
  key: string;
  /** The line's label; null on the "Not named" line, whose sort values are then null, so it sorts last. */
  opponentDeck: string | null;
  /** The exact names the line holds, most games first; [] for "Not named". */
  names: string[];
  /** Pips and name tag; for several names, the line's own (the shared source, or none). */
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
export function MatchupsTable({ rows, info, filters, renderNameAction, onDeckRenamed }: MatchupsTableProps) {
  const [grouping, setGrouping] = useState<OpponentGrouping>(readGrouping);
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  // The name that opened the focus view, to give keyboard focus back on close.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const usable = useMemo(() => usableMatchupRows(rows), [rows]);
  const grouped = useMemo(() => hasGroups(info), [info]);
  const lines = useMemo(() => {
    const groups = groupOpponentNames(usable, info, grouping);
    const byKey = new Map([...groups.values()].map((group) => [group.key, group]));
    // Each row under its line's key, so groupMatchups sums every name of a group.
    const keyed = usable.map((row) =>
      row.opponent_deck === null ? row : { ...row, opponent_deck: groups.get(row.opponent_deck)?.key ?? row.opponent_deck },
    );
    return groupMatchups(keyed).map((group): MatchupLine => {
      const names = group.opponentDeck === null ? undefined : byKey.get(group.opponentDeck);
      return {
        key: group.opponentDeck ?? '\u0000not-named',
        opponentDeck: names ? names.label : null,
        names: names ? names.names : [],
        info: names?.info,
        games: group.games,
        wins: group.wins,
        losses: group.losses,
        winRate: rateOf(group.wins, group.losses),
        g1: group.g1,
        later: group.later,
      };
    });
  }, [info, usable, grouping]);
  // The faced bar is scaled to named decks; "Not named" would flatten it.
  const maxGames = useMemo(
    () => lines.reduce((most, line) => (line.opponentDeck === null ? most : Math.max(most, line.games)), 0),
    [lines],
  );
  const columns = useMemo(
    () =>
      makeColumns(hasBo3(usable), maxGames, (line, element) => {
        setOpener(element);
        setFocused(line.key);
      }),
    [usable, maxGames],
  );
  const query = search.trim().toLocaleLowerCase();
  const visibleLines = useMemo(
    () =>
      query
        ? // By the label or any name in the line; "Not named" is not a deck name (as on the Overview).
          lines.filter((line) =>
            matchesSearch({ label: line.opponentDeck ?? '', names: line.names, notNamed: line.opponentDeck === null }, query),
          )
        : lines,
    [lines, query],
  );

  // After a rename, the first data without the old name opens the line holding the new one.
  const [refocus, setRefocus] = useState<{ name: string; data: MatchupDeckInfo[] | undefined } | null>(null);
  let focusKey = focused;
  if (refocus !== null && refocus.data !== info) {
    const wanted = foldName(refocus.name);
    const target = lines.find(
      (line) =>
        line.opponentDeck !== null &&
        (foldName(line.opponentDeck) === wanted || line.names.some((name) => foldName(name) === wanted)),
    );
    setRefocus(null);
    if (target) {
      focusKey = target.key;
      if (target.key !== focused) {
        setFocused(target.key);
      }
    }
  }
  const focusLine =
    focusKey === null ? null : (lines.find((line) => line.opponentDeck !== null && line.key === focusKey) ?? null);
  if (focusKey !== null && focusLine === null) {
    // The filters left that deck out: back to the list.
    setFocused(null);
  }

  const nameAction = useMemo((): MatchupFocusProps['renderNameAction'] => {
    // An older tracker sends no groups and has no rename endpoints: no Rename there.
    if (renderNameAction || !onDeckRenamed || !grouped) {
      return renderNameAction;
    }
    return function renameAction(name: string, games: number) {
      const item = info?.find((entry) => entry.opponent_deck === name);
      // A rule never renames a name the player set (source "user"): Change it on
      // the game page instead.
      if (item?.source === 'user') {
        return null;
      }
      return (
        <RenameDeckButton
          name={name}
          games={games}
          colors={item?.colors ?? ''}
          type={item?.type}
          format={filters.format}
          onRenamed={(to) => {
            setRefocus({ name: to, data: info });
            onDeckRenamed();
          }}
        />
      );
    };
  }, [renderNameAction, onDeckRenamed, grouped, info, filters.format]);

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
            names={focusLine.names}
            info={focusLine.info}
            filters={filters}
            onClose={() => setFocused(null)}
            renderNameAction={nameAction}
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
            {grouped ? (
              <GroupingSwitch
                value={grouping}
                onChange={(next) => {
                  setGrouping(next);
                  storeGrouping(next);
                }}
              />
            ) : null}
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
            paginationKey={`${grouping}\u0000${query}`}
            rows={visibleLines}
          />
        )}
      </div>
    </div>
  );
}
