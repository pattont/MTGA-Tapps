import { useMemo, useState } from 'react';
import type { OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { buildColorGrid, deckColumns, matchupHighlights, opponentDeckHref, type GridRow } from '../opponentGrid';
import { gamesRouteHash } from '../routes';
import { readChoices, useMatchupTab } from '../useMatchupOverview';
import { LOW_SAMPLE } from '../matchups';
import { HighlightTile } from './HighlightTile';
import { MatchupGridTools } from './MatchupGridTools';
import { OpponentGrid } from './OpponentGrid';

type Group = { group: string; names: string[]; games: number; wins: number; losses: number };
const KEY = 'tapps.overview.colorGrid';
const sizes = ['All colors', 'Mono', 'Two colors', 'Three colors', 'Four or five', 'Colorless'];

export function ColorMatchups({ totals, byDeck, filters }: {
  totals?: OpponentColorRow[]; byDeck?: OpponentColorDeckRow[]; filters: SnapshotFilters;
}) {
  const [choices, setChoices] = useState(() => readChoices(KEY));
  const [size, setSize] = useState(() => {
    try { return Math.max(0, sizes.indexOf(sessionStorage.getItem(KEY + '.size') ?? '')); }
    catch { return 0; }
  });
  const groups = useMatchupTab<Record<string, Group[]>>('colors', filters, totals);
  const available = useMemo(() => deckColumns(byDeck ?? []), [byDeck]);
  const model = useMemo(() => buildColorGrid(totals, byDeck, undefined, choices.selected), [totals, byDeck, choices.selected]);
  const highlights = matchupHighlights(model, undefined, true);
  const rows = model.rows.filter(row => {
    const category = row.colors === 'C' ? 5 : Math.min(4, row.colors.length);
    return (!size || size === category) && row.games >= choices.minimum &&
      (!choices.hideSmall || row.total.wins + row.total.losses >= LOW_SAMPLE);
  });
  const games = (row: GridRow, deck = filters.deck) => gamesRouteHash({ ...filters, deck, colors: row.colors });
  function details(row: GridRow) {
    const items = groups?.[row.colors];
    if (!items?.length) return null;
    return <Archetypes items={items} row={row} filters={filters} />;
  }
  return <>
    {!!model.rows.length && <>
      <div className="color-filters" role="group" aria-label="Number of opponent colors">
        {sizes.map((label, i) => <button key={label} type="button" aria-pressed={size === i}
          onClick={() => {
            setSize(i);
            try { sessionStorage.setItem(KEY + '.size', label); } catch { /* Optional. */ }
          }}>{label}</button>)}
      </div>
      <div className="opponents-section-tiles">
        {highlights.mostFaced && <HighlightTile mana label="Most faced" row={highlights.mostFaced} toned={false}
          total={model.totalGames} href={games(highlights.mostFaced)} />}
        {highlights.best && <HighlightTile mana label="Best against" row={highlights.best} toned
          total={model.totalGames} href={games(highlights.best)} />}
        {highlights.toughest && <HighlightTile mana label="Toughest against" row={highlights.toughest} toned
          total={model.totalGames} href={games(highlights.toughest)} />}
      </div>
      <MatchupGridTools choices={choices} onChange={setChoices} available={available} storageKey={KEY}
        columns={model.columns} showPlans={false} />
    </>}
    <OpponentGrid caption="Record by opponent color combination" rowHeader="Opponent colors"
      model={model} rows={rows} detail={details} labelHref={games} deckHref={games}
      paginationKey={JSON.stringify([filters, size, choices])} memoryKey="overview.colors"
      emptyText={model.rows.length ? 'No color combinations match these filters.' : 'No opponent colors in view.'}
      rowNoun={{ one: 'opponent color', many: 'opponent colors' }} />
  </>;
}


function Archetypes({ items, row, filters }: { items: Group[]; row: GridRow; filters: SnapshotFilters }) {
  const [all, setAll] = useState(false);
  return <div className="color-groups">
    <b>Archetypes seen with {row.label} colors</b>
    <div>{items.slice(0, all ? undefined : 6).map(item => <a key={item.group} href={opponentDeckHref(item.group, item.names, filters)}
      title="Open this matchup across all observed colors">
      {item.names.length === 1 ? item.names[0] : item.group}
      <span>{item.games} {item.games === 1 ? 'game' : 'games'} · {item.wins}–{item.losses}</span>
    </a>)}
    {items.length > 6 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show less' : 'Show all ' + items.length}
    </button>}</div>
  </div>;
}
