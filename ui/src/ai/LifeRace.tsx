import type { AiReviewMoment } from '../api';
import type { LifePoint } from './secondOpinion';

const W = 760;
const TALL = 160;
const LEFT = 30;
const RIGHT = 14;
const TOP = 24;
const BOTTOM = 22;

/**
 * Life by turn for both players, with a numbered pin on each moment's turn
 * (the numbers of the moment cards below). Without moments (the Review page's
 * game recap) it is the two lines alone.
 */
export function LifeRace({
  points,
  onPin,
  moments = [],
  titled = true,
  height = TALL,
}: {
  points: LifePoint[];
  onPin?: (index: number) => void;
  moments?: AiReviewMoment[];
  /** False where a heading above already says "Life by turn". */
  titled?: boolean;
  /** The chart's height in its 760-wide drawing (a shorter one where space is tight). */
  height?: number;
}) {
  const H = height;
  if (points.length < 2) return null;
  const firstTurn = points[0].turn;
  const lastTurn = Math.max(points[points.length - 1].turn, ...moments.map((moment) => moment.turn));
  const span = Math.max(1, lastTurn - firstTurn);
  const top = Math.max(20, ...points.map((point) => Math.max(point.you, point.opp))) + 2;
  const bottom = Math.min(0, ...points.map((point) => Math.min(point.you, point.opp)));
  const x = (turn: number) => LEFT + ((turn - firstTurn) / span) * (W - LEFT - RIGHT);
  const y = (life: number) => TOP + (1 - (life - bottom) / Math.max(1, top - bottom)) * (H - TOP - BOTTOM);
  const line = (key: 'you' | 'opp') => points.map((point) => `${x(point.turn)},${y(point[key])}`).join(' ');
  const grid = [0, 10, 20].filter((value) => value >= bottom && value <= top);
  const step = span > 24 ? Math.ceil(span / 12) : 1;
  const ticks: number[] = [];
  for (let turn = firstTurn; turn <= lastTurn; turn += step) ticks.push(turn);
  const groups = new Map<number, number[]>();
  moments.forEach((m, i) => groups.set(m.turn, [...(groups.get(m.turn) ?? []), i]));
  return (
    <figure className="so-race">
      <figcaption className="so-race-head">
        {titled ? <b>Life by turn</b> : null}
        <span className="so-key so-key-you">You</span>
        <span className="so-key so-key-opp">Opponent</span>
        {moments.length ? <span className="so-race-note">Numbered pins are the moments below</span> : null}
      </figcaption>
      <svg
        aria-label={`Life by turn, turns ${firstTurn} to ${lastTurn}`}
        className="so-race-chart"
        role={onPin ? 'group' : 'img'}
        viewBox={`0 0 ${W} ${H}`}
      >
        {grid.map((value) => (
          <g key={value}>
            <line className="so-race-grid" x1={LEFT} x2={W - RIGHT} y1={y(value)} y2={y(value)} />
            <text className="so-race-axis" x={4} y={y(value) + 4}>
              {value}
            </text>
          </g>
        ))}
        {ticks.map((turn) => (
          <text key={turn} className="so-race-axis" textAnchor="middle" x={x(turn)} y={H - 6}>
            {turn}
          </text>
        ))}
        {moments.map((moment, index) => (
          <line
            key={`pin-line-${index}`}
            className={`so-race-pin-line so-tone-${moment.assessment}`}
            x1={x(moment.turn)}
            x2={x(moment.turn)}
            y1={TOP}
            y2={H - BOTTOM}
          />
        ))}
        <polyline className="so-race-opp" points={line('opp')} />
        <polyline className="so-race-you" points={line('you')} />
        {Array.from(groups, ([turn, indices]) => {
          const index = indices[0];
          const label = indices.map((i) => i + 1).join(', ');
          const cx = Math.max(26, Math.min(W - 26, x(turn)));
          return (
            <g
              key={turn}
              className={'so-race-pin so-tone-' + moments[index].assessment}
              role={onPin ? 'button' : undefined}
              tabIndex={onPin ? 0 : undefined}
              aria-label={'Turn ' + turn + ' · moments ' + label}
              onClick={() => onPin?.(index)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPin?.(index);
                }
              }}
            >
              <rect x={cx - 12} y={1} width={24} height={24} fill="transparent" />
              <circle cx={cx} cy={TOP - 10} r={10} />
              <text textAnchor="middle" x={cx} y={TOP - 6.5}>
                {indices.length === 1 ? index + 1 : indices.length + '×'}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
