import type { CSSProperties, ReactNode } from 'react';
import { Fragment, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { LOW_SAMPLE } from '../matchups';
import {
  cellRate,
  cellTint,
  SOURCE_LABELS,
  sortGridRows,
  type GridCell,
  type GridRow,
  type GridSort,
  type GridSortKey,
  type OpponentGridModel,
  type OpponentGrouping,
} from '../opponentGrid';
import { ColorPips } from './ColorPips';
import { TablePagination } from './TablePagination';
import { MatchupArt, PlanLink } from './MatchupGridTools';
import type { OverviewOpponent, PlanState } from '../useMatchupOverview';

type CellPlan = { state: PlanState; href: string };

export interface OpponentGridProps {
  /** Visually hidden table caption. */
  caption: string;
  /** "Opponent deck" / "Opponent colors". */
  rowHeader: string;
  model: OpponentGridModel;
  detail?: (row: GridRow) => ReactNode;
  /** Filtered rows; defaults to model.rows. */
  rows?: GridRow[];
  pageSize?: number;
  /** Resets to page 1 when it changes. */
  paginationKey?: string;
  /** Rows with opensFocus link here (their opponent deck's page): the label and every cell. */
  rowHref?: (row: GridRow) => string | undefined;
  deckHref?: (row: GridRow, deck: string, tab?: 'sideboard') => string;
  overview?: Map<string, OverviewOpponent>;
  recordPlan?: (row: GridRow) => CellPlan | undefined;
  onUnnamed?: (button: HTMLButtonElement) => void;
  /** Keeps the sort and page for the tab's session under this name (sessionStorage),
   * so the grid is as it was left when the page shows it again. */
  memoryKey?: string;
  /** Colors: link to All Games. */
  labelHref?: (row: GridRow) => string | undefined;
  emptyText: string;
  /** The count line's noun; derived from rowHeader when absent. */
  rowNoun?: { one: string; many: string };
  /** The total column's heading; "All your decks" unless one deck's grid says otherwise. */
  totalHeader?: string;
  /** What a cell's title says after the row's label, for the total (true) or a column:
   * " vs <column>" by default. */
  cellPhrase?: (column: string, total: boolean) => string;
  /** One deck's grid (the deck page): a few columns, so the label column is not pinned. */
  single?: boolean;
}

const DEFAULT_SORT: GridSort = { key: 'games', direction: 'desc' };
const MEMORY_PREFIX = 'tapps.opponentGrid:';

interface GridMemory {
  sort: GridSort;
  pagination: { key: string; page: number };
}

function readMemory(memoryKey: string | undefined): GridMemory | null {
  if (!memoryKey) {
    return null;
  }
  try {
    const parsed = JSON.parse(sessionStorage.getItem(`${MEMORY_PREFIX}${memoryKey}`) ?? 'null') as GridMemory | null;
    const sort = parsed?.sort;
    const pagination = parsed?.pagination;
    if (
      typeof sort?.key === 'string' &&
      (sort.direction === 'asc' || sort.direction === 'desc') &&
      typeof pagination?.key === 'string' &&
      Number.isInteger(pagination.page) &&
      pagination.page >= 1
    ) {
      return { sort: { key: sort.key, direction: sort.direction }, pagination: { key: pagination.key, page: pagination.page } };
    }
  } catch {
    // Unreadable: start as new.
  }
  return null;
}

function storeMemory(memoryKey: string | undefined, memory: GridMemory): void {
  if (!memoryKey) {
    return;
  }
  try {
    sessionStorage.setItem(`${MEMORY_PREFIX}${memoryKey}`, JSON.stringify(memory));
  } catch {
    // Persistence is best-effort only.
  }
}
const GROUPINGS: { id: OpponentGrouping; label: string }[] = [
  { id: 'archetype', label: 'Archetype' },
  { id: 'exact', label: 'Exact name' },
];

/** "Group: Archetype | Exact name", beside an opponent deck search box. */
export function GroupingSwitch({
  value,
  onChange,
}: {
  value: OpponentGrouping;
  onChange: (grouping: OpponentGrouping) => void;
}) {
  return (
    <div className="opponents-grouping">
      <span className="opponents-grouping-label" aria-hidden="true">
        Group:
      </span>
      <div className="opponents-section-switch" role="group" aria-label="Group opponent decks">
        {GROUPINGS.map((item) => (
          <button key={item.id} type="button" aria-pressed={value === item.id} onClick={() => onChange(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
const ALL_DECKS = 'All your decks';

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

/** What a cell's title says after the row's label: " vs <your deck>" by default. */
function defaultPhrase(column: string): string {
  return ` vs ${column}`;
}

function cellTitle(row: GridRow, phrase: string, cell: GridCell | undefined): string {
  if (!cell || cell.games <= 0) {
    return `${row.label}${phrase}: no games`;
  }
  return `${row.label}${phrase}: ${cell.wins}–${cell.losses} in ${gamesText(cell.games)}`;
}

function SortHeader({
  label,
  sortKey,
  sort,
  className,
  onSort,
  children,
}: {
  label: string;
  sortKey: GridSortKey;
  sort: GridSort;
  className?: string;
  onSort: (key: GridSortKey) => void;
  children?: ReactNode;
}) {
  const active = sort.key === sortKey;
  const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        className={active ? 'table-sort table-sort-active' : 'table-sort'}
        type="button"
        title={children ? label : undefined}
        onClick={() => onSort(sortKey)}
      >
        {children ?? label}
        <span className="table-sort-icon" aria-hidden="true">
          {active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

function RateCellView({
  row,
  phrase,
  cell,
  className,
  href,
  deckLink,
  plan,
}: {
  row: GridRow;
  /** What the cell's title says after the row's label (" vs Boros Mouse"). */
  phrase: string;
  cell: GridCell | undefined;
  className?: string;
  /** The row's page; absent for rows that open nothing. */
  href?: string;
  deckLink?: boolean;
  plan?: CellPlan;
}) {
  const title = cellTitle(row, phrase, cell);
  const classes = ['opponent-grid-cell', className];
  if (!cell || cell.games <= 0) {
    classes.push('opponent-grid-cell-empty');
    return (
      <td className={classes.filter(Boolean).join(' ')} title={title}>
        <span aria-hidden="true">·</span>
        <span className="visually-hidden">No games</span>
      </td>
    );
  }
  const tint = cellTint(cell);
  if (tint.tone !== 'none') {
    classes.push(`tint-${tint.tone}`);
  }
  const style = tint.tone === 'none' ? undefined : ({ '--tint-strength': String(tint.strength) } as CSSProperties);
  const rate = cellRate(cell);
  if (plan) classes.push('grid-has-plan');
  const content = (
    <>
      <span className={rate?.low ? 'opponent-grid-rate low-sample' : 'opponent-grid-rate'}>{rate ? rate.text : '—'}</span>
      <span className="opponent-grid-record">
        {cell.wins}–{cell.losses}
      </span>
    </>
  );
  return (
    <td className={classes.filter(Boolean).join(' ')} style={style} title={title}>
      {href ? (
        // Only the deck links have a destination distinct from the row label.
        <a
          className="opponent-grid-tile opponent-grid-open"
          href={href}
          tabIndex={deckLink ? undefined : -1}
          aria-label={`${title}${rate ? `, ${rate.text.replace(/[()]/g, '')} win rate` : ''}`}
        >
          {content}
        </a>
      ) : (
        <span className="opponent-grid-tile">{content}</span>
      )}
      {plan && <PlanLink state={plan.state} href={plan.href} label={row.label + phrase} />}
    </td>
  );
}

function RowLabel({
  row,
  card,
  expander,
  openHref,
  onUnnamed,
  labelHref,
}: {
  row: GridRow;
  card?: string | null;
  expander?: ReactNode;
  /** The row's page; absent for rows that open nothing. */
  openHref?: string;
  onUnnamed?: OpponentGridProps['onUnnamed'];
  labelHref?: (row: GridRow) => string | undefined;
}) {
  const text = <span className="opponent-grid-label-text">{row.label}</span>;
  const href = row.notNamed ? undefined : labelHref?.(row);
  let label: ReactNode;
  if (openHref) {
    label = (
      <a className="opponent-grid-label-link opponent-grid-open" href={openHref} title={row.label}>
        {text}
      </a>
    );
  } else if (row.notNamed && onUnnamed) {
    label = (
      <button type="button" className="matchups-inspect" onClick={(event) => onUnnamed(event.currentTarget)}>
        {text}
      </button>
    );
  } else if (href) {
    label = (
      <a className="opponent-grid-label-link table-link" href={href} title={row.label}>
        {text}
      </a>
    );
  } else {
    label = (
      <span className="opponent-grid-label-plain" title={row.label}>
        {text}
      </span>
    );
  }
  const source = row.source ? SOURCE_LABELS[row.source] : undefined;
  return (
    <th scope="row" className={card ? 'opponent-grid-label grid-has-art' : 'opponent-grid-label'}>
      {card && <MatchupArt card={card} />}
      <span className="opponent-grid-label-inner">
        {expander}
        {row.colors ? <ColorPips colors={row.colors} size={14} /> : null}
        {label}
        {source ? (
          <span className={row.source === 'list' ? 'opponent-grid-source opponent-grid-source-list' : 'opponent-grid-source'}>
            {source}
          </span>
        ) : null}
      </span>
    </th>
  );
}

function FacedCell({ row, model }: { row: GridRow; model: OpponentGridModel }) {
  // Scaled to named rows; with none named, a row with games is full (as on the deck page).
  const width = model.maxGames > 0 ? Math.min(100, (100 * row.games) / model.maxGames) : row.games > 0 ? 100 : 0;
  const share = model.totalGames > 0 ? ((100 * row.games) / model.totalGames).toFixed(1) : '0.0';
  return (
    <td className="opponent-grid-faced">
      <span className="opponent-grid-faced-inner">
        <span className="opponent-grid-bar" aria-hidden="true">
          <span className="opponent-grid-bar-fill" style={{ width: `${width}%` }} />
        </span>
        <span className="opponent-grid-faced-count">{row.games}</span>
        <span className="opponent-grid-faced-share">{share}%</span>
      </span>
    </td>
  );
}

/** Rows' noun for the count line: "opponent decks", "opponent colors". */
function countNoun(rowHeader: string, count: number, noun?: { one: string; many: string }): string {
  if (noun) {
    return count === 1 ? noun.one : noun.many;
  }
  const derived = rowHeader.toLowerCase();
  return count === 1 || derived.endsWith('s') ? derived : `${derived}s`;
}

/**
 * Opponent decks (or colour combinations) down the side; Faced, All your decks
 * and your most played decks across the top. Each cell is a win rate over
 * W–L on a red-to-green tint that grows stronger with more games.
 */
export function OpponentGrid({
  caption,
  rowHeader,
  model,
  rows,
  detail,
  pageSize = 12,
  paginationKey = '',
  rowHref,
  deckHref,
  overview,
  recordPlan,
  onUnnamed,
  memoryKey,
  labelHref,
  emptyText,
  rowNoun,
  totalHeader = ALL_DECKS,
  cellPhrase = defaultPhrase,
  single = false,
}: OpponentGridProps) {
  const [expanded, setExpanded] = useState<string>();
  const shownRows = rows ?? model.rows;
  const [memory] = useState(() => readMemory(memoryKey));
  const [requestedSort, setRequestedSortState] = useState<GridSort>(memory?.sort ?? DEFAULT_SORT);
  const [pagination, setPaginationState] = useState(memory?.pagination ?? { key: paginationKey, page: 1 });
  // A deck column that left (filters changed) falls back to the default sort.
  const sort =
    requestedSort.key.startsWith('deck:') && !model.columns.includes(requestedSort.key.slice('deck:'.length))
      ? DEFAULT_SORT
      : requestedSort;
  const sortedRows = useMemo(
    () => sortGridRows(shownRows, sort, model.rateColumns),
    [shownRows, sort, model.rateColumns],
  );

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const requestedPage = pagination.key === paginationKey ? pagination.page : 1;
  const activePage = Math.min(requestedPage, pageCount);
  const pageStart = (activePage - 1) * pageSize;
  const visibleRows = sortedRows.slice(pageStart, pageStart + pageSize);
  const isPaginated = sortedRows.length > pageSize;

  if (shownRows.length === 0) {
    return <p className="empty-state">{emptyText}</p>;
  }

  function setRequestedSort(next: GridSort) {
    setRequestedSortState(next);
    storeMemory(memoryKey, { sort: next, pagination: { key: paginationKey, page: 1 } });
  }

  function setPagination(next: { key: string; page: number }) {
    setPaginationState(next);
    storeMemory(memoryKey, { sort: requestedSort, pagination: next });
  }

  function changeSort(key: GridSortKey) {
    setPagination({ key: paginationKey, page: 1 });
    if (key === sort.key) {
      setRequestedSort({ key, direction: sort.direction === 'asc' ? 'desc' : 'asc' });
    } else {
      // Names read A–Z first; numbers biggest first.
      setRequestedSort({ key, direction: key === 'label' ? 'asc' : 'desc' });
    }
  }

  function changePage(page: number) {
    setPagination({ key: paginationKey, page: Math.min(Math.max(page, 1), pageCount) });
  }

  const shownGames = shownRows.reduce((total, row) => total + row.games, 0);
  // "Not named" is not a deck: it counts toward the games, not the rows.
  const unnamed = shownRows.find((row) => row.notNamed);
  const namedCount = shownRows.filter((row) => !row.notNamed).length;

  return (
    <div className={single ? 'opponent-grid opponent-grid-single table-container' : 'opponent-grid table-container'}>
      <div className="opponent-grid-scroll" role="region" aria-label={caption} tabIndex={0}>
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <SortHeader label={rowHeader} sortKey="label" sort={sort} className="opponent-grid-label-head" onSort={changeSort} />
              <SortHeader label="Faced" sortKey="games" sort={sort} className="opponent-grid-faced-head" onSort={changeSort} />
              <SortHeader label={totalHeader} sortKey="total" sort={sort} className="opponent-grid-deck-head opponent-grid-total" onSort={changeSort}>
                <span className="opponent-grid-deck-name">{totalHeader}</span>
              </SortHeader>
              {model.columns.map((deck) => (
                <SortHeader
                  key={deck}
                  label={deck}
                  sortKey={`deck:${deck}`}
                  sort={sort}
                  className="opponent-grid-deck-head"
                  onSort={changeSort}
                >
                  <span className="opponent-grid-deck-name">{deck}</span>
                </SortHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const content = detail?.(row);
              const open = expanded === row.key;
              return <Fragment key={row.key}>
              <tr className={row.notNamed ? 'opponent-grid-not-named' : undefined}>
                <RowLabel row={row} card={overview?.get(row.names[0])?.card}
                  expander={content && <button type="button" className="row-expander color-expander"
                    aria-expanded={open} aria-label={(open ? 'Hide' : 'Show') + ' archetypes for ' + row.label}
                    onClick={() => setExpanded(open ? undefined : row.key)}><ChevronRight size={15} /></button>}
                  onUnnamed={onUnnamed} openHref={row.opensFocus ? rowHref?.(row) : undefined} labelHref={labelHref} />
                <FacedCell row={row} model={model} />
                <RateCellView
                  row={row}
                  phrase={cellPhrase(totalHeader, true)}
                  cell={row.total}
                  plan={recordPlan?.(row)}
                  className="opponent-grid-total"
                  href={row.opensFocus ? rowHref?.(row) : !row.notNamed ? labelHref?.(row) : undefined}
                />
                {model.columns.map((deck) => {
                  const plans = overview?.get(row.names[0])?.plans;
                  const state = plans && Object.hasOwn(plans, deck) ? plans[deck] : undefined;
                  const link = (row.opensFocus || labelHref) && deckHref && row.cells[deck] ? deckHref : undefined;
                  return <RateCellView
                    key={deck}
                    row={row}
                    phrase={cellPhrase(deck, false)}
                    cell={row.cells[deck]}
                    deckLink={!!link}
                    href={link ? link(row, deck) : row.opensFocus ? rowHref?.(row) : undefined}
                    plan={link && state ? { state, href: link(row, deck, 'sideboard') } : undefined}
                  />;
                })}
              </tr>
              {content && open && <tr className="color-detail"><td colSpan={model.columns.length + 3}>{content}</td></tr>}
              </Fragment>;
            })}
          </tbody>
        </table>
      </div>
      {isPaginated ? (
        <TablePagination
          caption={caption}
          currentPage={activePage}
          pageCount={pageCount}
          pageSize={pageSize}
          totalRows={sortedRows.length}
          fullControls
          onPageChange={changePage}
        />
      ) : null}
      <div className="opponent-grid-key">
        <p className="opponent-grid-count">
          {namedCount} {countNoun(rowHeader, namedCount, rowNoun)} · {gamesText(shownGames)}
          {unnamed && onUnnamed ? (
            <> · <button type="button" className="matchups-inspect" onClick={(event) => onUnnamed(event.currentTarget)}>
              Review {unnamed.games} unnamed {unnamed.games === 1 ? 'game' : 'games'}
            </button></>
          ) : null}
        </p>
        <p className="opponent-grid-legend" aria-hidden="true">
          <span>0%</span>
          <span className="opponent-grid-legend-scale" />
          <span>100%</span>
        </p>
        <p className="opponent-grid-note">
          Color gets stronger with more games; under {LOW_SAMPLE} the rate is in brackets.
        </p>
      </div>
    </div>
  );
}
