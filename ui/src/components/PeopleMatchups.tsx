import { useState } from 'react';
import { History, Users, Swords } from 'lucide-react';
import type { SnapshotFilters, TopOpponentRow } from '../api';
import { OPPONENTS_ROUTE_HASH, dashboardRouteHash, matchupRouteHash } from '../routes';
import { useMatchupTab, type OverviewOpponent } from '../useMatchupOverview';
import { LOW_SAMPLE } from '../matchups';
import { ColorPips } from './ColorPips';
import { OpponentLink } from './OpponentLink';
import { RecentResults } from './MatchupGridTools';
import { SortableTable, type Column } from './SortableTable';

type Person = TopOpponentRow & {
  last_deck?: string;
  colors?: string;
  recent?: OverviewOpponent['recent'];
};
const PAGE_SIZE = 15;

function columns(filters: SnapshotFilters, loaded: boolean): Column<Person>[] {
  const columns: Column<Person>[] = [
    { key: 'opponent_name', header: 'Opponent', render: (row) => <OpponentLink opponentName={row.opponent_name} />,
      sortValue: (row) => row.opponent_name.toLocaleLowerCase() },
    { key: 'games', header: 'Matches', numeric: true },
    { key: 'wins', header: 'Wins', numeric: true, render: (row) => <b className="people-wins">{row.wins}</b> },
    { key: 'losses', header: 'Losses', numeric: true, render: (row) => <b className="people-losses">{row.losses}</b> },
    { key: 'win_rate', header: 'Win Rate', numeric: true, render: (row) => row.win_rate == null ? '—' :
      row.wins + row.losses < LOW_SAMPLE ? <span className="low-sample" title="Fewer than five decided matches">({row.win_rate}%)</span> : row.win_rate + '%' },
    { key: 'last_played', header: 'Last played', numeric: true, render: (row) => row.last_played?.slice(0, 10) || '—' },
  ];
  if (loaded) {
    columns.splice(1, 0, { key: 'last_deck', header: 'Last known deck', render: (row) => row.last_deck ?
      <span className="people-deck"><ColorPips colors={row.colors} />
        <a className="table-link" href={matchupRouteHash(row.last_deck, { filters })}>{row.last_deck}</a></span> : '—' });
    columns.splice(-1, 0, { key: 'recent', header: 'Last 5', sortable: false,
      render: (row) => row.recent?.length ? <RecentResults results={row.recent} unit="matches" /> : '—' });
  }
  return columns;
}

export function PeopleMatchups({ top, total, filters }: {
  top: TopOpponentRow[]; total?: number; filters: SnapshotFilters;
}) {
  const all = useMatchupTab<Person[]>('people', filters, top);
  const [search, setSearch] = useState('');
  const [repeat, setRepeat] = useState(false);
  const rows = all ?? top;
  const count = all?.length ?? total ?? rows.length;
  const query = search.trim().toLocaleLowerCase();
  const most = rows[0];
  const filtered = rows.filter(row => (!repeat || row.games > 1) && row.opponent_name.toLocaleLowerCase().includes(query));
  const limited = !all && count > top.length;
  return <div className="people-matchups">
    {all && <div className="opponents-section-tiles">
      <div className="opponents-section-tile"><Users aria-hidden="true" />
        <span className="opponents-section-tile-label">Unique opponents</span>
        <strong>{all.length.toLocaleString()}</strong></div>
      <div className="opponents-section-tile"><History aria-hidden="true" />
        <span className="opponents-section-tile-label">Repeat opponents</span>
        <strong>{all.filter(row => row.games > 1).length.toLocaleString()}</strong></div>
      {most && most.games > 1 && <div className="opponents-section-tile"><Swords aria-hidden="true" />
        <span className="opponents-section-tile-label">Most faced</span>
        <strong><OpponentLink opponentName={most.opponent_name} /> <small>· {most.games} matches</small></strong>
      </div>}
    </div>}
    <div className="grid-match-tools">
      <input type="search" placeholder="Search opponents" aria-label="Search opponents" value={search}
        onChange={(event) => setSearch(event.target.value)} />
      <label><input type="checkbox" checked={repeat} onChange={event => setRepeat(event.target.checked)} />
        Repeat opponents only</label>
      <span>Each Best-of-3 match counts once.</span>
      <a className="pill-link" href={OPPONENTS_ROUTE_HASH}>All opponents →</a>
    </div>
    {filtered.length ? <SortableTable fit caption="Most-faced opponents" columns={columns(filters, !!all)}
      getRowKey={(row) => row.opponent_name} initialSort={{ key: 'games', direction: 'desc' }}
      pageSize={PAGE_SIZE} paginationControls="full"
      paginationKey={JSON.stringify([dashboardRouteHash(filters), query, repeat, !!all])} rows={filtered} />
      : <p className="empty-state">No opponents match these filters.</p>}
    {limited ? <div className="opponents-tablefoot">The {top.length} most faced of {count} opponents</div>
      : filtered.length > 0 && filtered.length <= PAGE_SIZE && <div className="opponents-tablefoot">
        Showing 1–{filtered.length} of {filtered.length} opponents
      </div>}
  </div>;
}
