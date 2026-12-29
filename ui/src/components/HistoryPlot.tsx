import { useMemo, useState, type ReactNode } from 'react';
import './historyPlot.css';

export interface Tick {
  value: number;
  label: string;
  emphasis?: boolean;
}

type Mark = { index: number; tone: 'low' | 'high' | 'latest' | 'start' };

/** One horizontal slot per observation. HTML markers stay round at every width. */
export function HistoryPlot({
  values, ticks, marks, label, describe, stepped = false, boundary = 0, endLabel,
}: {
  values: number[];
  ticks: Tick[];
  marks: Mark[];
  label: string;
  describe: (index: number) => ReactNode;
  stepped?: boolean;
  boundary?: number;
  endLabel?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const last = values.length - 1;
  const index = active === null ? null : Math.min(active, last);
  const min = ticks[0].value;
  const span = ticks[ticks.length - 1].value - min;
  const { coords, earlier, path } = useMemo(() => {
    const coords = values.map((value, i) => ({
      x: last ? 100 * i / last : 50,
      y: 100 - 100 * (value - min) / span,
    }));
    const line = (start: number, end: number) => coords.slice(start, end).map(({ x, y }, i) =>
      i && stepped ? `H${x.toFixed(3)}V${y.toFixed(3)}` : `${i ? 'L' : 'M'}${x.toFixed(3)},${y.toFixed(3)}`,
    ).join('');
    return { coords, earlier: boundary ? line(0, boundary + 1) : '', path: line(boundary, last + 1) };
  }, [values, min, span, last, stepped, boundary]);
  const position = (i: number) => ({ left: `${coords[i].x}%`, top: `${coords[i].y}%` });
  const point = index === null ? null : coords[index];

  return (
    <div className="history-plot">
      {ticks.map(({ value, label, emphasis }) => (
        <div key={value} className={emphasis ? 'history-tick emphasis' : 'history-tick'}
          style={{ top: `${100 - 100 * (value - min) / span}%` }} aria-hidden="true">
          <span>{label}</span>
        </div>
      ))}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}
        tabIndex={0} onFocus={() => setActive(last)} onBlur={() => setActive(null)}
        onMouseLeave={() => setActive(null)}
        onMouseMove={event => {
          const width = event.currentTarget.clientWidth;
          if (width) setActive(Math.max(0, Math.min(last, Math.round(last * event.nativeEvent.offsetX / width))));
        }}
        onKeyDown={event => {
          const i = index ?? last;
          switch (event.key) {
            case 'ArrowLeft': setActive(Math.max(0, i - 1)); break;
            case 'ArrowRight': setActive(Math.min(last, i + 1)); break;
            case 'Home': setActive(0); break;
            case 'End': setActive(last); break;
            case 'Escape': setActive(null); break;
            default: return;
          }
          event.preventDefault();
        }}>
        {earlier && <path className="trend-line history-earlier" d={earlier} />}
        <path className="trend-line" d={path} />
        {point && <line className="chart-hover-line" x1={point.x} x2={point.x} y1={0} y2={100} />}
      </svg>
      {marks.map(({ index, tone }) => (
        <span key={tone + index} className={`trend-point trend-point-${tone}`} style={position(index)} />
      ))}
      {endLabel && <span className="chart-axis-float-right" style={position(last)} aria-hidden="true">{endLabel}</span>}
      {index !== null && point && <>
        <span className="trend-point trend-point-hover" style={position(index)} />
        <div className="chart-tooltip" role="status" style={{
          left: `${point.x}%`, transform: `translateX(-${point.x}%)`,
          [point.y > 50 ? 'top' : 'bottom']: 0,
        }}>{describe(index)}</div>
      </>}
    </div>
  );
}
