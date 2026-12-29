import { useState } from 'react';
import type { FormatRow, SnapshotFilters } from '../api';
import { formatTurnDuration } from '../format';
import {
  formatGroup, formatMix, formatTotals, gameCount, groupLimitedFormats, playedTime,
  queueLabel, type GroupedFormatRow,
} from '../formatMix';
import { showInFormatAnalytics } from '../formatVisibility';
import { markReturnOnMatchupClick } from '../returnSection';
import { gamesRouteHash } from '../routes';
import { Section } from './Section';
import { SortableTable, type Column } from './SortableTable';
import { WinRateBar } from './WinRateBar';
import './formats.css';

function average(row: FormatRow) {
  return row.timed_games && row.duration_seconds != null ? row.duration_seconds / row.timed_games : null;
}

function formatColumns(filters: SnapshotFilters): Column<GroupedFormatRow>[] {
  return [
    {
      key: 'format_label',
      header: 'Format',
      sortValue: row => queueLabel(row.format_label),
      render: row => (
        <a className="format-label" data-raw-queues={row.raw_formats} title={`View games · Raw queues: ${row.raw_formats}`}
          href={gamesRouteHash({ ...filters, queue: row.queue ?? row.format_label })}>
          {queueLabel(row.format_label)}
        </a>
      ),
    },
    { key: 'games', header: 'Games', numeric: true, render: row => row.games.toLocaleString() },
    {
      key: 'duration_seconds', header: 'Time played', numeric: true,
      render: row => row.timed_games && row.timed_games < row.games
        ? <span title={`Time recorded for ${row.timed_games} of ${gameCount(row.games)}`}>{playedTime(row.duration_seconds)}*</span>
        : playedTime(row.duration_seconds),
    },
    {
      key: 'timed_games', header: 'Avg. game', numeric: true,
      sortValue: average, render: row => formatTurnDuration(average(row)),
    },
    {
      key: 'wins', header: 'W–L', numeric: true,
      render: row => `${row.wins.toLocaleString()}–${row.losses.toLocaleString()}`,
    },
    {
      key: 'win_rate', header: 'Win Rate', numeric: true,
      render: row => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    },
  ];
}

function totalsText(total: ReturnType<typeof formatTotals>) {
  return gameCount(total.games) + (total.timed_games ? ` · ${playedTime(total.duration_seconds)}` : '');
}

function FormatDistribution({ rows, time }: { rows: FormatRow[]; time: boolean }) {
  const parts = formatMix(rows).map(row => ({
    label: row.label,
    value: time ? row.duration_seconds : row.games,
    text: time ? playedTime(row.duration_seconds) : gameCount(row.games),
  }));
  const total = parts.reduce((sum, part) => sum + (part.value ?? 0), 0);
  if (!total) return null;
  return (
    <div className="format-mix" aria-live="polite">
      <div className="format-legend">
        {parts.map(({ label, value, text }, index) => (
          <div key={label} className={`format-tone-${index}`}>
            <span>{label}</span>
            <strong>{value == null ? '—' : `${(100 * value / total).toFixed(1)}%`}</strong>
            {value != null && <small>{text}</small>}
          </div>
        ))}
      </div>
      <div className="format-track" aria-hidden="true">
        {parts.map(({ label, value }, index) => value != null && value > 0 &&
          <span key={label} className={`format-tone-${index}`} style={{ flex: value }} />)}
      </div>
    </div>
  );
}

export function FormatsTable({ id = 'formats', rows, filters = {} }: { id?: string; rows: FormatRow[]; filters?: SnapshotFilters }) {
  const [time, setTime] = useState(false);
  const visible = groupLimitedFormats(rows.filter(showInFormatAnalytics));
  const total = formatTotals(visible);
  const canShowTime = (total.duration_seconds ?? 0) > 0;
  const groups = ['Constructed', 'Limited'].map(group => ({
    group,
    rows: visible.filter(row => formatGroup(row.format_label) === group),
  })).filter(entry => entry.rows.length || (!visible.length && entry.group === 'Constructed'));
  const columns = formatColumns(filters);
  return (
    <Section
      id={id} title="Formats"
      badge={<span className="format-total">{totalsText(total)}</span>}
      headingAction={canShowTime && (
        <div className="opponents-section-switch" role="group" aria-label="Format share by">
          <button type="button" aria-pressed={!time} onClick={() => setTime(false)}>Games</button>
          <button type="button" aria-pressed={time} onClick={() => setTime(true)}>Time played</button>
        </div>
      )}
    >
      <div className="formats-body" onClick={event => markReturnOnMatchupClick(event, id)}>
        <FormatDistribution rows={visible} time={time && canShowTime} />
        {groups.map(({ group, rows: groupRows }) => (
          <section key={group} className="formats-group" aria-labelledby={`formats-${group}-title`}>
            <div className="section-heading">
              <h4 id={`formats-${group}-title`}>{group}</h4>
              {groups.length > 1 && <span className="format-total">{totalsText(formatTotals(groupRows))}</span>}
            </div>
            <SortableTable
              caption={`${group} formats`}
              columns={columns}
              getRowKey={row => row.queue ?? row.format_label}
              getSubRows={row => row.sub_rows}
              expanderLabels={{ show: 'Show sets', hide: 'Hide sets' }}
              initialSort={{ key: 'format_label', direction: 'asc' }}
              rows={groupRows}
            />
          </section>
        ))}
        {total.games > 0 && (
          <p className="format-note">
            BO3 records count individual games. Time played includes in-game time only.
            {total.timed_games < total.games && ` Time recorded for ${total.timed_games.toLocaleString()} of ${gameCount(total.games)}.`}
            {visible.some(row => row.timed_games && row.timed_games < row.games) && ' * Partial time.'}
          </p>
        )}
      </div>
    </Section>
  );
}
