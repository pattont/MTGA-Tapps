import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { sortRows, type SortDirection } from '../sort';
import { TablePagination } from './TablePagination';

interface StoredSort {
  key: string;
  direction: SortDirection;
}

function readStoredSort(caption: string): StoredSort | null {
  try {
    const raw = sessionStorage.getItem(`mtga-table-sort:${caption}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as StoredSort;
    if (typeof parsed?.key === 'string' && (parsed.direction === 'asc' || parsed.direction === 'desc')) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function storeSort(caption: string, sort: StoredSort): void {
  try {
    sessionStorage.setItem(`mtga-table-sort:${caption}`, JSON.stringify(sort));
  } catch {
    // Persistence is best-effort only.
  }
}

type SortValue = string | number | boolean | null | undefined;

export interface Column<T extends object> {
  key: keyof T;
  header: string;
  render?: (row: T) => ReactNode;
  sortValue?: (row: T) => SortValue;
  sortable?: boolean;
  /** Keep the sort rule when a responsive layout moves a column into row details. */
  hidden?: boolean;
  numeric?: boolean;
  /** Center header + cells — for short categorical badges (Outcome, status). */
  center?: boolean;
}

export interface InitialSort<T extends object> {
  key: keyof T;
  direction: SortDirection;
}

/** A table's sort, e.g. one chosen from a dropdown beside the table. */
export type TableSort<T extends object> = InitialSort<T>;

interface SortableTableProps<T extends object> {
  caption: string;
  emptyMessage?: string;
  columns: Column<T>[];
  compact?: boolean;
  /** A wide list: in a narrow box its headers wrap and cells pad less, so it fits a laptop window instead of scrolling. */
  fit?: boolean;
  getRowKey: (row: T) => string | number;
  rows: T[];
  initialSort?: InitialSort<T>;
  /**
   * Controlled sort: the caller owns it (and its persistence), and header
   * clicks call onSortChange. The key may name a row field with no column
   * (e.g. a dropdown-only "last played"); then no header shows as active.
   */
  sort?: TableSort<T>;
  onSortChange?: (sort: TableSort<T>) => void;
  pageSize?: number;
  paginationControls?: 'simple' | 'full';
  paginationKey?: string | number;
  /**
   * Rows nested under a parent row (e.g. the games of a Bo3 match). A parent
   * with sub-rows gets an expander chevron in its first cell; sub-rows render
   * beneath it, excluded from sorting and pagination counts.
   */
  getSubRows?: (row: T) => T[] | null | undefined;
  /**
   * Full-width detail content for a row (e.g. a Brawl game's commander
   * matchup). A row with detail gets the same expander chevron; the detail
   * renders in one cell spanning every column.
   */
  renderDetailRow?: (row: T) => ReactNode | null | undefined;
  /** The expander's aria-labels, closed and open; match games by default. */
  expanderLabels?: { show: string; hide: string };
  /** Extra class for a row's <tr>, e.g. to highlight changed rows. */
  getRowClassName?: (row: T) => string | undefined;
  /**
   * Totals row rendered in a <tfoot>, keyed by column key — e.g.
   * `{ display_name: 'Total', quantity: 60 }`. Unkeyed columns stay empty.
   * Always reflects the FULL row set (sorting and pagination don't move it).
   */
  footerCells?: Partial<Record<string, ReactNode>>;
  /** Checkboxes in a first column (edit mode). */
  selection?: TableSelection<T>;
  /** The rows of the page on screen, whenever they change (Select all on this page). */
  onPageRowsChange?: (rows: T[]) => void;
}

/** Edit mode's checkboxes: a first column with one box a row (All Games, All Decks). */
export interface TableSelection<T extends object> {
  isSelected: (row: T) => boolean;
  onToggle: (row: T) => void;
  /** The box's accessible name, e.g. "Select the game of 3 Dec, 18:00". */
  label: (row: T) => string;
  disabled?: boolean;
}

/** "Dmg Dealt / Game" breaks only before its slash: never a slash or one word alone on a line. */
function headerText(header: string): ReactNode {
  const at = header.indexOf(' / ');
  if (at < 0) {
    return header;
  }
  return (
    <span>
      <span className="table-header-part">{header.slice(0, at)}</span>{' '}
      <span className="table-header-part">{header.slice(at + 1)}</span>
    </span>
  );
}

const DEFAULT_EXPANDER_LABELS = { show: 'Show match games', hide: 'Hide match games' };

export function SortableTable<T extends object>({
  caption,
  emptyMessage = 'No rows yet.',
  columns,
  compact = false,
  fit = false,
  getRowKey,
  rows,
  initialSort,
  sort,
  onSortChange,
  pageSize,
  paginationControls = 'simple',
  paginationKey = '',
  getSubRows,
  renderDetailRow,
  expanderLabels = DEFAULT_EXPANDER_LABELS,
  getRowClassName,
  footerCells,
  selection,
  onPageRowsChange,
}: SortableTableProps<T>) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string | number>>(() => new Set());

  function toggleExpanded(key: string | number) {
    setExpandedKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }
  const sortableColumns = useMemo(() => columns.filter((column) => column.sortable !== false), [columns]);
  const firstSortableKey = sortableColumns[0]?.key ?? null;
  const [sortKey, setSortKey] = useState<keyof T | null>(() => {
    const stored = readStoredSort(caption);
    if (stored && columns.some((column) => String(column.key) === stored.key)) {
      return stored.key as keyof T;
    }
    return initialSort?.key ?? firstSortableKey;
  });
  const [direction, setDirection] = useState<SortDirection>(() => {
    const stored = readStoredSort(caption);
    if (stored && columns.some((column) => String(column.key) === stored.key)) {
      return stored.direction;
    }
    return initialSort?.direction ?? 'asc';
  });
  const [pagination, setPagination] = useState({ key: paginationKey, page: 1 });
  const controlledKey = sort?.key ?? null;
  const requestedSortColumn =
    sortableColumns.find((column) => column.key === (sort ? controlledKey : sortKey)) ?? null;
  const activeSortColumn = sort ? requestedSortColumn : (requestedSortColumn ?? sortableColumns[0] ?? null);
  const activeDirection = sort ? sort.direction : requestedSortColumn ? direction : 'asc';

  const sortedRows = useMemo(() => {
    if (!activeSortColumn) {
      return controlledKey !== null ? sortRows(rows, controlledKey, activeDirection) : rows;
    }
    if (activeSortColumn.sortValue) {
      return sortRows(
        rows.map((row) => ({ row, value: activeSortColumn.sortValue?.(row) })),
        'value',
        activeDirection,
      ).map(({ row }) => row);
    }
    return sortRows(rows, activeSortColumn.key, activeDirection);
  }, [activeDirection, activeSortColumn, controlledKey, rows]);
  const pageCount = pageSize ? Math.max(1, Math.ceil(sortedRows.length / pageSize)) : 1;
  const requestedPage = pagination.key === paginationKey ? pagination.page : 1;
  const activePage = Math.min(requestedPage, pageCount);
  const pageStart = pageSize ? (activePage - 1) * pageSize : 0;
  const visibleRows = pageSize ? sortedRows.slice(pageStart, pageStart + pageSize) : sortedRows;
  const isPaginated = Boolean(pageSize && sortedRows.length > pageSize);
  const pageRowsKey = visibleRows.map((row) => String(getRowKey(row))).join('\u0000');
  useEffect(() => {
    onPageRowsChange?.(visibleRows);
    // Keyed by the rows' keys: a new array of the same rows is no change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRowsKey, onPageRowsChange]);
  const visibleColumns = columns.filter((column) => !column.hidden);
  const columnCount = visibleColumns.length + (selection ? 1 : 0);

  function toggleSort(key: keyof T) {
    setPagination({ key: paginationKey, page: 1 });
    if (sort) {
      const nextDirection = key === activeSortColumn?.key && activeDirection === 'asc' ? 'desc' : 'asc';
      onSortChange?.({ key, direction: nextDirection });
      return;
    }
    if (key === activeSortColumn?.key) {
      const nextDirection = activeDirection === 'asc' ? 'desc' : 'asc';
      setSortKey(key);
      setDirection(nextDirection);
      storeSort(caption, { key: String(key), direction: nextDirection });
      return;
    }
    setSortKey(key);
    setDirection('asc');
    storeSort(caption, { key: String(key), direction: 'asc' });
  }

  function changePage(page: number) {
    setPagination({ key: paginationKey, page: Math.min(Math.max(page, 1), pageCount) });
  }


  if (rows.length === 0 || visibleColumns.length === 0) {
    return <p className="empty-state">{emptyMessage}</p>;
  }

  return (
    <div className={`table-container${isPaginated ? ' table-container-paginated' : ''}${fit ? ' table-container-fit' : ''}`}>
      <div
        className={`table-wrap${compact ? ' table-wrap-compact' : ''}${fit ? ' table-wrap-fit' : ''}`}
        role="region"
        aria-label={caption}
        tabIndex={0}
      >
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              {selection ? (
                <th scope="col" className="table-select-cell">
                  <span className="visually-hidden">Select</span>
                </th>
              ) : null}
              {visibleColumns.map((column) => {
                const isSortable = column.sortable !== false;
                const isActive = activeSortColumn?.key === column.key;
                const ariaSort = isActive ? (activeDirection === 'asc' ? 'ascending' : 'descending') : 'none';

                return (
                  <th
                    key={String(column.key)}
                    scope="col"
                    aria-sort={ariaSort}
                    className={column.numeric ? 'num' : column.center ? 'center' : undefined}
                  >
                    {isSortable ? (
                      <button
                        className={isActive ? 'table-sort table-sort-active' : 'table-sort'}
                        type="button"
                        onClick={() => toggleSort(column.key)}
                      >
                        {headerText(column.header)}
                        <span className="table-sort-icon" aria-hidden="true">
                          {isActive ? (activeDirection === 'asc' ? '↑' : '↓') : '↕'}
                        </span>
                      </button>
                    ) : (
                      headerText(column.header)
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const rowKey = getRowKey(row);
              const subRows = getSubRows?.(row) ?? null;
              const detail = renderDetailRow?.(row) ?? null;
              const expandable = Boolean((subRows && subRows.length > 0) || detail);
              const expanded = expandable && expandedKeys.has(rowKey);
              const selected = selection ? selection.isSelected(row) : false;
              const rowClasses = [
                expandable ? 'table-row-expandable' : null,
                expanded ? 'table-row-expanded' : null,
                selected ? 'table-row-selected' : null,
                getRowClassName?.(row) ?? null,
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <Fragment key={rowKey}>
                  <tr className={rowClasses || undefined}>
                    {selection ? (
                      <td className="table-select-cell">
                        <label className="table-select" title={selection.label(row)}>
                          <input
                            className="table-select-check"
                            type="checkbox"
                            aria-label={selection.label(row)}
                            checked={selected}
                            disabled={selection.disabled}
                            onChange={() => selection.onToggle(row)}
                          />
                        </label>
                      </td>
                    ) : null}
                    {visibleColumns.map((column, columnIndex) => (
                      <td key={String(column.key)} className={column.numeric ? 'num' : column.center ? 'center' : undefined}>
                        {columnIndex === 0 && expandable ? (
                          <span className="row-expander-cell">
                            <button
                              aria-expanded={expanded}
                              aria-label={expanded ? expanderLabels.hide : expanderLabels.show}
                              className="row-expander"
                              type="button"
                              onClick={() => toggleExpanded(rowKey)}
                            >
                              {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                            </button>
                            {column.render ? column.render(row) : String(row[column.key] ?? '')}
                          </span>
                        ) : column.render ? (
                          column.render(row)
                        ) : (
                          String(row[column.key] ?? '')
                        )}
                      </td>
                    ))}
                  </tr>
                  {expanded && detail ? (
                    <tr className={selected ? 'table-subrow table-detail-row table-row-selected' : 'table-subrow table-detail-row'}>
                      <td colSpan={columnCount}>{detail}</td>
                    </tr>
                  ) : null}
                  {expanded && subRows
                    ? subRows.map((subRow) => (
                        // A selected parent's rows read as selected: they go with it (no box of their own).
                        <tr key={getRowKey(subRow)} className={selected ? 'table-subrow table-row-selected' : 'table-subrow'}>
                          {selection ? <td className="table-select-cell" /> : null}
                          {visibleColumns.map((column) => (
                            <td key={String(column.key)} className={column.numeric ? 'num' : column.center ? 'center' : undefined}>
                              {column.render ? column.render(subRow) : String(subRow[column.key] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))
                    : null}
                </Fragment>
              );
            })}
          </tbody>
          {footerCells ? (
            <tfoot>
              <tr className="table-footer-row">
                {selection ? <td className="table-select-cell" /> : null}
                {visibleColumns.map((column) => (
                  <td key={String(column.key)} className={column.numeric ? 'num' : column.center ? 'center' : undefined}>
                    {footerCells[String(column.key)] ?? ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {isPaginated ? (
        <TablePagination
          caption={caption}
          currentPage={activePage}
          pageCount={pageCount}
          pageSize={pageSize ?? sortedRows.length}
          totalRows={sortedRows.length}
          fullControls={paginationControls === 'full'}
          onPageChange={changePage}
        />
      ) : null}
    </div>
  );
}
