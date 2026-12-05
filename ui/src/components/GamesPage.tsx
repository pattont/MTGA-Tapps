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
import { formatDateTime, formatDuration, formatNumber, outcomeLabel, outcomeTone, shortFormatLabel } from '../format';
import { normalizeQuickFilterId, resolveQuickFilter } from '../quickFilters';
import { FormatQuickFilters } from './FormatQuickFilters';
import { gameRouteHash, gamesRouteHash } from '../routes';
import { Badge } from './Badge';
import { DrawStatusBadge } from './DrawStatusBadge';
import { drawStatusSortValue } from '../drawStatus';
import { ColorPips } from './ColorPips';
import { ColorSelect } from './ColorSelect';
import { DeckLink } from './DeckLink';
import { ReplayLink } from './ReplayLink';
import { FilterBar } from './FilterBar';
import { Section } from './Section';
import { SortableTable, type Column } from './SortableTable';
import { CoachReportDialog } from '../coach/CoachReportDialog';
import { GamesReportDialog, type GamesReportPeriod } from '../gamesReport/GamesReportDialog';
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
  toggleGame,
} from '../editSelection';

const REFRESH_MS = 60_000;

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; response: AllGamesResponse; refreshError?: string }
  | { status: 'error'; message: string };

function landsSeenLabel(row: AllGamesRow): string {
  const count = formatNumber(row.lands_seen);
  return row.land_seen_pct === null || row.land_seen_pct === undefined
    ? count
    : `${count} (${Math.ceil(row.land_seen_pct)}%)`;
}

const columns: Column<AllGamesRow>[] = [
  {
    key: 'started_at',
    header: 'Started',
    render: (row) => <a href={gameRouteHash(row.game_id, '#/games')}>{formatDateTime(row.started_at)}</a>,
    sortValue: (row) => row.started_at,
  },
  {
    key: 'deck_name',
    header: 'Deck',
    render: (row) => <DeckLink deckName={row.deck_name} />,
    sortValue: (row) => row.deck_name,
  },
  {
    key: 'deck_colors',
    header: 'Colors',
    render: (row) => (row.deck_colors ? <ColorPips colors={row.deck_colors} /> : null),
    sortValue: (row) => row.deck_colors ?? '',
  },
  {
    key: 'format_label',
    header: 'Format',
    render: (row) => shortFormatLabel(row.format_label),
    sortValue: (row) => row.format_label,
  },
  {
    key: 'outcome',
    header: 'Outcome',
    render: (row) => <Badge tone={outcomeTone(row.outcome)}>{outcomeLabel(row.outcome)}</Badge>,
    sortValue: (row) => row.outcome,
    center: true,
  },
  {
    key: 'opp_colors',
    header: 'Opp',
    render: (row) => <ColorPips colors={row.opp_colors} />,
    sortValue: (row) => row.opp_colors ?? '',
  },
  {
    key: 'is_flood',
    header: 'Draw Status',
    render: (row) => <DrawStatusBadge row={row} />,
    sortValue: drawStatusSortValue,
    center: true,
  },
  {
    key: 'went_first',
    header: 'Play/Draw',
    render: (row) =>
      row.went_first == null ? null : (
        <Badge tone={row.went_first ? 'play' : 'drawside'}>{row.went_first ? 'Play' : 'Draw'}</Badge>
      ),
    sortValue: (row) => row.went_first ?? -1,
    center: true,
  },
  { key: 'cards_seen', header: 'Cards Seen', numeric: true },
  {
    key: 'lands_seen',
    header: 'Lands Seen',
    render: (row) => landsSeenLabel(row),
    sortValue: (row) => row.lands_seen,
    numeric: true,
  },
  { key: 'total_turns', header: 'Turns', numeric: true },
  {
    key: 'duration_seconds',
    header: 'Game Time',
    render: (row) => formatDuration(row.duration_seconds),
    sortValue: (row) => row.duration_seconds,
    numeric: true,
  },
];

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

function replayColumn(returnHash: string): Column<AllGamesRow> {
  return {
    key: 'replay',
    header: '',
    sortable: false,
    render: (row) => (
      <ReplayLink availability={row.replay} gameId={row.game_id} returnHash={returnHash} variant="icon" />
    ),
  };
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
  const [pageRows, setPageRows] = useState<AllGamesRow[]>([]);
  const [deleteOpener, setDeleteOpener] = useState<HTMLElement | null>(null);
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

  const tableColumns = useMemo(
    () => [...columns, replayColumn(gamesRouteHash({ ...filters, quick: quickFilter === 'all' ? undefined : quickFilter }))],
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

  const visibleRows = useMemo(
    () => rowsInView(rows, { quick: quickFilter, colors: filters.colors, deckColors: filters.deckColors }),
    [filters.colors, filters.deckColors, quickFilter, rows],
  );
  // The color pickers offer the combinations of the games loaded; a picked one stays listed with none left.
  const deckColorChoices = useMemo(() => withPicked(countColorOptions(rows.map((row) => row.deck_colors)), filters.deckColors), [filters.deckColors, rows]);
  const oppColorChoices = useMemo(() => withPicked(countColorOptions(rows.map((row) => row.opp_colors)), filters.colors), [filters.colors, rows]);

  // The Games Report's other periods: the page's filters with the period replaced, then the table's own filter.
  const loadReportRows = useCallback(
    async (period: GamesReportPeriod, signal: AbortSignal) => {
      const response = await fetchAllGames({ ...filters, days: period.days, since: period.since, until: period.until }, signal);
      return rowsInView(response.games, { quick: quickFilter, colors: filters.colors, deckColors: filters.deckColors });
    },
    [filters, quickFilter],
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
  const leaveEditing = useCallback(() => {
    setEditing(false);
    setPicked(new Set());
  }, []);
  const pickedCount = shownPicked.size;
  const pageIds = pageRows.map((row) => row.game_id);
  const selectionText = gameSelectionText(selected.size, pickedCount);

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
        description={`Every tracked game (${loadState.response.total} total), newest first.`}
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
        <div className="list-toolbar">
          <FormatQuickFilters value={quickFilter} onChange={selectQuickFilter} />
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
                title="A PDF of the games listed here: a summary page, then every game"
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
            emptyText="Tick the games to delete. A Best-of-3 match is deleted whole."
            canSelectPage={pageIds.some((id) => !selected.has(id))}
            deleteText={`Delete ${selected.size === 1 ? '1 game' : `${selected.size.toLocaleString()} games`}`}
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
              formatLabel: quickFilterLabel(quickFilter),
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
        {result ? (
          <p className="delete-result" role="status">
            {result}
          </p>
        ) : null}
        {deleteOpener ? (
          <DeleteGamesDialog
            gameIds={[...shownPicked]}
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
          columns={tableColumns}
          pageSize={30}
          paginationControls="full"
          paginationKey={gamesRouteHash({ ...filters, quick: quickFilter })}
          getRowKey={(row) => row.game_id}
          initialSort={{ key: 'started_at', direction: 'desc' }}
          rows={visibleRows}
          onPageRowsChange={setPageRows}
          selection={
            editing
              ? {
                  isSelected: (row) => selected.has(row.game_id),
                  onToggle: (row) => setPicked(toggleGame(shownPicked, row.game_id, groups)),
                  label: (row) => `Select the ${row.deck_name} game of ${formatDateTime(row.started_at)}`,
                }
              : undefined
          }
        />
      </Section>
    </>
  );
}
