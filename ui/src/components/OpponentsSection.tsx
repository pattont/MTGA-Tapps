import {
  autoUpdate, flip, FloatingFocusManager, FloatingPortal, offset, shift,
  useClick, useDismiss, useFloating, useInteractions, useRole,
} from '@floating-ui/react';
import { Info, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { LOW_SAMPLE, usableMatchupRows } from '../matchups';
import { GRID_CHOICES_KEY, MatchupRegion, readChoices, useMatchupOverview } from '../useMatchupOverview';
import { MatchupGridTools } from './MatchupGridTools';
import './matchupGrid.css';
import {
  buildDeckGrid,
  buildSingleDeckGrid,
  deckColumns,
  gridRowHref,
  opponentDeckHref,
  hasGroups,
  matchesSearch,
  DECK_HIGHLIGHT_MIN_GAMES,
  HIGHLIGHT_MIN_GAMES,
  matchupHighlights,
  readGrouping,
  storeGrouping,
  type GridRow,
  type OpponentGrouping,
} from '../opponentGrid';
import { markReturnOnMatchupClick } from '../returnSection';
import { HighlightTile } from './HighlightTile';
import { ColorMatchups } from './ColorMatchups';
import { GroupingSwitch, OpponentGrid } from './OpponentGrid';
import { metaScope } from '../personalMeta';
import { PersonalMeta } from './PersonalMeta';
import { importOrReload } from '../staleBuild';
import { Section } from './Section';

// Keep the editor and the card-type font off the initial Overview.
const UnnamedGames = lazy(() =>
  importOrReload(() => import('./UnnamedGames')).then((m) => ({ default: m.UnnamedGames })),
);

export interface OpponentsSectionProps {
  matchups: MatchupRow[] | undefined;
  matchupDecks: MatchupDeckInfo[] | undefined;
  opponentColors: OpponentColorRow[] | undefined;
  opponentColorDecks?: OpponentColorDeckRow[] | undefined;
  /** The Most-faced people table and its footer, built by the page (the Overview). */
  people?: ReactNode;
  /** The page's filters, carried in each opponent deck's address. */
  filters: SnapshotFilters;
  onNameChanged?: () => void;
  /**
   * One deck's section (the deck page): its rows only, a Record column and
   * the Bo3 halves in place of your decks, this deck in every link, a view
   * remembered apart from the Overview's, and no People view.
   */
  deck?: string;
  /** Deck mode: the Commanders view (Brawl), shown only when given. */
  commanders?: ReactNode;
}

type OpponentsView = 'decks' | 'colors' | 'people' | 'commanders' | 'meta';

const VIEW_STORAGE_KEY = 'tapps.overview.opponentsView';
/** The deck page's view, one choice for every deck, apart from the Overview's. */
const DECK_VIEW_STORAGE_KEY = 'tapps.deck.opponentsView';
/** The Decks search, kept for the tab's session like the grid's sort and page. */
const SEARCH_STORAGE_KEY = 'tapps.overview.opponentsSearch';
const VIEWS: { id: OpponentsView; label: string }[] = [
  { id: 'decks', label: 'Decks' },
  { id: 'colors', label: 'Colors' },
  { id: 'people', label: 'People' },
  { id: 'meta', label: 'Personal Meta' },
];
const DECK_VIEWS: { id: OpponentsView; label: string }[] = [
  { id: 'decks', label: 'Decks' },
  { id: 'colors', label: 'Colors' },
  { id: 'commanders', label: 'Commanders' },
  { id: 'meta', label: 'Personal Meta' },
];
/** The deck page's section id; the old sections' ids still land on it. */
const DECK_OPPONENTS_ID = 'deck-opponents';
const DECK_OLD_IDS = ['deck-matchups', 'deck-opponent-colors'];
const DECK_ROW_NOUN = { one: 'opponent deck', many: 'opponent decks' };

function MatchupHelp({ view, single }: { view: OpponentsView; single: boolean }) {
  const [open, setOpen] = useState(false);
  const { context, floatingStyles, refs: { setReference, setFloating } } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    middleware: [offset(6), flip({ padding: 12 }), shift({ padding: 12 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context), useDismiss(context), useRole(context),
  ]);
  const minimum = single ? DECK_HIGHLIGHT_MIN_GAMES : HIGHLIGHT_MIN_GAMES;
  const tips = {
    decks: {
      title: 'How matchups are ranked',
      text: `Best and Toughest compare your win rates against decks with at least ${minimum} decided games. Most faced includes draws and has no minimum.`,
      detail: 'These highlights cover constructed games outside Brawl. Searching the table doesn’t change them.',
    },
    colors: {
      title: 'How colors are counted',
      text: 'Colors come from cards your opponent revealed. Showing only colorless cards counts as Colorless. Games with no cards revealed are left out.',
      detail: 'Select a color combination to see the games behind its record.',
    },
    people: {
      title: 'Results by opponent',
      text: `Each Best-of-3 match counts once. Parentheses mark win rates based on fewer than ${LOW_SAMPLE} decided matches.`,
      detail: 'Select an opponent’s name to see your history together, even if they played different decks.',
    },
    commanders: {
      title: 'Brawl matchups',
      text: 'Each row combines your games against the same opposing commander, even when different players used it.',
      detail: 'Your record here covers only the deck you’re viewing.',
    },
    meta: {
      title: 'Your Personal Meta',
      text: 'Field share tells you how often you faced each archetype in constructed games outside Brawl. Compare it with the previous period of the same length, or compare ranked matches with a ladder sample.',
      detail: 'A change from 10% to 15% is a rise of 5 percentage points. Expand a row to compare results by queue.',
    },
  }[view];

  return (
    <>
      <button type="button" ref={setReference} className="matchup-help" aria-label="About matchups" {...getReferenceProps()}>
        <Info size={16} aria-hidden="true" />
      </button>
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false}>
            <div ref={setFloating} style={floatingStyles} className="matchup-help-popover"
              aria-label={tips.title} {...getFloatingProps()}>
              <div>
                <strong>{tips.title}</strong>
                <button type="button" className="matchup-help" aria-label="Close matchup help" onClick={() => setOpen(false)}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <p>{tips.text}</p>
              <p>{tips.detail}</p>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

function readView(key: string, views: { id: OpponentsView }[]): OpponentsView {
  try {
    const stored = localStorage.getItem(key);
    return views.find((view) => view.id === stored)?.id ?? 'decks';
  } catch {
    return 'decks';
  }
}

function storeView(key: string, view: OpponentsView): void {
  try {
    localStorage.setItem(key, view);
  } catch {
    // Persistence is best-effort only.
  }
}

function readSearch(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function storeSearch(key: string, search: string): void {
  try {
    if (search) {
      sessionStorage.setItem(key, search);
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Persistence is best-effort only.
  }
}

/** One deck's cell titles: "Lifegain vs Boros Mouse", "Lifegain, Bo3 game 1". */
function deckPhrase(deck: string) {
  return (column: string, total: boolean) => (total ? ` vs ${deck}` : `, ${column}`);
}

/**
 * The Matchups section: Most faced / Best / Toughest tiles, then the
 * opponent decks grid, the colors grid, and the people table (the Overview)
 * or the commanders table (a deck). An opponent deck (its name, a cell or a
 * tile) links to its own page (`#/matchup/...`). Sort, page and search are
 * kept for the tab's session, and a plain click on a deck marks this history
 * entry so Back lands on this section.
 *
 * With ``deck`` it is that deck's section on the deck page: one deck's grid
 * (``buildSingleDeckGrid``: Record, then the Bo3 halves), the colors with its
 * record alone, this deck in every link, and state kept per deck. It opens on
 * the remembered view, or the first view with rows when that one has none.
 */
export function OpponentsSection({
  matchups,
  matchupDecks,
  opponentColors,
  opponentColorDecks,
  people,
  filters,
  onNameChanged,
  deck,
  commanders,
}: OpponentsSectionProps) {
  const single = deck !== undefined;
  const viewKey = single ? DECK_VIEW_STORAGE_KEY : VIEW_STORAGE_KEY;
  const views = single ? DECK_VIEWS.filter((item) => item.id !== 'commanders' || commanders) : VIEWS;
  const searchKey = single ? `tapps.deck.opponentsSearch:${deck}` : SEARCH_STORAGE_KEY;
  const memoryPrefix = single ? `deck:${deck}` : 'overview';
  const sectionId = single ? DECK_OPPONENTS_ID : 'opponents';
  const [unnamed, setUnnamed] = useState<{ query: string; opener: HTMLButtonElement } | null>(null);
  const [chosenView, setView] = useState<OpponentsView>(() => readView(viewKey, views));
  const [grouping, setGrouping] = useState<OpponentGrouping>(readGrouping);
  const [search, setSearch] = useState(() => readSearch(searchKey));
  const choicesKey = single ? `tapps.deck.matchupGrid:${deck}` : GRID_CHOICES_KEY;
  const [choices, setChoices] = useState(() => readChoices(choicesKey));
  const available = useMemo(() => single ? [] : deckColumns(usableMatchupRows(matchups)), [single, matchups]);

  const deckModel = useMemo(
    () =>
      single
        ? buildSingleDeckGrid(matchups, matchupDecks, { grouping })
        : buildDeckGrid(matchups, matchupDecks, { grouping, selected: choices.selected }),
    [single, matchups, matchupDecks, grouping, choices.selected],
  );
  const grouped = useMemo(() => hasGroups(matchupDecks), [matchupDecks]);
  const highlights = useMemo(
    () => matchupHighlights(deckModel, single ? DECK_HIGHLIGHT_MIN_GAMES : undefined),
    [deckModel, single],
  );
  const query = search.trim().toLocaleLowerCase();
  // A row matches by its label or any name in it; "Not named" is not a deck name.
  const deckRows = useMemo(
    () => deckModel.rows.filter((row) => matchesSearch(row, query) &&
      row.games >= choices.minimum && (!choices.hideSmall || row.total.wins + row.total.losses >= LOW_SAMPLE)),
    [deckModel, query, choices],
  );
  const linkFilters = useMemo(() => (single ? { ...filters, deck } : filters), [single, filters, deck]);
  const rowHref = (row: GridRow) => gridRowHref(row, linkFilters);
  // A deck whose remembered view is empty (a Brawl deck has no constructed
  // matchups) opens on the first view with rows; the stored choice stays.
  const hasRows: Record<OpponentsView, boolean> = {
    decks: deckModel.rows.length > 0,
    colors: Boolean(opponentColors?.length),
    people: true,
    meta: deckModel.rows.length > 0,
    commanders: Boolean(commanders),
  };
  const view =
    single && !hasRows[chosenView] ? (views.find((item) => hasRows[item.id])?.id ?? chosenView) : chosenView;
  const gridRef = useRef<HTMLDivElement>(null);
  const overview = useMatchupOverview(gridRef, view === 'decks' && hasRows.decks, linkFilters,
    grouped ? grouping : 'exact', matchups);
  // On a deck page the two extra columns are BO3 game splits. The plan belongs
  // to the Record column, once for the whole pairing.
  function recordPlan(row: GridRow) {
    if (!single || !row.opensFocus) return;
    const plans = overview?.get(row.names[0])?.plans;
    if (!plans || !Object.hasOwn(plans, deck)) return;
    return { state: plans[deck], href: opponentDeckHref(row.label, row.names, linkFilters, 'sideboard') };
  }
  const showPlans = single ? deckRows.some(recordPlan) : deckRows.some((row) => {
    const plans = overview?.get(row.names[0])?.plans;
    return plans && deckModel.columns.some((name) => Object.hasOwn(plans, name));
  });

  function showUnnamed(opener: HTMLButtonElement, query = metaScope(linkFilters).toString()) {
    setUnnamed({ query, opener });
  }

  function changeView(next: OpponentsView) {
    setView(next);
    storeView(viewKey, next);
  }

  function changeGrouping(next: OpponentGrouping) {
    setGrouping(next);
    storeGrouping(next);
  }

  function changeSearch(next: string) {
    setSearch(next);
    storeSearch(searchKey, next);
  }

  const tiles = [
    { label: 'Most faced', row: highlights.mostFaced, toned: false },
    { label: 'Best matchup', row: highlights.best, toned: true },
    { label: 'Toughest matchup', row: highlights.toughest, toned: true },
  ].filter((tile): tile is { label: string; row: GridRow; toned: boolean } => tile.row !== null);

  return (
    <Section
      id={sectionId}
      title="Matchups"
      badge={<MatchupHelp view={view} single={single} />}
    >
      {/* The deck page's old sections' ids, so their saved anchors still land here. */}
      {single ? DECK_OLD_IDS.map((id) => <span key={id} id={id} className="section-anchor" aria-hidden="true" />) : null}
      {/* A plain click on a deck's link marks this entry: Back lands on this section. */}
      <div
        ref={gridRef}
        className={single ? 'opponents-section-views opponents-section-single' : 'opponents-section-views'}
        onClick={(event) => markReturnOnMatchupClick(event, sectionId)}
      >
        <div className="opponents-section-toolbar">
          <div className="opponents-section-switch" role="group" aria-label="Matchups view">
            {views.filter((item) => item.id !== 'meta' || !single || hasRows.meta).map((item) => (
              <button key={item.id} type="button" aria-pressed={view === item.id} onClick={() => changeView(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          {view === 'meta' || (view === 'decks' && deckModel.rows.length > 0) ? (
            <input
              type="search"
              aria-label="Search opponent decks"
              placeholder="Search opponent decks"
              value={search}
              onChange={(event) => changeSearch(event.target.value)}
            />
          ) : null}
          {view === 'decks' && deckModel.rows.length > 0 && grouped ? (
            <GroupingSwitch value={grouping} onChange={changeGrouping} />
          ) : null}
        </div>
        {view === 'decks' && tiles.length > 0 ? (
          <div className="opponents-section-tiles">
            {tiles.map((tile) => (
              <HighlightTile key={tile.label} label={tile.label} row={tile.row} toned={tile.toned} href={rowHref(tile.row)}
                total={deckModel.totalGames} opponent={overview?.get(tile.row.names[0])} />
            ))}
          </div>
        ) : null}
        <MatchupRegion.Provider value={gridRef}>
          {view === 'meta' ? (
            <PersonalMeta key={metaScope(linkFilters).toString()} filters={linkFilters} refresh={matchups} search={query} onUnnamed={showUnnamed} />
          ) : null}
          {view === 'decks' && hasRows.decks && (
            <MatchupGridTools choices={choices} onChange={setChoices} available={available}
              columns={deckModel.columns} showPlans={showPlans} storageKey={choicesKey} />
          )}
          {view === 'decks' ? (
            <OpponentGrid
              key="decks"
              caption="Record against opponent decks"
              rowHeader="Opponent deck"
              model={deckModel}
              rows={deckRows}
              paginationKey={JSON.stringify([grouping, query, choices])}
              rowHref={rowHref}
              overview={overview}
              recordPlan={single ? recordPlan : undefined}
              deckHref={single ? undefined : (row, name, tab) =>
                opponentDeckHref(row.label, row.names, { ...filters, deck: name }, tab)}
              onUnnamed={showUnnamed}
              memoryKey={`${memoryPrefix}.decks`}
              emptyText={deckModel.rows.length === 0 ? 'No constructed games in view.' : 'No opponent decks match.'}
              rowNoun={DECK_ROW_NOUN}
              totalHeader={single ? 'Record' : undefined}
              cellPhrase={single ? deckPhrase(deck) : undefined}
              single={single}
            />
          ) : null}
          {view === 'colors' && (
            <ColorMatchups totals={opponentColors} byDeck={opponentColorDecks} filters={linkFilters} single={single} />
          )}
          {view === 'people' ? <div className="opponents-section-people">{people}</div> : null}
        </MatchupRegion.Provider>
        {view === 'commanders' ? <div className="opponents-section-people">{commanders}</div> : null}
      </div>
      {unnamed && (
        <Suspense fallback={<p role="status">Opening unnamed opponent decks…</p>}>
          <UnnamedGames query={unnamed.query} matchupDecks={matchupDecks} returnFocus={unnamed.opener}
            onClose={() => setUnnamed(null)} onChanged={() => onNameChanged?.()} />
        </Suspense>
      )}
    </Section>
  );
}
