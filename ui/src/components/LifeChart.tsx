import { ArrowDownRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { LifePoint } from '../api';
import './lifeChart.css';

type Turn = { number: number | null; start: LifePoint; end: LifePoint; changes: LifePoint[] };
const seats = ['player_life', 'opponent_life'] as const;
type Seat = (typeof seats)[number];

function lifeByTurn(points: LifePoint[]) {
  const turns: Turn[] = [];
  let low = 0,
    high = 20;
  for (const point of points) {
    low = Math.min(low, point.player_life, point.opponent_life);
    high = Math.max(high, point.player_life, point.opponent_life);
    let current = turns.at(-1);
    if (!current || current.number !== point.turn_number) {
      const start = current?.end ?? point;
      current = { number: point.turn_number, start, end: start, changes: [] };
      turns.push(current);
    }
    if (seats.some((key) => current.end[key] !== point[key])) current.changes.push(point);
    current.end = point;
  }
  // Keep zero on the scale, including games that end below zero or gain thousands of life.
  const step = 5 * Math.ceil((high - low) / 40);
  const bottom = Math.floor(low / step) * step;
  const top = Math.ceil(high / step) * step;
  const ticks = Array.from({ length: 1 + (top - bottom) / step }, (_, i) => top - i * step);
  const y = (life: number) => 5 + (90 * (top - life)) / (top - bottom);
  const x = (index: number) => (100 * index) / turns.length;

  function path(key: Seat) {
    let d = 'M0 ' + y(points[0][key]);
    // Turn widths are equal. Space the observed changes within each turn in log order.
    turns.forEach((turn, i) => {
      turn.changes.forEach((point, j) => {
        d += ' H' + x(i + (j + 1) / (turn.changes.length + 1)) + ' V' + y(point[key]);
      });
      d += ' H' + x(i + 1);
    });
    return d;
  }
  return { turns, ticks, x, y, path };
}

function biggestDrop(turns: Turn[]) {
  let biggest: { index: number; seat: Seat; drop: number; turn: Turn } | undefined;
  for (const [index, turn] of turns.entries()) {
    if (turn.number == null) continue;
    for (const seat of seats) {
      const drop = turn.start[seat] - turn.end[seat];
      if (drop > (biggest?.drop ?? 0)) biggest = { index, seat, drop, turn };
    }
  }
  return biggest;
}

export function LifeChart({
  points,
  replayForTurn,
}: {
  points: LifePoint[];
  replayForTurn?: (turn: number) => ReactNode;
}) {
  const [selected, select] = useState<number | null>(null);
  if (points.length < 2) return <p className="empty-state">Not enough life-total data for this game yet.</p>;

  const { turns, ticks, x, y, path } = lifeByTurn(points);
  const swing = biggestDrop(turns);
  const last = turns.length - 1;
  const index = selected == null ? last : Math.min(selected, last);
  const active = turns[index];
  const final = turns[last].end;
  const stride = Math.ceil(turns.length / 14);
  return (
    <div className="life-chart">
      <div className="life-legend">
        <span className="life-legend-swatch-player">
          You <b>{active.end.player_life}</b>
        </span>
        <span className="life-legend-swatch-opponent">
          Opponent <b>{active.end.opponent_life}</b>
        </span>
        <small>
          {selected === null
            ? 'Final'
            : active.number == null
              ? 'Unknown turn'
              : 'End of turn ' + active.number}
        </small>
      </div>
      <div className="life-plot">
        {ticks.map((life) => (
          <div
            key={life}
            className={life === 0 ? 'life-grid zero' : 'life-grid'}
            style={{ top: y(life) + '%' }}
          >
            <span className="life-axis-label">{life}</span>
          </div>
        ))}
        {turns.map((turn, i) => (
          <button
            type="button"
            key={i}
            style={{ left: x(i) + '%', width: x(1) + '%' }}
            className={i === selected ? 'life-turn current' : 'life-turn'}
            onMouseEnter={() => select(i)}
            onMouseLeave={() => select(null)}
            onFocus={() => select(i)}
            onBlur={() => select(null)}
            onClick={() => select(i)}
            aria-label={
              (turn.number == null ? 'Unknown turn' : 'Turn ' + turn.number) +
              ', your life ' +
              turn.end.player_life +
              ', opponent life ' +
              turn.end.opponent_life
            }
            tabIndex={i === (selected ?? 0) ? 0 : -1}
            onKeyDown={(event) => {
              const button = event.currentTarget;
              if (event.key === 'Escape') {
                button.blur();
                return;
              }
              const moves: Record<string, number> = {
                ArrowRight: i + 1,
                ArrowLeft: i - 1,
                Home: 0,
                End: last,
              };
              const target = moves[event.key];
              if (target != null) {
                event.preventDefault();
                button.parentElement?.querySelectorAll<HTMLButtonElement>('.life-turn')[target]?.focus();
              }
            }}
          >
            {turn.number != null && (i % stride === 0 || selected === i) && (
              <span className={i % (stride * 2) === 0 ? 'life-axis-tick' : 'life-axis-tick secondary'}>
                T{turn.number}
              </span>
            )}
          </button>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Life totals over ${points.length} recorded points, final ${final.player_life} versus ${final.opponent_life}`}
        >
          <path className="life-line-player" d={path('player_life')} />
          <path className="life-line-opponent" d={path('opponent_life')} strokeDasharray="5 3" />
        </svg>
        {seats.map((key) => (
          <span
            key={key}
            className={key === 'player_life' ? 'life-dot you' : 'life-dot opponent'}
            style={{ left: x(index + 1) + '%', top: y(active.end[key]) + '%' }}
          />
        ))}
      </div>
      {swing && (
        <div className="life-swing-row">
          <button
            type="button"
            className="life-swing"
            onMouseEnter={() => select(swing.index)}
            onMouseLeave={() => select(null)}
            onFocus={() => select(swing.index)}
            onClick={() => select(swing.index)}
            onBlur={() => select(null)}
          >
            <ArrowDownRight size={16} aria-hidden />
            <strong>Biggest turn drop</strong>
            Turn {swing.turn.number} · {swing.seat === 'player_life' ? 'You' : 'Opponent'}{' '}
            {swing.turn.start[swing.seat]} → {swing.turn.end[swing.seat]} <b>(−{swing.drop})</b>
          </button>
          {swing.turn.number != null && swing.turn.number > 0 && replayForTurn?.(swing.turn.number)}
        </div>
      )}
      <details className="chart-data-details">
        <summary>Life totals as a table</summary>
        <table>
          <thead>
            <tr>
              <th>Turn</th>
              <th>Your life</th>
              <th>Opponent life</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point, i) => (
              <tr key={i}>
                <td>{point.turn_number ?? '—'}</td>
                <td>{point.player_life}</td>
                <td>{point.opponent_life}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
