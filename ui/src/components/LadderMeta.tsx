import { useEffect, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { matchesSearch } from '../opponentGrid';
import { dateLabel, metaRate, metaScope, pct, periodText, points, readChoices, recordText, strongestDeck,
  type DeckRecord, type RecordCount } from '../personalMeta';
import { matchupRouteHash } from '../routes';
import { useMatchupLoader } from '../useMatchupOverview';
import { Rate, Result } from './MetaFigures';
import type { PersonalMetaProps } from './PersonalMeta';
import { SortableTable, type Column } from './SortableTable';

interface LadderRow {
  group: string;
  names: string[];
  current: RecordCount;
  share: number | null;
  ladder: number | null;
  ladder_share: number | null;
  difference: number | null;
  decks: DeckRecord[];
}

interface Sample {
  format: string;
  best_of: number;
  start: string;
  through: string;
  since: string;
  until: string;
  ladder_total: number;
  current: RecordCount;
  unnamed: number;
  other: number;
  min_decided: number;
  rows: LadderRow[];
}

const formats: Record<string, string> = {
  standard: 'Standard', explorer: 'Pioneer', historic: 'Historic', timeless: 'Timeless', alchemy: 'Alchemy',
};
const ranks = ['Bronze', 'Silver', 'Gold', 'Platinum'];

function pairing(data: Sample, group: string, own: DeckRecord) {
  return matchupRouteHash(group, { group: true, filters: {
    deck: own.deck, format: own.formats.length === 1 ? own.formats[0] : undefined,
    since: data.since, until: data.until,
  } });
}

function Details({ row, data }: { row: LadderRow; data: Sample }) {
  return (
    <div className="meta-detail">
      <div>
        {row.decks.length ? (
          <table className="meta-decks" aria-label={`Your ranked matches against ${row.group}`}>
            <thead><tr><th>Your decks vs {row.group}</th><th>Matches</th><th>W–L</th><th>Win rate</th></tr></thead>
            <tbody>{row.decks.map((own) => (
              <tr key={own.deck}>
                <td><a href={pairing(data, row.group, own)}>{own.deck}</a></td>
                <td>{own.games}</td><td>{recordText(own)}</td>
                <td><Rate record={own} minimum={data.min_decided} /></td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="meta-note">No recorded matches against this archetype in your selection.</p>}
      </div>
      <div className="meta-matchups">
        <div className="meta-matchups-head"><h4>Archetype names</h4></div>
        <p>{row.names.join(' · ')}</p>
      </div>
    </div>
  );
}

function Share({ value, count, scale, ladder }: {
  value: number | null; count: number | null; scale: number; ladder?: boolean;
}) {
  if (value === null || count === null) return <span className="meta-muted">—</span>;
  return (
    <div className="meta-share">
      {pct(value)} <small>({count.toLocaleString()})</small>
      <div className={ladder ? 'meta-track ladder-track' : 'meta-track'}>
        <i style={{ width: `${100 * value / scale}%` }} />
      </div>
    </div>
  );
}

function columns(data: Sample, single: boolean): Column<LadderRow>[] {
  const scale = Math.max(1, ...data.rows.map(row => Math.max(row.share ?? 0, row.ladder_share ?? 0)));
  const columns: Column<LadderRow>[] = [
    { key: 'group', header: 'Opponent archetype', render: row => (
      <div className="meta-name"><strong>{row.group}</strong>
        {data.current.games > 0 && !row.current.games && <small className="meta-secondary">Not faced</small>}
        <div className="ladder-compact">
          {row.difference !== null && <span>Gap {points(row.difference)}</span>}
          {row.current.games > 0 && <span>{recordText(row.current)} · <Rate record={row.current} minimum={data.min_decided} /></span>}
        </div>
      </div>
    ) },
    { key: 'share', header: 'You faced', numeric: true,
      render: row => <Share value={row.share} count={row.current.games} scale={scale} /> },
    { key: 'ladder_share', header: 'Ladder share', numeric: true,
      render: row => <Share value={row.ladder_share} count={row.ladder} scale={scale} ladder /> },
    { key: 'difference', header: 'Difference', numeric: true, render: row => points(row.difference) },
    { key: 'current', header: 'Your win rate', numeric: true, sortValue: row => metaRate(row.current),
      render: row => <Result record={row.current} minimum={data.min_decided} /> },
  ];
  if (!single && data.rows.some(row => strongestDeck(row.decks, data.min_decided))) {
    columns.push({ key: 'decks', header: 'Best deck', sortable: false, render: row => {
      const best = strongestDeck(row.decks, data.min_decided);
      return best ? <>
        <a className="table-link" href={pairing(data, row.group, best)}>{best.deck}</a>
        <small className="meta-secondary">{pct(metaRate(best))} · {recordText(best)}</small>
      </> : <span className="meta-muted">—</span>;
    } });
  }
  return columns;
}

function Comparison({ data, query, search = '', filters, onUnnamed }: PersonalMetaProps & { data: Sample; query: string }) {
  const [unseen, setUnseen] = useState(false);
  const [help, setHelp] = useState(false);
  const total = data.current.games;
  const rows = data.rows.filter(row => (!unseen || !total || !row.current.games)
    && matchesSearch({ label: row.group, names: row.names }, search));
  const through = new Date(data.through);
  return <>
    <div className="meta-periods">
      <div>
        <span className="meta-period-label">You faced</span>
        {periodText(data.since, data.until)}
        <strong>{total.toLocaleString()} {total === 1 ? 'match' : 'matches'}</strong>
        {total > 0 && <span>{recordText(data.current)} · {pct(metaRate(data.current))}</span>}
        {data.unnamed > 0 && <button type="button" className="matchups-inspect"
          onClick={e => onUnnamed(e.currentTarget, query)}>{data.unnamed} unnamed</button>}
      </div>
      <div>
        <span className="meta-period-label">Untapped.gg ladder</span>
        {dateLabel.formatRange(new Date(data.start), through)}
        <strong>{data.ladder_total.toLocaleString()} matches</strong>
        {data.other > 0 && <span>{data.other.toLocaleString()} unclassified</span>}
      </div>
    </div>
    <div className="meta-tools">
      {total > 0 ? <label className="ladder-unseen"><input type="checkbox" checked={unseen}
        onChange={event => setUnseen(event.target.checked)} /> Only decks I haven’t faced</label>
        : <span className="meta-muted">No ranked matches with a recorded rank in this selection. Showing the ladder only.</span>}
      <button className="matchup-help" type="button" aria-expanded={help} onClick={() => setHelp(!help)}>
        <Info size={15} aria-hidden="true" /> How to read this table
      </button>
    </div>
    {help && <p className="meta-note">
      The ladder sample covers reported archetypes as of {through.toLocaleString()}.
      Your page dates narrow your matches within that window. Both sides use the selected rank and count each match once.
      Your rank comes from the last reading before Game 1. A positive difference means you faced the archetype more often, in percentage points (pp).
      Unnamed matches count toward totals. A dash means there’s no comparable figure.
      Parentheses flag win rates below {data.min_decided} decided matches. Best deck requires at least {data.min_decided}.
      Matchup links show individual games across ranks.
    </p>}
    <SortableTable caption="Ladder comparison" rows={rows} columns={columns(data, Boolean(filters.deck))}
      emptyMessage="No archetypes match these filters." getRowKey={row => row.group}
      initialSort={{ key: 'ladder_share', direction: 'desc' }} pageSize={12} paginationControls="full"
      fit paginationKey={query + search + unseen} renderDetailRow={row => <Details row={row} data={data} />}
      expanderLabels={{ show: 'Show matchup details', hide: 'Hide matchup details' }} />
  </>;
}

export function LadderMeta({ mode, ...props }: PersonalMetaProps & { mode: ReactNode }) {
  const { filters, refresh } = props;
  const params = metaScope(filters);
  const key = 'tapps.matchups.ladder:' + params;
  const [saved] = useState(() => {
    const choices = readChoices(key);
    return choices.has('comparison') ? choices : readChoices('tapps.matchups.meta:' + params);
  });
  const [format, setFormat] = useState(saved.get('format') || 'standard');
  const [size, setSize] = useState(saved.get('best_of') || '1');
  const [rank, setRank] = useState(ranks.find(tier => tier === saved.get('rank')) ?? '');
  params.set('comparison', 'ladder');
  params.set('queue', 'ranked');
  if (!filters.format) {
    params.set('format', format);
    params.set('best_of', size);
  }
  if (rank) params.set('rank', rank);
  const query = params.toString();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ query: string; body: Sample | { message: string }; failed?: boolean }>();
  const loadNear = useMatchupLoader();
  useEffect(() => loadNear(signal => {
    try { sessionStorage.setItem(key, query); } catch { /* Storage is optional. */ }
    fetch(`/api/personal-meta?${query}`, { signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!signal.aborted) setResult({ query, body: body.message || body.through ? body
          : { message: 'Restart the tracker to enable ladder comparisons.' } });
      })
      .catch(() => {
        if (!signal.aborted) setResult({ query, failed: true, body: { message: 'Could not load the ladder comparison.' } });
      });
  }), [loadNear, key, query, retry, refresh]);
  const body = result?.query === query ? result.body : undefined;
  return <>
    <div className="filter-bar meta-filters">
      {mode}
      {filters.format ? body && 'rows' in body && <span className="filter-field-label">
        {formats[body.format]} ranked · Best-of-{body.best_of}
      </span> : <>
        <label className="filter-field"><span className="filter-field-label">Format</span>
          <select value={format} onChange={e => setFormat(e.target.value)}>
            {Object.entries(formats).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="filter-field"><span className="filter-field-label">Match type</span>
          <select value={size} onChange={e => setSize(e.target.value)}>
            <option value="1">Best-of-1</option><option value="3">Best-of-3</option>
          </select>
        </label>
      </>}
      <label className="filter-field"><span className="filter-field-label">Rank</span>
        <select value={rank} onChange={e => setRank(e.target.value)}>
          <option value="">Bronze–Platinum</option>
          {ranks.map(tier => <option key={tier}>{tier}</option>)}
        </select>
      </label>
    </div>
    <div className="personal-meta ladder-meta">
      {!body ? <p className="meta-note" role="status">Reading the ladder sample…</p>
        : 'message' in body ? <p className="meta-note" role="status">{body.message}{' '}
          {result?.failed && <button onClick={() => { setResult(undefined); setRetry(retry + 1); }}>Retry</button>}</p>
        : <Comparison key={query} data={body} query={query} {...props} />}
    </div>
  </>;
}
