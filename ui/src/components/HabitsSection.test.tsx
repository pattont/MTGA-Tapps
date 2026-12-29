import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { curveScale, highlights, rate, total } from '../habits';
import { HabitsSection } from './HabitsSection';

const sunday = { label: 'Sunday', weekday: 0, games: 6, wins: 3, losses: 2, win_rate: 60 };
const monday = { label: 'Monday', weekday: 1, games: 10, wins: 4, losses: 6, win_rate: 40 };
const schedule = {
  by_weekday: [sunday, monday],
  by_time_of_day: [
    { ...sunday, label: 'Morning (5am–noon)', bucket: 0 },
    { ...monday, label: 'Evening (5pm–10pm)', bucket: 2 },
  ],
};
const fatigue = [
  { ...sunday, label: 'Games 1–4', bucket: 0 },
  { ...monday, label: 'Games 5–9', bucket: 1 },
];
const props = { schedule, fatigue, filters: { deck: 'Red & Blue', days: 7 } };
const url = '/api/habits?deck=Red+%26+Blue&days=7';
const data = {
  cells: schedule.by_time_of_day,
  playing: [{ games: 16, wins: 7, losses: 8, bucket: 0 }],
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Habits & Schedule', () => {
  it('weights by decisions and compares later groups only with an eligible baseline', () => {
    expect(rate(total(schedule.by_weekday))).toBeCloseTo(46.667, 2);
    const tiny = { ...sunday, weekday: 5, games: 2, wins: 2, losses: 0 };
    const result = highlights([...schedule.by_weekday, tiny], schedule.by_time_of_day, fatigue);
    expect(result.best).toBe(sunday);
    expect(result.busiest?.bucket).toBe(2);
    expect(result.dip?.points).toBe(20);
    expect(highlights([tiny, sunday], [], [{ ...tiny, bucket: 0 }, fatigue[1]])).toEqual({
      best: null, busiest: null, dip: null,
    });
    expect(highlights([], [], [fatigue[1], { ...sunday, bucket: 2 }]).dip).toBeNull();
    expect(highlights([], [], [{ ...monday, bucket: 0 }, { ...sunday, bucket: 1 }]).dip).toBeNull();
    expect(curveScale([{ ...tiny, bucket: 2 }]).y(100)).toBe(0);
    expect(rate({ wins: 0, losses: 0, games: 1 })).toBeNull();
  });

  it('remembers all three original tables and skips the chart read on return', async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn(async () => Response.json(data));
    vi.stubGlobal('fetch', fetcher);
    const view = render(<HabitsSection {...props} />);
    expect(await screen.findByText('Biggest dip')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Charts' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Tables' }));
    view.unmount();
    fetcher.mockClear();
    render(<HabitsSection {...props} />);
    expect(screen.getAllByRole('table')).toHaveLength(3);
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Charts' }));
    expect(await screen.findByRole('button', { name: 'Time Playing' })).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(url, expect.anything());
  });

  it('switches measures and opens only the selected games with the Overview filters', async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn(async (path: string) => Response.json(path === url ? data : {
      games: [{ game_id: 'g1', started_at: '2026-12-20T05:00:00', deck_name: 'Red & Blue', outcome: 'win' }],
    }));
    vi.stubGlobal('fetch', fetcher);
    render(<HabitsSection {...props} />);
    const morning = await screen.findByRole('button', { name: /Sunday Morning/ });
    const day = screen.getByRole('group', { name: /^Sunday,/ });
    expect(day.parentElement).toBe(morning.parentElement);
    expect(screen.queryByText('Sun')).toBeNull();
    expect(morning.querySelector('b')).toHaveTextContent('60%');
    expect(morning).toHaveAccessibleName(/3–2 in 6 games/);
    expect(morning.querySelector('.habit-tip')).toHaveTextContent('3–2 in 6 games');
    await user.click(screen.getByRole('button', { name: 'Games Played' }));
    expect(morning.querySelector('b')).toHaveTextContent('6');
    expect(morning).toHaveAccessibleName(/37.5% of all games/);
    expect(day).toHaveAccessibleName(/60% wins/);
    await user.click(morning);
    const dialog = screen.getByRole('dialog', { name: 'Sunday · Morning' });
    expect(await within(dialog).findByRole('link')).toHaveAttribute('href', expect.stringContaining('#/game/g1'));
    expect(fetcher).toHaveBeenLastCalledWith(url + '&weekday=0&bucket=0', expect.anything());
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    expect(morning).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Time Playing' }));
    expect(screen.getByRole('group', { name: /0–29 min, 46.7%/ })).toBeInTheDocument();
  });

  it('keeps the snapshot usable after a failed read and ignores late results for other filters', async () => {
    const user = userEvent.setup();
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ cells: [data.cells[1]], playing: [] })));
    const view = render(<HabitsSection {...props} />);
    view.rerender(<HabitsSection {...props} filters={{ days: 30 }} />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByRole('group', { name: /^Sunday, 60% wins/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Games Into the Day' })).toBeInTheDocument();
    await user.click(retry);
    expect(await screen.findByRole('button', { name: /Monday Evening/ })).toBeInTheDocument();
    finish(Response.json(data));
    await pending;
    expect(screen.queryByRole('button', { name: /Sunday Morning/ })).toBeNull();
  });
});
