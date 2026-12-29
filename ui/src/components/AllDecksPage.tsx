import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import type { FilterOptions, SnapshotFilters } from '../api';
import { CoachReportDialog } from '../coach/CoachReportDialog';
import { countColorOptions, hasColors } from '../colorOptions';
import {
  columnSortLabel,
  DECK_SORT_OPTIONS,
  deckSortOptionId,
  readDeckSort,
  storeDeckSort,
  type DeckSort,
  type DeckWithCombatRow,
} from '../deckColumns';
import { fetchDeckList, type DeckListResponse, type DeleteResult } from '../deleteApi';
import { deleteResultText, keepListed, pickAll, plural } from '../editSelection';
import { normalizeQuickFilterId, quickFilterFormats } from '../quickFilters';
import { decksRouteHash } from '../routes';
import { DeckMinimumGames } from './DeckMinimumGames';
import { ColorSelect } from './ColorSelect';
import { DeleteDecksDialog } from './DeleteDialogs';
import { EditButton, SelectionBar } from './EditSelection';
import { FilterBar } from './FilterBar';
import { FormatQuickFilters } from './FormatQuickFilters';
import { Section } from './Section';
import { DeckTable } from './DeckTable';

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; response: DeckListResponse; refreshError?: string }
  | { status: 'error'; message: string };

const PAGE_SIZE = 20;

/**
 * The formats on record (the payload's `filter_options`, the same whatever the
 * filters), kept between visits so a format pill can be sent as raw formats
 * with the first request.
 */
let knownFormats: FilterOptions['formats'] | null = null;

/**
 * All Decks (#/decks): every deck with games in view, as the Overview's Decks
 * table draws them, filtered the way All Games is (the deck picker with its
 * search, the period, the format pills), with Edit to delete decks from the
 * tracker (all of a deck's games, whole matches, and its sideboard plans) and
 * the Deck Report, both right above the table.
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
  const [sort, setSort] = useState<DeckSort>(readDeckSort);
  const [coachOpener, setCoachOpener] = useState<HTMLElement | null>(null);
  const quick = normalizeQuickFilterId(filters.quick);
  const { days, format, season, since, until, minGames = 0 } = filters;
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [pageRows, setPageRows] = useState<DeckWithCombatRow[]>([]);
  const [deleteOpener, setDeleteOpener] = useState<HTMLElement | null>(null);
  const [result, setResult] = useState('');

  useEffect(() => {
    const scope = { days, format, season, since, until };
    let ignore = false;
    const controller = new AbortController();
    const load = async () => {
      if (quick !== 'all' && knownFormats === null) {
        // A link that opens on a pill: learn the formats on record first.
        knownFormats = (await fetchDeckList(scope, controller.signal)).filter_options.formats;
      }
      const response = await fetchDeckList(scope, controller.signal, quickFilterFormats(quick, knownFormats ?? []));
      knownFormats = response.filter_options.formats;
      return response;
    };
    load()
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
  }, [days, format, season, since, until, quick, retryToken]);

  const changeSort = (next: DeckSort) => {
    setSort(next);
    storeDeckSort(next);
  };
  const sortId = deckSortOptionId(sort);
  const decks = useMemo(
    () => (loadState.status === 'loaded' ? (loadState.response.decks as DeckWithCombatRow[]) : []),
    [loadState],
  );
  // The deck picker shows that deck's row alone; the request never names it.
  const colorChoices = useMemo(() => countColorOptions(decks.map((row) => row.colors)), [decks]);
  // A picked combination no deck in view has any more is no filter.
  const pickedColors = colorChoices.some((option) => option.value === filters.deckColors) ? (filters.deckColors ?? '') : '';
  const shown = useMemo(
    () => decks.filter((row) => row.games >= minGames && (!filters.deck || row.deck_name === filters.deck)
      && hasColors(row.colors, pickedColors)),
    [decks, filters.deck, minGames, pickedColors],
  );
  const deckNames = useMemo(
    () => decks.map((row) => row.deck_name).sort((a, b) => a.localeCompare(b)),
    [decks],
  );
  // Nothing stays ticked out of sight: a filter or a reload drops what it hides.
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
        description={shown.length < response.total || minGames
          ? `Showing ${shown.length} of ${plural(response.total, 'deck')}.`
          : `Compare records, playstyles, and combat stats for ${plural(response.total, 'deck')}.`}
      >
        {editing ? null : (
          <FilterBar
            filters={filters}
            hideDeckLabel
            hideFormat
            wideDeck
            onChange={(next) => onFiltersChange?.(next)}
            options={{ decks: deckNames, formats: response.filter_options.formats }}
            extra={
              <>
                <ColorSelect
                  label="Deck colors"
                  unit="deck"
                  options={colorChoices}
                  value={pickedColors}
                  onChange={(deckColors) => onFiltersChange?.({ ...filters, deckColors: deckColors || undefined })}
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
                <DeckMinimumGames
                  value={minGames}
                  onChange={(minimum) => onFiltersChange?.({ ...filters, minGames: minimum || undefined })}
                />
              </>
            }
          />
        )}
        <div className="list-toolbar">
          <FormatQuickFilters
            value={quick}
            onChange={(id) => onFiltersChange?.({ ...filters, quick: id === 'all' ? undefined : id })}
          />
          {editing ? null : (
            <div className="list-toolbar-actions">
              <EditButton
                disabled={!shown.length}
                onClick={() => {
                  setResult('');
                  setEditing(true);
                }}
              />
              <button
                className="deck-export-button deck-report-button"
                type="button"
                title="A PDF of a deck's results and losses to share with a friend or someone helping you improve"
                onClick={(event) => setCoachOpener(event.currentTarget)}
              >
                <ClipboardList aria-hidden="true" />
                Deck Report
              </button>
            </div>
          )}
        </div>
        {editing ? (
          <SelectionBar
            label="Selected decks"
            count={selected.size}
            countText={`${plural(selected.size, 'deck')} selected`}
            note={
              filters.format || quick !== 'all' || filters.days || filters.since || filters.until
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
        ) : null}
        {coachOpener ? (
          <CoachReportDialog
            decks={response.filter_options.decks}
            start={{ deck: filters.deck, format: filters.format, days: filters.days, since: filters.since, until: filters.until }}
            onClose={() => setCoachOpener(null)}
            returnFocus={coachOpener}
          />
        ) : null}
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
        {shown.length ? (
          <DeckTable
            caption="All decks"
            sort={sort}
            onSortChange={changeSort}
            pageSize={PAGE_SIZE}
            paginationKey={`${decksRouteHash(filters)}:${pickedColors}:${sortId}`}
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
          <p className="state-panel">
            {minGames ? 'No decks match these filters. Try a lower minimum.'
              : filters.deck && decks.length ? `No games with ${filters.deck} in view.` : 'No games with any deck in view.'}
          </p>
        )}
      </Section>
    </>
  );
}
