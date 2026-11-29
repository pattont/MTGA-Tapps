import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { LOW_SAMPLE, rateOf } from '../matchups';
import {
  buildColorGrid,
  buildDeckGrid,
  cellRate,
  gridRowHref,
  hasGroups,
  matchesSearch,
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
import { Section } from './Section';

export interface OpponentsSectionProps {
  matchups: MatchupRow[] | undefined;
  matchupDecks: MatchupDeckInfo[] | undefined;
  opponentColors: OpponentColorRow[] | undefined;
  opponentColorDecks: OpponentColorDeckRow[] | undefined;
  /** The Most-faced people table and its footer, built by the page. */
  people: ReactNode;
  /** The page's filters, carried in each opponent deck's address. */
  filters: SnapshotFilters;
}

type OpponentsView = 'decks' | 'colors' | 'people';

const VIEW_STORAGE_KEY = 'tapps.overview.opponentsView';
/** The Decks search, kept for the tab's session like the grid's sort and page. */
const SEARCH_STORAGE_KEY = 'tapps.overview.opponentsSearch';
const VIEWS: { id: OpponentsView; label: string }[] = [
  { id: 'decks', label: 'Decks' },
  { id: 'colors', label: 'Colors' },
  { id: 'people', label: 'People' },
];
const DECK_ROW_NOUN = { one: 'opponent deck', many: 'opponent decks' };
const COLOR_ROW_NOUN = { one: 'opponent color', many: 'opponent colors' };
const COLORS_NOTE =
  'Inferred from the cards each opponent revealed. Games where they showed only colorless cards count as Colorless; games where they showed none are left out.';

function readView(): OpponentsView {
  try {
    const stored = localStorage.getItem(VIEW_STORAGE_KEY);
    return VIEWS.find((view) => view.id === stored)?.id ?? 'decks';
  } catch {
    return 'decks';
  }
}

function storeView(view: OpponentsView): void {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Persistence is best-effort only.
  }
}

function readSearch(): string {
  try {
    return sessionStorage.getItem(SEARCH_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeSearch(search: string): void {
  try {
    if (search) {
      sessionStorage.setItem(SEARCH_STORAGE_KEY, search);
    } else {
      sessionStorage.removeItem(SEARCH_STORAGE_KEY);
    }
  } catch {
    // Persistence is best-effort only.
  }
}

function colorHref(row: GridRow): string | undefined {
  return row.colors ? gamesRouteHash({ colors: row.colors }) : undefined;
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
 * The Overview's Opponents section: Most faced / Best / Toughest tiles, then
 * the opponent decks grid, the colors grid or the people table. An opponent
 * deck (its name, a cell or a tile) links to its own page (`#/matchup/...`).
 * Sort, page and search are kept for the tab's session, and a plain click on
 * a deck marks this history entry so Back lands on this section.
 */
export function OpponentsSection({
  matchups,
  matchupDecks,
  opponentColors,
  opponentColorDecks,
  people,
  filters,
}: OpponentsSectionProps) {
  const [view, setView] = useState<OpponentsView>(readView);
  const [grouping, setGrouping] = useState<OpponentGrouping>(readGrouping);
  const [search, setSearch] = useState(readSearch);

  const deckModel = useMemo(
    () => buildDeckGrid(matchups, matchupDecks, { grouping }),
    [matchups, matchupDecks, grouping],
  );
  const grouped = useMemo(() => hasGroups(matchupDecks), [matchupDecks]);
  const colorModel = useMemo(
    () => buildColorGrid(opponentColors, opponentColorDecks),
    [opponentColors, opponentColorDecks],
  );
  const highlights = useMemo(() => matchupHighlights(deckModel), [deckModel]);
  const query = search.trim().toLocaleLowerCase();
  // A row matches by its label or any name in it; "Not named" is not a deck name.
  const deckRows = useMemo(
    () => (query ? deckModel.rows.filter((row) => matchesSearch(row, query)) : deckModel.rows),
    [deckModel, query],
  );
  const rowHref = (row: GridRow) => gridRowHref(row, filters);

  function changeView(next: OpponentsView) {
    setView(next);
    storeView(next);
  }

  function changeGrouping(next: OpponentGrouping) {
    setGrouping(next);
    storeGrouping(next);
  }

  function changeSearch(next: string) {
    setSearch(next);
    storeSearch(next);
  }

  const tiles = [
    { label: 'Most faced', row: highlights.mostFaced, toned: false },
    { label: 'Best matchup', row: highlights.best, toned: true },
    { label: 'Toughest matchup', row: highlights.toughest, toned: true },
  ].filter((tile): tile is { label: string; row: GridRow; toned: boolean } => tile.row !== null);

  return (
    <Section
      id="opponents"
      title="Opponents"
      description="What you play against and how you do against it: by deck, by color and by player. Constructed games only for decks; click a deck to open it."
    >
      {/* A plain click on a deck's link marks this entry: Back lands on this section. */}
      <div className="opponents-section-views" onClick={(event) => markReturnOnMatchupClick(event, 'opponents')}>
        {tiles.length > 0 ? (
          <div className="opponents-section-tiles">
            {tiles.map((tile) => (
              <HighlightTile key={tile.label} label={tile.label} row={tile.row} toned={tile.toned} href={rowHref(tile.row)} />
            ))}
          </div>
        ) : null}
        <div className="opponents-section-toolbar">
          <div className="opponents-section-switch" role="group" aria-label="Opponents view">
            {VIEWS.map((item) => (
              <button key={item.id} type="button" aria-pressed={view === item.id} onClick={() => changeView(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          {view === 'decks' && deckModel.rows.length > 0 ? (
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
        {view === 'colors' ? <p className="opponents-section-note">{COLORS_NOTE}</p> : null}
        {view === 'decks' ? (
          <OpponentGrid
            key="decks"
            caption="Record against opponent decks"
            rowHeader="Opponent deck"
            model={deckModel}
            rows={deckRows}
            paginationKey={`${grouping}\u0000${query}`}
            rowHref={rowHref}
            memoryKey="overview.decks"
            emptyText={deckModel.rows.length === 0 ? 'No constructed games in view.' : 'No opponent decks match.'}
            rowNoun={DECK_ROW_NOUN}
          />
        ) : null}
        {view === 'colors' ? (
          <OpponentGrid
            key="colors"
            caption="Record by opponent color combination"
            rowHeader="Opponent colors"
            model={colorModel}
            labelHref={colorHref}
            memoryKey="overview.colors"
            emptyText="No opponent colors in view."
            rowNoun={COLOR_ROW_NOUN}
          />
        ) : null}
        {view === 'people' ? <div className="opponents-section-people">{people}</div> : null}
      </div>
    </Section>
  );
}
