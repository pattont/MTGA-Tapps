import type { ManaReadinessRow } from '../api';
import { formatPercent } from '../dashboardData';
import { SortableTable, type Column } from './SortableTable';

const columns: Column<ManaReadinessRow>[] = [
  { key: 'label', header: 'Milestone' },
  {
    key: 'on_time_pct',
    header: 'On time',
    render: (row) => (
      <span className="land-on-time">
        <span aria-hidden="true"><span style={{ width: `${row.on_time_pct}%` }} /></span>
        {row.on_time_pct.toFixed(1)}%
      </span>
    ),
    numeric: true,
  },
  {
    key: 'behind_games',
    header: 'Games behind',
    render: (row) => row.behind_games.toLocaleString(),
    numeric: true,
  },
  {
    key: 'on_time_win_rate',
    header: 'Win % on time',
    render: (row) => formatPercent(row.on_time_win_rate),
    numeric: true,
  },
  {
    key: 'behind_win_rate',
    header: 'Win % behind',
    render: (row) => formatPercent(row.behind_win_rate),
    numeric: true,
  },
];

export function ManaReadinessTable({ rows, caption }: { rows: ManaReadinessRow[]; caption: string }) {
  if (!rows || rows.length === 0) {
    return <p className="empty-state">Not enough turn-tagged draw data yet.</p>;
  }
  return (
    <SortableTable
      caption={caption}
      columns={columns}
      getRowKey={(row) => String(row.threshold)}
      initialSort={{ key: 'label', direction: 'asc' }}
      rows={rows}
    />
  );
}
