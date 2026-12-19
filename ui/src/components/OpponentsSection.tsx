import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { LOW_SAMPLE, rateOf } from '../matchups';
import {
  buildColorGrid,
  buildDeckGrid,
  buildSingleDeckGrid,
  cellRate,
  gridRowHref,
  hasGroups,
  matchesSearch,
  DECK_HIGHLIGHT_MIN_GAMES,
  matchupHighlights,
  readGrouping,
  storeGrouping,
  type GridRow,
  type OpponentGrouping,
} from '../opponentGrid';
import { markReturnOnMatchupClick } from '../returnSection';
import { gamesRouteHash } from '../routes';
import { ColorPips } from './ColorPips';
import { GroupingSwitch, OpponentGrid } from './OpponentGrid';
import { metaScope } from '../personalMeta';
import { PersonalMeta } from './PersonalMeta';
import { UnnamedGames } from './UnnamedGames';
import { Section } from './Section';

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
  /** Deck mode: above the Colors grid (Best / Worst Against). */
  colorsSummary?: ReactNode;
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
const COLOR_ROW_NOUN = { one: 'opponent color', many: 'opponent colors' };
const COLORS_NOTE =
  'Inferred from the cards each opponent revealed. Games where they showed only colorless cards count as Colorless; games where they showed none are left out.';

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

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

/** Green above 50%, red below; none at 50% or over too few games. */
function rateTone(row: GridRow): 'win' | 'loss' | null {
  const { rate } = rateOf(row.total.wins, row.total.losses);
  if (rate === null || rate === 50 || row.total.wins + row.total.losses < LOW_SAMPLE) {
    return null;
  }
  return rate > 50 ? 'win' : 'loss';
}

function HighlightTile({
  label,
  row,
  toned,
  href,
}: {
  label: string;
  row: GridRow;
  /** Best and Toughest tint the whole tile; Most faced only its rate. */
  toned: boolean;
  href: string | undefined;
}) {
  const rate = cellRate(row.total);
  const tone = rateTone(row);
  const { wins, losses, games } = row.total;
  const decided = wins + losses;
  const record = `${wins}–${losses} in ${gamesText(games)}`;
  const classes = ['opponents-section-tile'];
  if (toned && tone) {
    classes.push(`opponents-section-tile-${tone}`);
  }
  const rateClasses = ['opponents-section-tile-rate'];
  if (tone) {
    rateClasses.push(`opponents-section-tile-rate-${tone}`);
  }
  if (rate?.low) {
    rateClasses.push('low-sample');
  }
  return (
    <a
      className={classes.join(' ')}
      href={href}
      aria-label={`${label}: ${row.label}, ${
        rate ? `${rate.text.replace(/[()]/g, '')} win rate, ${rate.low ? 'small sample, ' : ''}` : ''
      }${record}`}
    >
      <span className="opponents-section-tile-label">{label}</span>
      <span className="opponents-section-tile-name">
        {row.colors ? <ColorPips colors={row.colors} size={16} /> : null}
        <span className="opponents-section-tile-deck">{row.label}</span>
      </span>
      <span className="opponents-section-tile-stats">
        <span className={rateClasses.join(' ')}>{rate ? rate.text : '—'}</span>
        {decided > 0 ? (
          <span className="win-rate-track" aria-hidden="true">
            <span className="win-rate-fill" style={{ width: `${(100 * wins) / decided}%` }} />
          </span>
        ) : null}
        <span className="opponents-section-tile-record">{record}</span>
      </span>
    </a>
  );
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
  colorsSummary,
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

  const deckModel = useMemo(
    () =>
      single
        ? buildSingleDeckGrid(matchups, matchupDecks, { grouping })
        : buildDeckGrid(matchups, matchupDecks, { grouping }),
    [single, matchups, matchupDecks, grouping],
  );
  const grouped = useMemo(() => hasGroups(matchupDecks), [matchupDecks]);
  const colorModel = useMemo(
    () => (single ? buildColorGrid(opponentColors, undefined, 0) : buildColorGrid(opponentColors, opponentColorDecks)),
    [single, opponentColors, opponentColorDecks],
  );
  const highlights = useMemo(
    () => matchupHighlights(deckModel, single ? DECK_HIGHLIGHT_MIN_GAMES : undefined),
    [deckModel, single],
  );
  const query = search.trim().toLocaleLowerCase();
  // A row matches by its label or any name in it; "Not named" is not a deck name.
  const deckRows = useMemo(
    () => (query ? deckModel.rows.filter((row) => matchesSearch(row, query)) : deckModel.rows),
    [deckModel, query],
  );
  const linkFilters = useMemo(() => (single ? { ...filters, deck } : filters), [single, filters, deck]);
  const rowHref = (row: GridRow) => gridRowHref(row, linkFilters);
  const colorHref = (row: GridRow): string | undefined =>
    row.colors ? gamesRouteHash(single ? { deck, colors: row.colors } : { colors: row.colors }) : undefined;

  // A deck whose remembered view is empty (a Brawl deck has no constructed
  // matchups) opens on the first view with rows; the stored choice stays.
  const hasRows: Record<OpponentsView, boolean> = {
    decks: deckModel.rows.length > 0,
    colors: colorModel.rows.length > 0,
    people: true,
    meta: deckModel.rows.length > 0,
    commanders: Boolean(commanders),
  };
  const view =
    single && !hasRows[chosenView] ? (views.find((item) => hasRows[item.id])?.id ?? chosenView) : chosenView;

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
      description="Explore your results by opponent. Decks and Personal Meta cover constructed games outside Brawl."
    >
      {/* The deck page's old sections' ids, so their saved anchors still land here. */}
      {single ? DECK_OLD_IDS.map((id) => <span key={id} id={id} className="section-anchor" aria-hidden="true" />) : null}
      {/* A plain click on a deck's link marks this entry: Back lands on this section. */}
      <div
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
              <HighlightTile key={tile.label} label={tile.label} row={tile.row} toned={tile.toned} href={rowHref(tile.row)} />
            ))}
          </div>
        ) : null}
        {view === 'meta' ? (
          <PersonalMeta key={metaScope(linkFilters).toString()} filters={linkFilters} refresh={matchups} search={query} onUnnamed={showUnnamed} />
        ) : null}
        {view === 'colors' ? <p className="opponents-section-note">{COLORS_NOTE}</p> : null}
        {view === 'colors' && single ? colorsSummary : null}
        {view === 'decks' ? (
          <OpponentGrid
            key="decks"
            caption="Record against opponent decks"
            rowHeader="Opponent deck"
            model={deckModel}
            rows={deckRows}
            paginationKey={`${grouping}\u0000${query}`}
            rowHref={rowHref}
            onUnnamed={showUnnamed}
            memoryKey={`${memoryPrefix}.decks`}
            emptyText={deckModel.rows.length === 0 ? 'No constructed games in view.' : 'No opponent decks match.'}
            rowNoun={DECK_ROW_NOUN}
            totalHeader={single ? 'Record' : undefined}
            cellPhrase={single ? deckPhrase(deck) : undefined}
            single={single}
          />
        ) : null}
        {view === 'colors' ? (
          <OpponentGrid
            key="colors"
            caption="Record by opponent color combination"
            rowHeader="Opponent colors"
            model={colorModel}
            labelHref={colorHref}
            memoryKey={`${memoryPrefix}.colors`}
            emptyText="No opponent colors in view."
            rowNoun={COLOR_ROW_NOUN}
            totalHeader={single ? 'Record' : undefined}
            cellPhrase={single ? deckPhrase(deck) : undefined}
            single={single}
          />
        ) : null}
        {view === 'people' ? <div className="opponents-section-people">{people}</div> : null}
        {view === 'commanders' ? <div className="opponents-section-people">{commanders}</div> : null}
      </div>
      {unnamed && (
        <UnnamedGames query={unnamed.query} returnFocus={unnamed.opener}
          onClose={() => setUnnamed(null)} onChanged={() => onNameChanged?.()} />
      )}
    </Section>
  );
}
