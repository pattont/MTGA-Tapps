import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AllGamesRow } from '../api';
import { gameRow } from '../gamesReport/testRows';
import { loss, reviewData, win, winData } from './reviewFixture';
import { ReviewPage } from './ReviewPage';
import { clearSelection, readSelection, writeSelection } from './reviewSelection';
import { GONE_TEXT } from './ReviewSelectionBar';

// The report dialog itself is the games report's (tested there): here it shows the rows it was given.
vi.mock('../gamesReport/SelectedGamesReportDialog', () => ({
  SelectedGamesReportDialog: ({ rows, onClose }: { rows: AllGamesRow[]; onClose: () => void }) => (
    <div aria-label="Games Report" role="dialog">
      <ul>
        {rows.map((row) => (
          <li key={row.game_id}>{row.game_id}</li>
        ))}
      </ul>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

const LOSSES = () =>
  reviewData([loss('a1', { opponent_deck: 'Boros Convoke' }), loss('a2', { opponent_deck: 'Dimir Control', started_at: '2026-11-30T20:00:00' })]);
const WINS = () => winData([win('w1', { opponent_deck: 'Mono-Red Aggro', worth_a_look: ['low_life'], player_life: 3 })]);

/** Every game in the history: the review's games among others. */
const HISTORY = () => [
  gameRow(1, { game_id: 'a1' }),
  gameRow(2, { game_id: 'a2' }),
  gameRow(3, { game_id: 'w1' }),
  gameRow(4, { game_id: 'other' }),
];

function stub(games: () => Response | Promise<Response> = () => json({ games: HISTORY(), total: 4 })) {
  const gets: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url);
      gets.push(path);
      if (path.startsWith('/api/games')) return games();
      if (path.startsWith('/api/review')) return json(path.includes('result=win') ? WINS() : LOSSES());
      return json({}, 404);
    }),
  );
  return { gets };
}

function checkbox(name: RegExp) {
  return screen.getByRole('checkbox', { name });
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  clearSelection();
});

afterEach(() => {
  clearSelection();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('selecting games for a report', () => {
  it('shows nothing until a game is ticked, then the count, Clear all and Games Report', async () => {
    stub();
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    const box = await screen.findByRole('checkbox', { name: /^Select this game for a report: Boros Convoke, / });
    expect(screen.queryByRole('toolbar', { name: 'Selected games' })).toBeNull();
    expect(box).not.toBeChecked();

    await user.click(box);
    const bar = screen.getByRole('toolbar', { name: 'Selected games' });
    expect(within(bar).getByText('1 selected')).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Clear all' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Games Report' })).toHaveClass('deck-report-button');
    expect(box).toBeChecked();
    expect(screen.getByRole('article', { name: 'Boros Convoke' })).toHaveClass('review-card-selected');
    expect(document.querySelector('.review-filters-row')).toHaveClass('review-filters-sticky');

    // Space on the focused box ticks it too.
    checkbox(/: Dimir Control, /).focus();
    await user.keyboard(' ');
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    expect(readSelection()).toEqual(['a1', 'a2']);
  });

  it('keeps the selection on another page of the review: losses and wins together', async () => {
    stub();
    const user = userEvent.setup();
    const first = render(<ReviewPage route={{ days: 30 }} />);
    await user.click(await screen.findByRole('checkbox', { name: /: Boros Convoke, / }));
    first.unmount();

    render(<ReviewPage route={{ days: 30, wins: true }} />);
    const winBox = await screen.findByRole('checkbox', { name: /: Mono-Red Aggro, / });
    const bar = screen.getByRole('toolbar', { name: 'Selected games' });
    expect(within(bar).getByText('1 selected')).toBeInTheDocument();
    await user.click(winBox);
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    expect(readSelection()).toEqual(['a1', 'w1']);
  });

  it('Clear all empties it and the bar goes', async () => {
    writeSelection(['a1', 'w1']);
    stub();
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    const box = await screen.findByRole('checkbox', { name: /: Boros Convoke, / });
    expect(box).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('toolbar', { name: 'Selected games' })).toBeNull();
    expect(box).not.toBeChecked();
    expect(readSelection()).toEqual([]);
    expect(document.querySelector('.review-filters-row')).not.toHaveClass('review-filters-sticky');
  });

  it('Games Report reads every game and opens the report with exactly the ticked ones', async () => {
    writeSelection(['w1', 'a1']);
    const { gets } = stub();
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    await screen.findByRole('checkbox', { name: /: Boros Convoke, / });
    const button = screen.getByRole('button', { name: 'Games Report' });
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Games Report' });
    expect(gets).toContain('/api/games');
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['a1', 'w1']);
    expect(button).not.toHaveAttribute('aria-busy', 'true');

    // The selection stays after the report, for another one.
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Games Report' })).toBeNull();
    expect(readSelection()).toEqual(['w1', 'a1']);
  });

  it('is busy while it reads, and drops games no longer in the history', async () => {
    writeSelection(['a1', 'gone']);
    let answer: (response: Response) => void = () => {};
    stub(() => new Promise<Response>((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    await screen.findByRole('checkbox', { name: /: Boros Convoke, / });
    const button = screen.getByRole('button', { name: 'Games Report' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
    answer(json({ games: HISTORY(), total: 4 }));
    const dialog = await screen.findByRole('dialog', { name: 'Games Report' });
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['a1']);
    expect(readSelection()).toEqual(['a1']);
  });

  it('says so in one line when the games cannot be read', async () => {
    writeSelection(['a1']);
    stub(() => json({ error: 'boom' }, 500));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    await screen.findByRole('checkbox', { name: /: Boros Convoke, / });
    await user.click(screen.getByRole('button', { name: 'Games Report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your games could not be read. Games API returned 500. Try again.');
    expect(screen.queryByRole('dialog', { name: 'Games Report' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Games Report' })).toBeEnabled();
    expect(readSelection()).toEqual(['a1']);
  });

  it('clears the selection when none of its games are left', async () => {
    writeSelection(['gone-1', 'gone-2']);
    stub();
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30 }} />);
    await screen.findByRole('checkbox', { name: /: Boros Convoke, / });
    await user.click(screen.getByRole('button', { name: 'Games Report' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(GONE_TEXT));
    expect(readSelection()).toEqual([]);
    expect(screen.queryByRole('toolbar', { name: 'Selected games' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Games Report' })).toBeNull();
  });
});
