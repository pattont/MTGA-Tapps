import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SnapshotFilters } from '../api';
import {
  columnSortLabel,
  DECK_SORT_OPTIONS,
  deckColumnsFor,
  deckSortOptionId,
  readDeckSort,
  storeDeckSort,
  type DeckSort,
  type DeckWithCombatRow,
} from '../deckColumns';
import { fetchDeckList, type DeckListResponse, type DeleteResult } from '../deleteApi';
import { deleteResultText, keepListed, pickAll, plural } from '../editSelection';
import { decksRouteHash } from '../routes';
import { DeleteDecksDialog } from './DeleteDialogs';
import { EditButton, SelectionBar } from './EditSelection';
import { FilterBar } from './FilterBar';
import { Section } from './Section';
import { SortableTable } from './SortableTable';

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; response: DeckListResponse; refreshError?: string }
  | { status: 'error'; message: string };

const PAGE_SIZE = 20;

/**
 * All Decks (#/decks): every deck with games in view, as the Overview's Decks
 * table draws them, with Edit to delete decks from the tracker (all of a
 * deck's games, whole matches, and its sideboard plans).
 */
export function AllDecksPage({
  filters = {},
  onFiltersChange,
}: {
  filters?: SnapshotFilters;
  onFiltersChange?: (filters: SnapshotFilters) => void;
}) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [retryToken, setRetryToken] = useState(0);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<DeckSort>(readDeckSort);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [pageRows, setPageRows] = useState<DeckWithCombatRow[]>([]);
  const [deleteOpener, setDeleteOpener] = useState<HTMLElement | null>(null);
  const [result, setResult] = useState('');

  useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    fetchDeckList(filters, controller.signal)
      .then((response) => {
        if (!ignore) setLoadState({ status: 'loaded', response });
      })
      .catch((error: unknown) => {
        if (ignore || (error instanceof Error && error.name === 'AbortError')) return;
        const message = error instanceof Error ? error.message : 'Decks API failed';
        setLoadState((current) =>
          current.status === 'loaded' ? { ...current, refreshError: message } : { status: 'error', message },
        );
      });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [filters, retryToken]);

  const changeSort = (next: DeckSort) => {
    setSort(next);
    storeDeckSort(next);
  };
  const sortId = deckSortOptionId(sort);
  const columns = useMemo(() => deckColumnsFor(sort.key), [sort.key]);
  const decks = useMemo(
    () => (loadState.status === 'loaded' ? (loadState.response.decks as DeckWithCombatRow[]) : []),
    [loadState],
  );
  const shown = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return query ? decks.filter((row) => row.deck_name.toLocaleLowerCase().includes(query)) : decks;
  }, [decks, search]);
  // Nothing stays ticked out of sight: a search or a reload drops what it hides.
  const selected = useMemo(() => keepListed(picked, shown.map((row) => row.deck_name)), [picked, shown]);
  const selectedGames = useMemo(
    () => shown.filter((row) => selected.has(row.deck_name)).reduce((sum, row) => sum + row.games, 0),
    [selected, shown],
  );
  const leaveEditing = useCallback(() => {
    setEditing(false);
    setPicked(new Set());
  }, []);
  const pageNames = pageRows.map((row) => row.deck_name);

  if (loadState.status === 'loading') {
    return (
      <p className="state-panel" role="status" aria-busy="true">
        Loading your decks...
      </p>
    );
  }
  if (loadState.status === 'error') {
    return (
      <div className="state-panel error-state" role="alert">
        <p>{loadState.message}</p>
        <button className="retry-button" type="button" onClick={() => setRetryToken((token) => token + 1)}>
          Retry
        </button>
      </div>
    );
  }

  const { response } = loadState;
  return (
    <>
      {loadState.refreshError ? (
        <p className="refresh-status refresh-status-error" role="alert">
          Refresh failed: {loadState.refreshError} — showing the last loaded data.
        </p>
      ) : null}
      <Section
        id="all-decks-list"
        description={`Every deck you have games with (${plural(response.total, 'deck')}), with its record and combat stats.`}
      >
        {editing ? (
          <SelectionBar
            label="Selected decks"
            count={selected.size}
            countText={`${plural(selected.size, 'deck')} selected`}
            note={
              filters.format || filters.days || filters.since || filters.until
                ? `Every game of ${selected.size === 1 ? 'the deck' : 'these decks'} goes, not only those in view`
                : plural(selectedGames, 'game')
            }
            emptyText="Tick the decks to delete from the tracker, with all their games."
            canSelectPage={pageNames.some((name) => !selected.has(name))}
            deleteText={`Delete ${plural(selected.size, 'deck')}`}
            onSelectNone={() => setPicked(new Set())}
            onSelectPage={() => setPicked(pickAll(selected, pageNames))}
            onDelete={setDeleteOpener}
            onDone={leaveEditing}
          />
        ) : (
          <FilterBar
            filters={filters}
            hideDeck
            onChange={(next) => onFiltersChange?.(next)}
            options={response.filter_options}
            trailing={
              <EditButton
                disabled={!decks.length}
                onClick={() => {
                  setResult('');
                  setEditing(true);
                }}
              />
            }
          />
        )}
        <div className="table-filter table-filter-row">
          <div className="table-filter-controls">
            <input
              type="search"
              aria-label="Search decks"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search decks"
            />
            <select
              aria-label="Sort decks"
              value={sortId}
              onChange={(event) => {
                const option = DECK_SORT_OPTIONS.find((item) => item.id === event.target.value);
                if (option) changeSort(option.sort);
              }}
            >
              {DECK_SORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
              {sortId === 'column' ? (
                <option value="column" disabled>
                  {columnSortLabel(sort)}
                </option>
              ) : null}
            </select>
          </div>
        </div>
        {result ? (
          <p className="delete-result" role="status">
            {result}
          </p>
        ) : null}
        {deleteOpener ? (
          <DeleteDecksDialog
            deckNames={shown.filter((row) => selected.has(row.deck_name)).map((row) => row.deck_name)}
            returnFocus={deleteOpener}
            onClose={() => setDeleteOpener(null)}
            onDeleted={(deleted: DeleteResult) => {
              setDeleteOpener(null);
              leaveEditing();
              setResult(deleteResultText(deleted, 'decks'));
              setRetryToken((token) => token + 1);
            }}
          />
        ) : null}
        {decks.length ? (
          <SortableTable
            caption="All decks"
            columns={columns}
            getRowKey={(row) => row.deck_name}
            sort={sort}
            onSortChange={changeSort}
            pageSize={PAGE_SIZE}
            paginationControls="full"
            paginationKey={`${search.trim().toLocaleLowerCase()}:${decksRouteHash(filters)}:${sortId}`}
            rows={shown}
            onPageRowsChange={setPageRows}
            selection={
              editing
                ? {
                    isSelected: (row) => selected.has(row.deck_name),
                    onToggle: (row) => {
                      const next = new Set(selected);
                      if (next.has(row.deck_name)) next.delete(row.deck_name);
                      else next.add(row.deck_name);
                      setPicked(next);
                    },
                    label: (row) => `Select ${row.deck_name}`,
                  }
                : undefined
            }
          />
        ) : (
          <p className="state-panel">No games with any deck in view.</p>
        )}
      </Section>
    </>
  );
}
