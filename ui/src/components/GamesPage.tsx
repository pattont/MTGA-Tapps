import { GameSearchForm } from './GameSearchForm';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, FileText } from 'lucide-react';
import {
  fetchAllGames,
  type AllGamesResponse,
  type AllGamesRow,
  type SnapshotFilters,
} from '../api';
import { colorComboLabel } from '../colorCombos';
import { countColorOptions, type ColorOption } from '../colorOptions';
import { formatDateTime } from '../format';
import { gameCount, queueLabel } from '../formatMix';
import { groupRecentGames } from '../matchRollup';
import { makeRecentGameColumns, type RecentGameWithDrawQuality } from '../recentGameColumns';
import { CommanderLine } from './CommanderLine';
import { MatchRecordDetail } from './MatchRecordDetail';
import { normalizeQuickFilterId, resolveQuickFilter } from '../quickFilters';
import { FormatQuickFilters } from './FormatQuickFilters';
import { gamesRouteHash } from '../routes';
import { ColorSelect } from './ColorSelect';
import { FilterBar } from './FilterBar';
import { Section } from './Section';
import { SortableTable } from './SortableTable';
import { CoachReportDialog } from '../coach/CoachReportDialog';
import { GamesReportDialog, type GamesReportPeriod } from '../gamesReport/GamesReportDialog';
import { SelectedGamesReportDialog } from '../gamesReport/SelectedGamesReportDialog';
import { rowsInView } from '../gamesReport/viewRows';
import { DeleteGamesDialog } from './DeleteDialogs';
import { EditButton, SelectionBar } from './EditSelection';
import type { DeleteResult } from '../deleteApi';
import {
  deleteResultText,
  expandPicked,
  gameSelectionText,
  keepListed,
  matchGroups,
  pickAll,
  selectionTally,
  toggleGame,
} from '../editSelection';

const REFRESH_MS = 60_000;

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; response: AllGamesResponse; refreshError?: string }
  | { status: 'error'; message: string };

/** The format pill in words for the Games Report ("Standard", "Standard · BO3"); none for All. */
function quickFilterLabel(id: string): string | undefined {
  const resolved = resolveQuickFilter(normalizeQuickFilterId(id));
  if (!resolved || resolved.family.id === 'all') return undefined;
  return resolved.refinement ? `${resolved.family.label} · ${resolved.refinement.label}` : resolved.family.label;
}

/** The picker's choices, with the picked combination kept even when no loaded game has it (a link from Matchups). */
function withPicked(options: ColorOption[], picked: string | undefined): ColorOption[] {
  if (!picked || options.some((option) => option.value === picked)) return options;
  return [{ value: picked, label: colorComboLabel(picked) ?? picked, games: 0 }, ...options];
}

export function GamesPage({
  filters = {},
  onFiltersChange,
}: {
  filters?: SnapshotFilters;
  onFiltersChange?: (filters: SnapshotFilters) => void;
}) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [quickFilter, setQuickFilter] = useState(() => normalizeQuickFilterId(filters.quick));
  const [retryToken, setRetryToken] = useState(0);
  const [coachOpener, setCoachOpener] = useState<HTMLElement | null>(null);
  const [gamesReportOpener, setGamesReportOpener] = useState<HTMLElement | null>(null);
  // Edit mode: the games ticked by hand (a match's other games follow), the
  // page on screen for Select all, the confirmation's opener and the last result.
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [pageRows, setPageRows] = useState<RecentGameWithDrawQuality[]>([]);
  const [deleteOpener, setDeleteOpener] = useState<HTMLElement | null>(null);
  // The Games Report of the ticked games (Edit mode), opened from the selection bar.
  const [selectedReportOpener, setSelectedReportOpener] = useState<HTMLElement | null>(null);
  const [result, setResult] = useState('');

  // Bookmarkable quick filter: the chip is read from the URL on mount and
  // written back on click, so a bookmarked ?q=bo3 view survives refresh.
  function selectQuickFilter(id: string) {
    setQuickFilter(id);
    try {
      const next = { ...filters };
      if (id === 'all') {
        delete next.quick;
      } else {
        next.quick = id;
      }
      window.history.replaceState(null, '', gamesRouteHash(next));
    } catch {
      // history API unavailable; the chip still works for this visit.
    }
  }

  useEffect(() => {
    window.scrollTo(0, 0);
    let ignore = false;
    let activeController: AbortController | null = null;

    async function load() {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      try {
        const response = await fetchAllGames(filters, controller.signal);
        if (!ignore) {
          setLoadState({ status: 'loaded', response });
        }
      } catch (error: unknown) {
        if (ignore || (error instanceof Error && error.name === 'AbortError')) {
          return;
        }
        const message = error instanceof Error ? error.message : 'Games API failed';
        setLoadState((current) =>
          current.status === 'loaded'
            ? { ...current, refreshError: message }
            : { status: 'error', message },
        );
      }
    }

    void load();
    const refreshId = window.setInterval(() => {
      if (!document.hidden) {
        void load();
      }
    }, REFRESH_MS);
    return () => {
      ignore = true;
      activeController?.abort();
      window.clearInterval(refreshId);
    };
  }, [filters, retryToken]);

  // Recent Games' columns: a game's page and replay come back to this list as it is filtered.
  const tableColumns = useMemo(
    () =>
      makeRecentGameColumns({
        returnHash: gamesRouteHash({ ...filters, quick: quickFilter === 'all' ? undefined : quickFilter }),
      }),
    [filters, quickFilter],
  );
  const loadedResponse = loadState.status === 'loaded' ? loadState.response : null;
  const rows = useMemo(() => loadedResponse?.games ?? [], [loadedResponse]);

  const filterOptions = useMemo(() => {
    const decks = Array.from(new Set(rows.map((row) => row.deck_name))).sort((a, b) =>
      a.localeCompare(b),
    );
    const formats = new Map<string, string>();
    for (const row of rows) {
      const raw = (row as AllGamesRow & { raw_format?: string | null }).raw_format;
      if (raw && !formats.has(raw)) {
        formats.set(raw, row.format_label);
      }
    }
    return {
      decks,
      formats: Array.from(formats.entries()).map(([raw_format, format_label]) => ({
        raw_format,
        format_label,
      })),
    };
  }, [rows]);

  const view = useMemo(() => ({ ...filters, quick: quickFilter }), [filters, quickFilter]);
  const visibleRows = useMemo(() => rowsInView(rows, view), [rows, view]);
  const formatLabel = filters.queue ? queueLabel(filters.queue) : quickFilterLabel(quickFilter);
  // The table: the games in view with each Best-of-3 match as one row, as Recent Games shows them
  // (filtered per game first, then grouped). The Games Report keeps the per-game rows.
  const tableRows = useMemo(() => groupRecentGames(visibleRows), [visibleRows]);
  // The color pickers offer the combinations of the games loaded; a picked one stays listed with none left.
  const deckColorChoices = useMemo(() => withPicked(countColorOptions(rows.map((row) => row.deck_colors)), filters.deckColors), [filters.deckColors, rows]);
  const oppColorChoices = useMemo(() => withPicked(countColorOptions(rows.map((row) => row.opp_colors)), filters.colors), [filters.colors, rows]);

  // The Games Report's other periods: the page's filters with the period replaced, then the table's own filter.
  const loadReportRows = useCallback(
    async (period: GamesReportPeriod, signal: AbortSignal) => {
      const response = await fetchAllGames({ ...filters, days: period.days, since: period.since, until: period.until }, signal);
      return rowsInView(response.games, view);
    },
    [filters, view],
  );

  // A match's games go together: the groups come from every loaded game, so a
  // game of the match hidden by a filter is counted too.
  const groups = useMemo(() => matchGroups(rows), [rows]);
  // Nothing stays ticked out of sight: what a filter or a reload hides is not picked.
  const shownPicked = useMemo(
    () => keepListed(picked, visibleRows.map((row) => row.game_id)),
    [picked, visibleRows],
  );
  const selected = useMemo(() => {
    const listed = new Set(rows.map((row) => row.game_id));
    return new Set([...expandPicked(shownPicked, groups)].filter((id) => listed.has(id)));
  }, [groups, shownPicked, rows]);
  // The ticked games' rows, every loaded game of a ticked match included: the games Delete would send.
  const selectedRows = useMemo(() => rows.filter((row) => selected.has(row.game_id)), [rows, selected]);
  const leaveEditing = useCallback(() => {
    setEditing(false);
    setPicked(new Set());
  }, []);
  // The page's top rows: a page of 30 counts a Best-of-3 match once.
  const pageIds = pageRows.map((row) => row.game_id);
  const selectionText = gameSelectionText(
    selectionTally(rows, selected, visibleRows.map((row) => row.game_id)),
  );

  if (loadState.status === 'loading') {
    return (
      <p className="state-panel" role="status" aria-busy="true">
        Loading all games...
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

  return (
    <>
      {loadState.refreshError ? (
        <p className="refresh-status refresh-status-error" role="alert">
          Refresh failed: {loadState.refreshError} — showing the last loaded data.
        </p>
      ) : null}
      <Section
        id="all-games-list"
        description={filters.queue
          ? `${formatLabel} · ${gameCount(visibleRows.length)} in view. Open a Best-of-3 match to see its games.`
          : `Every tracked game (${loadState.response.total} total), newest first. A Best-of-3 match is one row: open it for its games.`}
      >
        {!editing && onFiltersChange ? (
          <FilterBar
            filters={filters}
            hideDeckLabel
            hideFormat
            wideDeck
            onChange={onFiltersChange}
            options={filterOptions}
            extra={
              <>
                <div className="filter-field">
                  <span className="filter-field-label" aria-hidden="true">
                    You
                  </span>
                  <ColorSelect
                    label="Your colors"
                    options={deckColorChoices}
                    value={filters.deckColors ?? ''}
                    onChange={(deckColors) => onFiltersChange({ ...filters, deckColors: deckColors || undefined })}
                  />
                </div>
                <div className="filter-field">
                  <span className="filter-field-label" aria-hidden="true">
                    Opp
                  </span>
                  <ColorSelect
                    label="Their colors"
                    options={oppColorChoices}
                    value={filters.colors ?? ''}
                    onChange={(colors) => onFiltersChange({ ...filters, colors: colors || undefined })}
                  />
                </div>
              </>
            }
          />
        ) : null}
        {!editing && onFiltersChange && (
          <GameSearchForm search={filters.search} count={visibleRows.length}
            apply={(search) => onFiltersChange({ ...filters, search, quick: quickFilter })} />
        )}
        <div className="list-toolbar">
          {filters.queue ? (
            <button className="quick-filter quick-filter-active" type="button"
              aria-label={`Clear format filter, ${formatLabel}`}
              onClick={() => onFiltersChange?.({ ...filters, queue: undefined, format: undefined })}>
              {formatLabel} ×
            </button>
          ) : <FormatQuickFilters value={quickFilter} onChange={selectQuickFilter} />}
          {editing ? null : (
            <div className="list-toolbar-actions">
              <EditButton
                disabled={!rows.length}
                onClick={() => {
                  setResult('');
                  setEditing(true);
                }}
              />
              <button
                className="deck-export-button deck-report-button"
                type="button"
                title="A PDF of your results and losses to share with a friend or someone helping you improve"
                onClick={(event) => setCoachOpener(event.currentTarget)}
              >
                <ClipboardList aria-hidden="true" />
                Deck Report
              </button>
              <button
                className="deck-export-button deck-report-button"
                type="button"
                disabled={!visibleRows.length}
                title="Export the games listed here as PDF or CSV"
                onClick={(event) => setGamesReportOpener(event.currentTarget)}
              >
                <FileText aria-hidden="true" />
                Games Report
              </button>
            </div>
          )}
        </div>
        {editing ? (
          <SelectionBar
            label="Selected games"
            count={selected.size}
            countText={selectionText.count}
            note={selectionText.added}
            emptyText="Tick the games to report or delete. A Best-of-3 match is one row and is taken whole, never one game of it."
            canSelectPage={pageIds.some((id) => !selected.has(id))}
            deleteText={`Delete ${selected.size === 1 ? '1 game' : `${selected.size.toLocaleString()} games`}`}
            actions={
              <button
                className="deck-export-button deck-report-button"
                type="button"
                disabled={Boolean(deleteOpener)}
                title="Export the games ticked here as PDF or CSV"
                onClick={(event) => setSelectedReportOpener(event.currentTarget)}
              >
                <FileText aria-hidden="true" />
                Games Report
              </button>
            }
            onSelectNone={() => setPicked(new Set())}
            onSelectPage={() => setPicked(pickAll(shownPicked, pageIds))}
            onDelete={setDeleteOpener}
            onDone={leaveEditing}
          />
        ) : null}
        {coachOpener ? (
          <CoachReportDialog
            decks={filterOptions.decks}
            start={{ deck: filters.deck, format: filters.format, days: filters.days, since: filters.since, until: filters.until }}
            onClose={() => setCoachOpener(null)}
            returnFocus={coachOpener}
          />
        ) : null}
        {gamesReportOpener ? (
          <GamesReportDialog
            rows={visibleRows}
            scope={{
              deck: filters.deck,
              formatLabel: filters.search ? [formatLabel, 'Filtered games'].filter(Boolean).join(' · ') : formatLabel,
              result: filters.search?.result === 'win' || filters.search?.result === 'loss' ? filters.search.result : undefined,
              days: filters.days,
              since: filters.since,
              until: filters.until,
              opponentColors: filters.colors,
              deckColors: filters.deckColors,
            }}
            loadRows={loadReportRows}
            onClose={() => setGamesReportOpener(null)}
            returnFocus={gamesReportOpener}
          />
        ) : null}
        {selectedReportOpener ? (
          <SelectedGamesReportDialog
            rows={selectedRows}
            onClose={() => setSelectedReportOpener(null)}
            returnFocus={selectedReportOpener}
          />
        ) : null}
        {result ? (
          <p className="delete-result" role="status">
            {result}
          </p>
        ) : null}
        {deleteOpener ? (
          <DeleteGamesDialog
            gameIds={[...selected]}
            expectedCount={selected.size}
            returnFocus={deleteOpener}
            onClose={() => setDeleteOpener(null)}
            onDeleted={(deleted: DeleteResult) => {
              setDeleteOpener(null);
              leaveEditing();
              setResult(deleteResultText(deleted, 'games'));
              setRetryToken((token) => token + 1);
            }}
          />
        ) : null}
        <SortableTable
          caption="All games"
          fit
          columns={tableColumns}
          pageSize={30}
          paginationControls="full"
          paginationKey={gamesRouteHash({ ...filters, quick: quickFilter })}
          getRowKey={(row) => (row.match_row ? `match:${row.match_id}` : row.game_id)}
          getSubRows={(row) => row.sub_games}
          renderDetailRow={(row) =>
            // As on Recent Games: the match's game score in its flyout, and a note when it ended early;
            // a Brawl game's flyout names the two commanders.
            row.match_row && row.match_wins !== null && row.match_wins !== undefined ? (
              <MatchRecordDetail row={row} />
            ) : !row.match_row && (row.commanders || row.opponent_commanders) ? (
              <CommanderLine opponent={row.opponent_commanders ?? []} you={row.commanders ?? []} />
            ) : null
          }
          initialSort={{ key: 'started_at', direction: 'desc' }}
          rows={tableRows}
          onPageRowsChange={setPageRows}
          selection={
            editing
              ? {
                  isSelected: (row) => selected.has(row.game_id),
                  onToggle: (row) => setPicked(toggleGame(shownPicked, row.game_id, groups)),
                  // A match row's box stands for every game of the match; its game rows have none.
                  label: (row) =>
                    row.match_row
                      ? `Select the ${row.deck_name} Best-of-3 match of ${formatDateTime(row.started_at)}, every game of it`
                      : `Select the ${row.deck_name} game of ${formatDateTime(row.started_at)}`,
                }
              : undefined
          }
        />
      </Section>
    </>
  );
}
