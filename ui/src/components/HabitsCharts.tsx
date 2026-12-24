import { useEffect, useRef, useState, type RefObject } from 'react';
import { Clock3, Moon, Sunrise, Sunset, Sun, TrendingDown, Trophy, type LucideIcon } from 'lucide-react';
import { snapshotQueryString, type DashboardSnapshot, type SnapshotFilters } from '../api';
import { formatPercent as percent } from '../dashboardData';
import { formatDateTime, formatDuration, outcomeLabel, outcomeTone } from '../format';
import {
  curveScale, gameCount, gameRanges, highlights, periods, rate, record, small,
  timeRanges, total, weekdays, type Counts, type HabitsData, type Slot, type TimeGroup,
} from '../habits';
import { LOW_SAMPLE } from '../matchups';
import { gameRouteHash } from '../routes';
import { markReturnOnMatchupClick } from '../returnSection';
import { usePageVisible } from '../usePageVisible';
import { Badge } from './Badge';
import { DeckModal } from './DeckModal';
import { TablePagination } from './TablePagination';

export function HabitsSwitch({ label, labels, second, choose }: {
  label: string; labels: [string, string]; second: boolean; choose: (next: boolean) => void;
}) {
  return <div role="group" aria-label={label} className="opponents-section-switch habits-switch">
    {labels.map((name, i) => <button key={name} type="button" aria-pressed={second === (i === 1)}
      onClick={() => choose(i === 1)}>{name}</button>)}
  </div>;
}

// Defer the extra read until Charts approaches the viewport. A new snapshot
// invalidates the result even if the address didn't change.
function useHabitsRead<T>(url: string, refresh?: unknown, target?: RefObject<HTMLDivElement | null>) {
  const visible = usePageVisible();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ url: string; refresh: unknown; retry: number; data: T | null }>();
  useEffect(() => {
    if (!visible || (target && !target.current)) return;
    const controller = new AbortController();
    async function load() {
      let data: T | null = null;
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (response.ok) data = await response.json();
      } catch { /* Keep the snapshot charts available. */ }
      if (!controller.signal.aborted) setResult({ url, refresh, retry, data });
    }
    if (target?.current && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void load();
      }, { rootMargin: '300px' });
      observer.observe(target.current);
      return () => { observer.disconnect(); controller.abort(); };
    }
    void load();
    return () => controller.abort();
  }, [url, refresh, retry, target, visible]);
  const data = result?.url === url && result.refresh === refresh && result.retry === retry ? result.data : undefined;
  return { data, retry: () => setRetry(n => n + 1) };
}

function Insight({ icon: Icon, label, name, value, note, tone }: {
  icon: LucideIcon; label: string; name: string; value: string; note: string; tone: string;
}) {
  return <div className={'habit-insight ' + tone}>
    <span className="opponents-section-tile-label"><Icon size={15} aria-hidden />{label}</span>
    <div><strong>{name}</strong><b>{value}</b></div>
    <span>{note}</span>
  </div>;
}

function describe(row: Counts) {
  const value = rate(row);
  return `${value === null ? 'No decided games' : percent(value) + ' wins'} · ${record(row)}`;
}

const timeIcons = [Sunrise, Sun, Sunset, Moon];

function Schedule({ days, average, data, retry, url }: {
  days: DashboardSnapshot['schedule']['by_weekday']; average: number | null;
  data?: HabitsData | null; retry: () => void; url: string;
}) {
  const [volume, setVolume] = useState(false);
  const [selected, setSelected] = useState<{ slot: Slot; button: HTMLElement }>();
  const cells = data?.cells ?? [];
  const peak = Math.max(1, ...cells.map(cell => cell.games));
  const games = total(cells).games;
  const values = weekdays.map((day, i) => {
    const row = days.find(d => d.weekday === i);
    const value = rate(row);
    const delta = value === null || average === null ? null : Math.round((value - average) * 10) / 10;
    return { day, row, value, delta };
  });
  const span = Math.max(5, ...values.map(({ delta }) => Math.abs(delta ?? 0)));

  function timeSlot(weekday: number, bucket: number) {
    const [name, range] = periods[bucket];
    const cell = cells.find(c => c.weekday === weekday && c.bucket === bucket);
    if (!cell) return <span className="habit-blank" key={name}>{data?.cells ? '·' : ''}</span>;
    const day = weekdays[weekday];
    const value = rate(cell);
    const low = !volume && small(cell);
    const tone = volume ? 'habit-busy' : low ? 'habit-low' : cell.wins === cell.losses ? '' :
      cell.wins > cell.losses ? 'habit-positive' : 'habit-negative';
    const share = volume ? percent(100 * cell.games / games) + ' of all games' : '';
    return <button type="button" key={name} className={'habit-cell ' + tone}
      aria-label={`Show games for ${day} ${name}, ${range}, ${describe(cell)}${share && ', ' + share}`}
      onClick={event => setSelected({ slot: cell, button: event.currentTarget })}>
      <b>{volume ? cell.games.toLocaleString() : low && value !== null ? '(' + percent(value) + ')' : percent(value)}</b>
      {volume && <i style={{ width: 80 * cell.games / peak + '%' }} />}
      <span className="habit-tip" aria-hidden>{day} · {range}<br />{describe(cell)}{share && <><br />{share}</>}</span>
    </button>;
  }

  return <section className="habit-schedule">
    <div className="habit-grid habit-titles">
      <div className="habit-heading"><h4>By Day of Week</h4><span>Average <b>{percent(average)}</b></span></div>
      <div className="habit-heading">
        <h4>Play Schedule</h4>
        <HabitsSwitch label="Schedule metric" labels={['Win Rate', 'Games Played']} second={volume} choose={setVolume} />
      </div>
    </div>
    <div className="habit-grid habit-columns">
      <div className="habit-day">
        <span>Day</span><span className="habit-directions"><span>Below</span><span>Above</span></span>
        <span><span className="habit-long">Win rate</span><span className="habit-short">Win %</span></span><span>Games</span>
      </div>
      {periods.map(([name, range], bucket) => <span key={name} title={name + ' ' + range}>
        <span className="habit-long">{name}</span><span className="habit-short">{['Morn', 'Aft', 'Eve', 'Late'][bucket]}</span><small>{range}</small>
      </span>)}
    </div>
    {values.map(({ day, row, value, delta }, i) => {
      const change = delta === null ? '' : delta === 0 ? 'At average' :
        Math.abs(delta) + ' pts ' + (delta > 0 ? 'above' : 'below') + ' average';
      const detail = row ? [record(row), change].filter(Boolean).join(' · ') : '';
      return <div key={day} className="habit-grid habit-row">
        <div className={'habit-day' + (row && small(row) ? ' habit-low' : '')}
          tabIndex={row ? 0 : undefined} role="group" aria-label={day + (row ? ', ' + describe(row) + ', ' + change : ', no games')}>
          <span>{day}</span>
          <div className="habit-track">
            {delta != null && delta !== 0 && <i className={delta < 0 ? 'habit-negative' : 'habit-positive'}
              style={{ width: Math.abs(delta) * 50 / span + '%' }} />}
          </div>
          <b>{percent(value)}</b><span>{row?.games.toLocaleString() ?? '—'}</span>
          {row && <span className="habit-tip" aria-hidden>{detail}</span>}
        </div>
        {periods.map((_, bucket) => timeSlot(i, bucket))}
      </div>;
    })}
    {!data?.cells ? <div className="habit-loading" aria-live="polite">
      {data === undefined ? 'Loading schedule…' : <>Schedule unavailable. If you just updated, restart the tracker between games. <button type="button" className="table-link" onClick={retry}>Retry</button></>}
    </div> : <p className="habit-caption">Weekday bars compare win rates with your average. Hover or focus for records, or select a time slot to see its games.</p>}
    {selected && <SlotGames {...selected} url={url} close={() => setSelected(undefined)} />}
  </section>;
}

interface Game {
  game_id: string; started_at: string; outcome: string | null; deck_name: string | null;
  duration_seconds: number | null; format_label: string;
}

function SlotGames({ slot, button, url, close }: { slot: Slot; button: HTMLElement; url: string; close: () => void }) {
  const [page, setPage] = useState(1);
  const { data, retry } = useHabitsRead<{ games: Game[] }>(
    url + (url.includes('?') ? '&' : '?') + `weekday=${slot.weekday}&bucket=${slot.bucket}`,
  );
  const games = data?.games ?? [];
  const size = 8;
  const pages = Math.ceil(games.length / size);
  const current = Math.min(page, pages || 1);
  const [name, range] = periods[slot.bucket];
  const shown = data?.games ? {
    games: games.length,
    wins: games.filter(game => game.outcome === 'win').length,
    losses: games.filter(game => game.outcome === 'loss').length,
  } : slot;
  return <DeckModal title={weekdays[slot.weekday] + ' · ' + name}
    subtitle={<span className="habit-caption">{range} · {describe(shown)}</span>}
    className="habit-dialog" busy={false} onClose={close} returnFocus={button}>
    {!data?.games ? <p role="status">{data === undefined ? 'Loading games…' : <>Games unavailable. <button type="button" onClick={retry}>Retry</button></>}</p>
      : !games.length ? <p>No games in this time range.</p> : <>
        <div onClick={event => markReturnOnMatchupClick(event, 'habits')}>
          {games.slice((current - 1) * size, current * size).map(game =>
            <a className="habit-game" href={gameRouteHash(game.game_id, '#habits')} key={game.game_id}>
              <Badge tone={outcomeTone(game.outcome)}>{outcomeLabel(game.outcome)}</Badge>
              <span><strong>{game.deck_name || 'Unknown deck'}</strong><small>{game.format_label}</small></span>
              <span>{formatDateTime(game.started_at)}<small>{formatDuration(game.duration_seconds)}</small></span>
            </a>)}
        </div>
        {pages > 1 && <TablePagination caption="Schedule games" currentPage={current} pageCount={pages}
          totalRows={games.length} pageSize={size} fullControls={false} onPageChange={setPage} />}
      </>}
  </DeckModal>;
}

function PerformanceCurve({ groups, playing }: { groups: TimeGroup[]; playing?: TimeGroup[] }) {
  const [minutes, setMinutes] = useState(false);
  const timed = minutes && playing !== undefined;
  const rows = timed ? playing : groups;
  const labels = timed ? timeRanges : gameRanges;
  const average = rate(total(rows));
  const { min, max, y } = curveScale(rows);
  const points = labels.map((label, index) => {
    const row = rows.find(r => r.bucket === index);
    const value = rate(row);
    return { label, row, value, x: 10 + index * 20, top: value === null ? null : y(value) };
  });

  return <section className="habit-performance">
    <div className="habit-heading">
      <h4>{timed ? 'Time Playing' : 'Games Into the Day'}</h4>
      <span className="habit-average">Average <b>{percent(average)}</b></span>
      {playing && <HabitsSwitch label="Performance by" labels={['Game Number', 'Time Playing']} second={timed} choose={setMinutes} />}
    </div>
    <p className="habit-caption">{timed
      ? 'Minutes played before each game, excluding breaks. Counts reset at midnight or after an hour away. Only games in view count.'
      : 'Games in view are numbered from midnight. Compare later games with your first four.'}</p>
    {average === null ? <p className="habit-caption">No decided games to compare.</p> :
      <div className="habit-curve">
        {[min, (min + max) / 2, max].map(tick => <span className="habit-tick" style={{ top: y(tick) + '%' }} key={tick}>
          <span>{percent(tick)}</span>
        </span>)}
        <div className="habit-mean" style={{ top: y(average) + '%' }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {points.map(({ x, top }, i) => {
            const prev = points[i - 1];
            if (top === null || prev?.top == null) return null;
            const segment = `${prev.x},${prev.top} ${x},${top}`;
            return <g key={x}>
              <polygon points={`${prev.x},100 ${segment} ${x},100`} fill="var(--trend-fill)" />
              <polyline points={segment} vectorEffect="non-scaling-stroke" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
            </g>;
          })}
        </svg>
        {points.map(({ label, row, top, value }) => {
          const name = timed ? label + ' min' : 'Games ' + label;
          return <div key={label} className={'habit-point' + (row && small(row) ? ' habit-low' : '')}
            role="group" tabIndex={row ? 0 : undefined}
            aria-label={name + ', ' + (row ? describe(row) : 'no games')}>
            {top !== null && <i style={{ top: top + '%' }} />}
            <div className="habit-point-text">
              <span>{timed ? <>{label} <em>min</em></> : <><em>Games</em> {label}</>}</span>
              <b>{percent(value)}</b>
              <small>{row ? gameCount(row.games) : '—'}</small>
            </div>
            {row && <span className="habit-tip" aria-hidden>{name} · {percent(value)}<br />{record(row)}</span>}
          </div>;
        })}
      </div>}
  </section>;
}

export function HabitsCharts({ schedule, fatigue, filters }: Pick<DashboardSnapshot, 'schedule' | 'fatigue'> & {
  filters: SnapshotFilters;
}) {
  const target = useRef<HTMLDivElement>(null);
  const url = '/api/habits' + snapshotQueryString(filters);
  const days = schedule?.by_weekday ?? [];
  const times = schedule?.by_time_of_day ?? [];
  const { data, retry } = useHabitsRead<HabitsData>(url, schedule, target);
  const { best, busiest, dip } = highlights(days, times, fatigue);
  const average = rate(total(days));
  const played = total(times).games;
  const BusiestIcon = timeIcons[busiest?.bucket ?? -1] ?? Clock3;
  if (!days.length && !fatigue.length) return <p className="habit-empty">No games for these filters.</p>;
  return <div className="habit-charts" ref={target}>
    {(best || busiest || dip) && <div className="habit-insights">
      {best && <Insight label="Best day" icon={Trophy} name={best.label} value={percent(rate(best))}
        note={record(best)} tone="habit-positive" />}
      {busiest && <Insight label="Most played" icon={BusiestIcon} name={busiest.label.split(' (')[0]}
        value={percent(100 * busiest.games / played)}
        note={busiest.games.toLocaleString() + ' of ' + gameCount(played)} tone="habit-busy" />}
      {dip && <Insight label="Biggest dip" icon={TrendingDown} name={dip.group.label} value={percent(rate(dip.group))}
        note={dip.points + ' pts below games 1–4 · ' + gameCount(dip.group.games)} tone="habit-negative" />}
    </div>}
    <Schedule key={url} days={days} average={average} url={url} data={data} retry={retry} />
    <PerformanceCurve groups={fatigue} playing={data?.playing} />
    <p className="habit-caption habit-foot">Win rates use wins and losses only. Rates based on fewer than {LOW_SAMPLE} decided games are muted and left out of Best day and Biggest dip.</p>
  </div>;
}
