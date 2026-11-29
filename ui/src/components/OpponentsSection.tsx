import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { LOW_SAMPLE, rateOf, usableMatchupRows } from '../matchups';
import { buildColorGrid, buildDeckGrid, cellRate, matchupHighlights, type GridRow } from '../opponentGrid';
import { gamesRouteHash } from '../routes';
import { ColorPips } from './ColorPips';
import { MatchupFocus } from './MatchupFocus';
import { OpponentGrid } from './OpponentGrid';
import { Section } from './Section';

export interface OpponentsSectionProps {
  matchups: MatchupRow[] | undefined;
  matchupDecks: MatchupDeckInfo[] | undefined;
  opponentColors: OpponentColorRow[] | undefined;
  opponentColorDecks: OpponentColorDeckRow[] | undefined;
  /** The Most-faced people table and its footer, built by the page. */
  people: ReactNode;
  /** The page's filters, passed on to the focus view as they are. */
  filters: SnapshotFilters;
}

type OpponentsView = 'decks' | 'colors' | 'people';

const VIEW_STORAGE_KEY = 'tapps.overview.opponentsView';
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
  onOpen,
}: {
  label: string;
  row: GridRow;
  /** Best and Toughest tint the whole tile; Most faced only its rate. */
  toned: boolean;
  onOpen: (row: GridRow) => void;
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
    <button
      className={classes.join(' ')}
      type="button"
      aria-label={`${label}: ${row.label}, ${
        rate ? `${rate.text.replace(/[()]/g, '')} win rate, ${rate.low ? 'small sample, ' : ''}` : ''
      }${record}`}
      onClick={() => onOpen(row)}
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
    </button>
  );
}

/**
 * The Overview's Opponents section: Most faced / Best / Toughest tiles, then
 * the opponent decks grid, the colors grid or the people table. Opening a deck
 * shows its focus view in place of all of that.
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
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  // What opened the focus view, to give keyboard focus back on an explicit close.
  const openerRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(false);

  const deckModel = useMemo(() => buildDeckGrid(matchups, matchupDecks), [matchups, matchupDecks]);
  const colorModel = useMemo(
    () => buildColorGrid(opponentColors, opponentColorDecks),
    [opponentColors, opponentColorDecks],
  );
  const highlights = useMemo(() => matchupHighlights(deckModel), [deckModel]);
  const query = search.trim().toLocaleLowerCase();
  // "Not named" is not a deck name, so a search leaves it out.
  const deckRows = useMemo(
    () =>
      query
        ? deckModel.rows.filter((row) => !row.notNamed && row.label.toLocaleLowerCase().includes(query))
        : deckModel.rows,
    [deckModel, query],
  );

  const focusRow =
    focused === null ? null : (deckModel.rows.find((row) => row.opensFocus && row.key === focused) ?? null);
  if (focused !== null && focusRow === null) {
    // The filters left that deck out: back to the views.
    setFocused(null);
  }
  const focusName = focusRow?.label ?? null;
  const ownDecks = useMemo(
    () => (focusName === null ? [] : usableMatchupRows(matchups).filter((row) => row.opponent_deck === focusName)),
    [matchups, focusName],
  );
  const focusInfo = focusName === null ? undefined : matchupDecks?.find((item) => item.opponent_deck === focusName);

  // Only a close (the back link, the chip, a 404) gives focus back; a filter
  // change that drops the deck leaves keyboard focus alone.
  useEffect(() => {
    if (focused === null && openerRef.current) {
      const opener = openerRef.current;
      const returnFocus = returnFocusRef.current;
      openerRef.current = null;
      returnFocusRef.current = false;
      if (returnFocus && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    }
  }, [focused]);

  function openDeck(row: GridRow) {
    if (!row.opensFocus) {
      return;
    }
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    returnFocusRef.current = false;
    setFocused(row.key);
  }

  function closeFocus() {
    returnFocusRef.current = true;
    setFocused(null);
  }

  function changeView(next: OpponentsView) {
    setView(next);
    storeView(next);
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
      {focusRow && focusName !== null ? (
        <div className="opponents-section-focus">
          <MatchupFocus
            opponentDeck={focusName}
            info={focusInfo}
            ownDecks={ownDecks}
            filters={filters}
            onClose={closeFocus}
          />
        </div>
      ) : null}
      {/* Hidden, not unmounted, while a deck is open: the grid keeps its sort and page. */}
      <div className="opponents-section-views" hidden={focusRow !== null}>
        {tiles.length > 0 ? (
          <div className="opponents-section-tiles">
            {tiles.map((tile) => (
              <HighlightTile key={tile.label} label={tile.label} row={tile.row} toned={tile.toned} onOpen={openDeck} />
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
              onChange={(event) => setSearch(event.target.value)}
            />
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
            paginationKey={query}
            onOpen={openDeck}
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
            emptyText="No opponent colors in view."
            rowNoun={COLOR_ROW_NOUN}
          />
        ) : null}
        {view === 'people' ? <div className="opponents-section-people">{people}</div> : null}
      </div>
    </Section>
  );
}
