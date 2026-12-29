import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LifePoint } from '../api';
import { LifeChart } from './LifeChart';

const points: LifePoint[] = [
  { turn_number: 1, player_life: 20, opponent_life: 20 },
  { turn_number: 2, player_life: 18, opponent_life: 15 },
  { turn_number: 3, player_life: 12, opponent_life: 8 },
];

describe('LifeChart', () => {
  it('shows the empty state with fewer than two points', () => {
    render(<LifeChart points={[points[0]]} />);

    expect(screen.getByText('Not enough life-total data for this game yet.')).toBeInTheDocument();
  });

  it('exposes the svg to screen readers with a data summary', () => {
    const { container } = render(<LifeChart points={points} />);

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).not.toHaveAttribute('aria-hidden');
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', 'Life totals over 3 recorded points, final 12 versus 8');
  });

  it('differentiates the opponent line with a dash pattern', () => {
    const { container } = render(<LifeChart points={points} />);

    expect(container.querySelector('.life-line-opponent')).toHaveAttribute('stroke-dasharray', '5 3');
    expect(container.querySelector('.life-line-player')).not.toHaveAttribute('stroke-dasharray');
  });

  it('renders legend color swatches for both series', () => {
    const { container } = render(<LifeChart points={points} />);

    expect(container.querySelector('.life-legend-swatch-player')).not.toBeNull();
    expect(container.querySelector('.life-legend-swatch-opponent')).not.toBeNull();
  });

  it('renders min and max life axis labels', () => {
    const { container } = render(<LifeChart points={points} />);

    // HTML floats, not SVG <text>: SVG text distorts under preserveAspectRatio="none".
    const labels = Array.from(container.querySelectorAll('.life-axis-label')).map((node) => node.textContent);
    expect(labels).toEqual(['20', '15', '10', '5', '0']);
  });

  it('renders a data table fallback inside a collapsed details element', () => {
    const { container } = render(<LifeChart points={points} />);

    const details = container.querySelector('details.chart-data-details');
    expect(details).not.toBeNull();
    expect(screen.getByText('Life totals as a table')).toBeInTheDocument();
    expect(details?.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(details?.textContent).toContain('Opponent life');
  });

  it('previews the end of a turn on hover and restores final totals on leave', () => {
    const { container } = render(<LifeChart points={points} />);
    const turn = screen.getByRole('button', { name: /Turn 2,/ });
    const legend = container.querySelector('.life-legend');
    fireEvent.mouseEnter(turn);
    expect(legend).toHaveTextContent('You 18Opponent 15End of turn 2');
    fireEvent.mouseLeave(turn);
    expect(legend).toHaveTextContent('You 12Opponent 8Final');
  });

  it('uses a single tab stop and supports arrow keys, Home, End and Escape', () => {
    const { container } = render(<LifeChart points={points} />);
    const [first, second, last] = screen.getAllByRole('button', { name: /^Turn / });
    expect(container.querySelectorAll('.life-turn[tabindex="0"]')).toHaveLength(1);
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'End' });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Home' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.getByText('Final')).toBeInTheDocument();
  });

  it('keeps intra-turn changes, ties the biggest drop to net loss and includes negative totals', () => {
    const { container } = render(
      <LifeChart
        points={[
          points[0],
          points[1],
          points[1],
          { turn_number: 2, player_life: 17, opponent_life: 22 },
          { turn_number: 3, player_life: 16, opponent_life: -2 },
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: /Biggest turn drop/ })).toHaveTextContent(
      'Turn 3 · Opponent 22 → -2 (−24)',
    );
    expect(container.querySelector('.life-line-opponent')?.getAttribute('d')?.match(/ V/g)).toHaveLength(3);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(screen.getByText('-5')).toBeInTheDocument();
    expect(Array.from(container.querySelectorAll('.life-axis-tick'), (tick) => tick.textContent)).toEqual([
      'T1',
      'T2',
      'T3',
    ]);
  });

  it('bounds the grid for very high life and skips unlabeled turns for drops', () => {
    const { container } = render(
      <LifeChart points={[points[0], { turn_number: null, player_life: 100000, opponent_life: 1 }]} />,
    );
    expect(container.querySelectorAll('.life-axis-label').length).toBeLessThanOrEqual(11);
    expect(screen.queryByText('Biggest turn drop')).toBeNull();
    expect(container.textContent).not.toContain('null');
  });
});
