import { useState } from 'react';
import type { DashboardSnapshot, FatigueRow, ScheduleRow, SnapshotFilters } from '../api';
import { Section } from './Section';
import { SortableTable, type Column } from './SortableTable';
import { WinRateBar } from './WinRateBar';
import { HabitsCharts, HabitsSwitch } from './HabitsCharts';
import './habits.css';

const scheduleColumns: Column<ScheduleRow>[] = [
  {
    key: 'label',
    header: 'When',
    // Sort chronologically (Sunday..Saturday / morning..late night), not alphabetically.
    sortValue: (row) => row.weekday ?? row.bucket ?? 0,
  },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const fatigueColumns: Column<FatigueRow>[] = [
  { key: 'label', header: 'Game of the Day' },
  { key: 'games', header: 'Games', numeric: true },
  { key: 'wins', header: 'Wins', numeric: true },
  { key: 'losses', header: 'Losses', numeric: true },
  {
    key: 'win_rate',
    header: 'Win Rate',
    render: (row) => <WinRateBar losses={row.losses} winRate={row.win_rate} wins={row.wins} />,
    sortValue: (row) => row.win_rate,
    numeric: true,
  },
];

const viewKey = 'tapps.overview.habitsView';

function readTables() {
  try {
    return localStorage.getItem(viewKey) === 'tables';
  } catch {
    return false;
  }
}

export function HabitsSection({ schedule, fatigue, filters }: Pick<DashboardSnapshot, 'schedule' | 'fatigue'> & {
  filters: SnapshotFilters;
}) {
  const [tables, setTables] = useState(readTables);
  function choose(next: boolean) {
    setTables(next);
    try {
      localStorage.setItem(viewKey, next ? 'tables' : 'charts');
    } catch { /* Stay on the chosen view for this visit. */ }
  }
  return (
    <Section
      id="habits"
      title="Habits & Schedule"
      headingAction={<HabitsSwitch label="Habits view" labels={['Charts', 'Tables']} second={tables} choose={choose} />}
      description="See how your win rate changes with the day, the time and how long you’ve been playing."
    >
      {tables ? <>
        <div className="habits-breakdowns">
          <section className="overview-panel" aria-labelledby="habits-weekday-title">
            <div className="section-heading">
              <div>
                <h3 id="habits-weekday-title">By Day of Week</h3>
              </div>
            </div>
            <SortableTable
              caption="Win rate by weekday"
              columns={scheduleColumns}
              getRowKey={(row) => row.label}
              initialSort={{ key: 'label', direction: 'asc' }}
              rows={schedule?.by_weekday ?? []}
            />
          </section>
          <section className="overview-panel" aria-labelledby="habits-time-title">
            <div className="section-heading">
              <div>
                <h3 id="habits-time-title">By Time of Day</h3>
              </div>
            </div>
            <SortableTable
              caption="Win rate by time of day"
              columns={scheduleColumns}
              getRowKey={(row) => row.label}
              initialSort={{ key: 'label', direction: 'asc' }}
              rows={schedule?.by_time_of_day ?? []}
            />
          </section>
        </div>
        <div className="section-heading">
          <div>
            <h3>Games Into the Day</h3>
            <p className="section-description">
              Games are numbered from midnight within your filters. Compare later games with games 1–4.
            </p>
          </div>
        </div>
        <div className="overview-panel">
          <SortableTable
            caption="Win rate by game of the day"
            columns={fatigueColumns}
            getRowKey={(row) => row.label}
            rows={fatigue ?? []}
          />
        </div>
      </> : <HabitsCharts schedule={schedule} fatigue={fatigue ?? []} filters={filters} />}
    </Section>
  );
}
