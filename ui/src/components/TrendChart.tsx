import { useMemo } from 'react';
import type { TrendRow } from '../api';
import { rollingWinRates, TREND_WINDOW } from '../trend';
import { HistoryPlot } from './HistoryPlot';

const ticks = [0, 25, 50, 75, 100].map(value => ({ value, label: `${value}%`, emphasis: value === 50 }));

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function TrendChart({ rows, visibleGames, showSummary = false }: {
  rows: TrendRow[];
  visibleGames?: number;
  showSummary?: boolean;
}) {
  const { points, values, count, wins, boundary, low, high, prior } = useMemo(() => {
    // Older servers return unmarked history for game-count ranges only.
    const first = rows[0]?.before_range
      ? rows.findIndex(row => !row.before_range)
      : Math.max(0, rows.length - (visibleGames ?? rows.length));
    const selected = rows.slice(first);
    const count = selected.length;
    const wins = selected.filter(row => row.outcome === 'win').length;
    // Give earlier results about a quarter of the chart, capped at one window.
    const boundary = Math.min(first, TREND_WINDOW, Math.ceil(count / 3));
    const rates = rollingWinRates(rows);
    const prior = rates.length >= 2 * TREND_WINDOW ? rates.at(-TREND_WINDOW - 1) : undefined;
    const points = rates.slice(first - boundary);
    const values = points.map(point => point.rate);
    let low = -1;
    let high = -1;
    for (let i = boundary; i < points.length; i++) {
      if (points[i].games < TREND_WINDOW) continue;
      if (low < 0 || values[i] < values[low]) low = i;
      if (high < 0 || values[i] > values[high]) high = i;
    }
    return { points, values, count, wins, boundary, low, high, prior };
  }, [rows, visibleGames]);

  const percent = (i: number) => i < 0 ? '—' : `${Math.round(values[i])}%`;
  const latest = points.length - 1;
  const enough = count >= 5 || (count > 0 && boundary > 0);
  return (
    <>
      {showSummary && (
        <div className="trend-caption">
          <span>Rolling 30 games{enough && boundary > 0 && <span className="history-key">Before range</span>}</span>
          <div className="trend-summary" aria-label="Selected range win rate and rolling extremes">
            <div><span>Selected Range Win Rate</span><strong>{count ? `${Math.round(100 * wins / count)}%` : '—'}</strong></div>
            <div title="Lowest complete 30-game rolling win rate"><span>Low %</span><strong>{percent(low)}</strong></div>
            <div title="Highest complete 30-game rolling win rate"><span>High %</span><strong>{percent(high)}</strong></div>
          </div>
        </div>
      )}
      {!enough ? <p className="empty-state">Not enough finished games to chart a trend yet.</p> : (
        <figure className="trend-chart win-trend" aria-label="Rolling win rate trend">
          <HistoryPlot values={values} ticks={ticks} boundary={boundary} endLabel={percent(latest)}
            label={`Rolling win rate across ${count} games, currently ${percent(latest)}`}
            marks={[
              ...(low < 0 ? [] : [{ index: low, tone: 'low' as const }, { index: high, tone: 'high' as const }]),
              { index: latest, tone: 'latest' },
            ]}
            describe={i => {
              const { started_at, games, wins } = points[i];
              return <>
                {i < boundary && 'Before range · '}{formatDate(started_at)}<br />
                <b>{percent(i)}</b> · {wins}–{games - wins} in {games} {games === 1 ? 'game' : 'games'}
                {showSummary && i === latest && prior && <><br />Previous 30 games · {Math.round(prior.rate)}%</>}
              </>;
            }} />
          <div className="trend-axis">
            <span>{formatDate(points[0].started_at)}</span>
            <span className="trend-axis-record">
              {count} {count === 1 ? 'game' : 'games'} · {wins} {wins === 1 ? 'win' : 'wins'} / {count - wins} {count - wins === 1 ? 'loss' : 'losses'}
            </span>
            <span>{formatDate(points[latest].started_at)}</span>
          </div>
        </figure>
      )}
    </>
  );
}
