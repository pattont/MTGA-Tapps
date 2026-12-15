import { useMemo, useState, type ReactNode } from 'react';
import type { DeckVersionRow } from '../api';
import { formatDateTime } from '../format';
import { versionChanges } from '../versionDiff';
import { Section } from './Section';
import { SortableTable, type Column } from './SortableTable';
import { WinRateBar } from './WinRateBar';

function comparisonRows(rows: DeckVersionRow[], baseline: number | null) {
  const changes = versionChanges(rows, baseline);
  return rows.map((row, index) => {
    const reference = rows[baseline ?? index - 1];
    const delta = reference && reference !== row && reference.win_rate != null && row.win_rate != null
      ? Number((row.win_rate - reference.win_rate).toFixed(1))
      : null;
    return {
      ...row,
      record: row.wins - row.losses,
      wr_delta: delta,
      changes: changes[index],
      marker: index === baseline ? 'Baseline' : !reference ? 'Initial list' : null,
    };
  });
}

type Version = ReturnType<typeof comparisonRows>[number];

function CardChanges({ row }: { row: Version }) {
  if (row.marker) return <span className="version-marker">{row.marker}</span>;
  if (!row.changes) return <>Changes unavailable</>;
  if (!row.changes.length) return <>No changes</>;
  return (
    <span className="version-changes">
      {row.changes.map(([name, count]) => (
        <span key={name} className={`version-change version-change-${count > 0 ? 'in' : 'out'}`}>
          {count > 0 ? '+' : '−'}{Math.abs(count)} {name}
        </span>
      ))}
    </span>
  );
}

const versionColumns: Column<Version>[] = [
  { key: 'version', header: 'Version', numeric: true },
  {
    key: 'first_played', header: 'First played',
    render: row => row.first_played ? formatDateTime(row.first_played) : '—',
  },
  {
    key: 'last_played', header: 'Last played',
    render: row => row.last_played ? formatDateTime(row.last_played) : '—',
  },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'record', header: 'W–L', numeric: true, render: row => `${row.wins}–${row.losses}` },
  {
    key: 'win_rate', header: 'Win rate', numeric: true,
    render: row => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
  },
];

const changeColumns: Column<Version>[] = [
  {
    key: 'wr_delta', header: 'Win rate change', numeric: true,
    render: ({ wr_delta: delta }) => delta == null ? '—' : (
      <span title="Change in percentage points">{delta > 0 ? '+' : ''}{delta} pts</span>
    ),
  },
  {
    key: 'added', header: 'Card changes',
    render: row => <CardChanges row={row} />,
    sortValue: row => row.changes?.length ?? null,
  },
];

const comparisonColumns = [...versionColumns, ...changeColumns];

function versionKey(row: DeckVersionRow) {
  return `${row.version}-${row.first_played}`;
}

export function VersionComparison({ rows, children }: { rows: DeckVersionRow[]; children?: ReactNode }) {
  const [selected, setSelected] = useState('');
  const index = rows.findIndex(row => versionKey(row) === selected);
  const comparing = rows.length > 1;
  const baseline = comparing && index >= 0 ? index : null;
  const versions = useMemo(() => comparisonRows(rows, baseline), [rows, baseline]);
  const smallSample = comparing && rows.some(row => row.wins + row.losses < 10);

  return (
    <Section
      id="deck-versions"
      title="Decklist Changes"
      headingAction={comparing && (
        <label className="version-picker">
          Compare Versions
          <select value={baseline === null ? '' : selected} onChange={event => setSelected(event.target.value)}>
            <option value="">Against previous version</option>
            {rows.map(row => (
              <option key={row.version} value={versionKey(row)}>Against version {row.version}</option>
            ))}
          </select>
        </label>
      )}
    >
      {versions.length ? (
        <SortableTable
          caption="Deck versions"
          columns={comparing ? comparisonColumns : versionColumns}
          getRowKey={row => row.version}
          getRowClassName={row => row.marker === 'Baseline' ? 'version-baseline' : undefined}
          initialSort={{ key: 'version', direction: 'asc' }}
          rows={versions}
          fit
        />
      ) : (
        <p className="empty-state">No submitted decklists recorded for this deck yet.</p>
      )}
      {smallSample && (
        <p className="version-note">Win rates can vary widely with fewer than 10 decided games.</p>
      )}
      {children}
    </Section>
  );
}
