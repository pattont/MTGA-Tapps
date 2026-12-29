import { useState } from 'react';
import { ChevronDown, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react';
import { fieldHref, metaHighlights, metaRate, pct, recordText, type MetaResponse } from '../personalMeta';
import { ColorPips } from './ColorPips';
import { MatchupArt } from './MatchupGridTools';
import type { SnapshotFilters } from '../api';

export function MetaHighlights({ data, filters }: { data: MetaResponse; filters: SnapshotFilters }) {
  const { rising, falling, trouble } = metaHighlights(data);
  if (!rising && !falling) return null;
  const cards = [
    { row: rising, title: rising === trouble ? 'Faced more often · Trouble matchup' : 'Faced more often', Icon: TrendingUp },
    { row: falling, title: 'Faced less often', Icon: TrendingDown },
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
          {row.current.games > 0 ?
            <span>Current record {recordText(row.current)}
              {rate !== null && row.current.wins + row.current.losses >= data.min_decided && ' · ' + Math.round(rate) + '% wins'}</span>
            : <span>No games this period</span>}
        </span>
        <span className="opponents-section-tile-name"><ColorPips colors={row.colors} />{row.group}</span>
        <span className="meta-frequency">
          <span className="meta-period-label">Previous</span>
          <strong>{pct(row.previous_share)}</strong>
          <span>{row.previous.games} of {data.previous.games} {data.previous.games === 1 ? 'game' : 'games'}</span>
          <span className="meta-period-label meta-current">Current</span>
          <strong>{pct(row.share)}</strong>
          <span>{row.current.games} of {data.current.games} {data.current.games === 1 ? 'game' : 'games'}</span>
        </span>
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
