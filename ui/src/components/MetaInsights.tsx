import { useState } from 'react';
import { ChevronDown, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react';
import { fieldHref, metaHighlights, metaRate, type FieldRow, type MetaResponse } from '../personalMeta';
import { ColorPips } from './ColorPips';
import { MatchupArt } from './MatchupGridTools';
import type { SnapshotFilters } from '../api';

function MetaTrend({ data, row }: { data: MetaResponse; row: FieldRow }) {
  const { weeks } = data;
  const counts = row.trend;
  if (!weeks?.length || !counts || weeks.length !== counts.length) return null;
  const shares = weeks.map(({ games }, i) => games ? counts[i] / games : null);
  const max = Math.max(.01, ...shares.map(value => value ?? 0));
  const text = weeks.map(({ first, last, games }, i) =>
    first + ' – ' + last + ' · ' + (games ? counts[i] + ' of ' + games + ' games' : 'No games')).join('\n');
  return <span role="img" className="field-trend" aria-label={'Field share over time, ' + text} title={text}>
    {shares.map((value, index) =>
      <i key={weeks[index].first} data-current={weeks[index].first >= data.period.first}
        data-empty={value === null} style={{ height: value === null ? '0' : Math.max(6, value / max * 100) + '%' }} />)}
  </span>;
}

export function MetaHighlights({ data, filters }: { data: MetaResponse; filters: SnapshotFilters }) {
  const { rising, falling, trouble } = metaHighlights(data);
  if (!rising && !falling) return null;
  const cards = [
    { row: rising, title: rising === trouble ? 'Rising · Trouble matchup' : 'Rising', Icon: TrendingUp },
    { row: falling, title: 'Falling', Icon: TrendingDown },
    { row: trouble !== rising ? trouble : undefined, title: 'Trouble matchup', Icon: TriangleAlert },
  ];
  return <div className="opponents-section-tiles meta-highlights">
    {cards.map(({ row, title, Icon }) => {
      if (!row) return null;
      const rate = metaRate(row.current);
      return <a key={title} href={fieldHref(data, row, filters)}
        className={'opponents-section-tile grid-highlight' + (row === trouble ? ' opponents-section-tile-loss' : '')}>
        <MatchupArt card={row.card} />
        <span className="grid-highlight-head">
          <span className="opponents-section-tile-label"><Icon size={16} aria-hidden="true" />{title}</span>
          {row.current.games ?
            <span>{row.current.wins}–{row.current.losses} in {row.current.games} {row.current.games === 1 ? 'game' : 'games'}
              {rate !== null && row.current.wins + row.current.losses >= data.min_decided && ' · ' + Math.round(rate) + '% wins'}</span>
            : <span>{row.previous.games} games last period · None now</span>}
        </span>
        <span className="opponents-section-tile-name"><ColorPips colors={row.colors} />{row.group}</span>
        <span className="meta-move"><strong>{row.change! > 0 ? '+' : ''}{row.change!.toFixed(1)} pp</strong>
          {row.previous_share!.toFixed(1)}% → {row.share!.toFixed(1)}% of field</span>
        <MetaTrend data={data} row={row} />
      </a>;
    })}
  </div>;
}

const planLabels = { saved: 'Saved plan', missing: 'No plan', changed: 'List changed' };

export function MetaCoverage({ data, filters }: { data: MetaResponse; filters: SnapshotFilters }) {
  const [open, setOpen] = useState(false);
  const pairs = data.rows.flatMap(row => row.decks.flatMap(own => {
    const state = row.plans && Object.hasOwn(row.plans, own.deck) ? row.plans[own.deck] : undefined;
    return state && row.group ? [{ row, own, state }] : [];
  }));
  if (!pairs.length) return null;
  const missing = pairs.filter(pair => pair.state === 'missing').length;
  const changed = pairs.filter(pair => pair.state === 'changed').length;
  return <div className="meta-coverage">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>Bo3 sideboard plans</strong>
      <span>{pairs.length - missing - changed} of {pairs.length} pairings ready</span>
      {missing > 0 && <span className="coverage-missing">{missing} missing</span>}
      {changed > 0 && <span className="coverage-changed">{changed} to check</span>}
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div>{pairs.sort((a, b) => Number(a.state === 'saved') - Number(b.state === 'saved')).map(({ row, own, state }) =>
      <a key={JSON.stringify([row.group, own.deck])} href={fieldHref(data, row, filters, own, true)}>
        <span><b>{row.group}</b> · {own.deck}</span>
        <span className={'coverage-' + state}>{planLabels[state]} →</span>
      </a>)}</div>}
  </div>;
}
