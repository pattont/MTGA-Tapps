import { downloadGamesCsv } from './gamesReportCsv';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiGameReviews, AllGamesRow } from '../api';
import { savedReview } from '../share/pdf/testGames';
import { gameRow } from './testRows';

vi.mock('./gamesReportCsv', () => ({ downloadGamesCsv: vi.fn() }));
vi.mock('./gamesReportPdfLoader', () => ({ downloadSelectedGamesReport: vi.fn(async () => undefined), downloadGamesReport: vi.fn(async () => undefined) }));
vi.mock('../ai/aiApi', () => ({ fetchGameReviews: vi.fn() }));

import { fetchGameReviews } from '../ai/aiApi';
import { downloadSelectedGamesReport } from './gamesReportPdfLoader';
import { SELECTED_DETAIL_MAX, SelectedGamesReportDialog } from './SelectedGamesReportDialog';

/** Four picked losses and a win of one deck, over two months. */
const ROWS: AllGamesRow[] = [
  gameRow(1, { game_id: 'a', match_id: 'ma', best_of: 1, game_number: 1, deck_name: 'Boros Mice', outcome: 'loss', started_at: '2026-10-12T10:00:00' }),
  gameRow(2, { game_id: 'b', match_id: 'mb', best_of: 1, game_number: 1, deck_name: 'Boros Mice', outcome: 'loss', started_at: '2026-11-02T10:00:00' }),
  gameRow(3, { game_id: 'c', match_id: 'mc', best_of: 1, game_number: 1, deck_name: 'Boros Mice', outcome: 'win', started_at: '2026-11-20T10:00:00' }),
  gameRow(4, { game_id: 'd', match_id: 'md', best_of: 1, game_number: 1, deck_name: 'Boros Mice', outcome: 'loss', started_at: '2026-12-01T10:00:00' }),
];

const NONE: AiGameReviews = { ready: true, reviews: [], images: {} } as unknown as AiGameReviews;

describe('SelectedGamesReportDialog', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    vi.mocked(fetchGameReviews).mockResolvedValue(NONE);
  });

  afterEach(() => {
    vi.mocked(downloadGamesCsv).mockClear();
    vi.mocked(downloadSelectedGamesReport).mockReset();
    vi.mocked(fetchGameReviews).mockReset();
    localStorage.removeItem('tapps.palette');
  });

  async function open(rows = ROWS) {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<SelectedGamesReportDialog rows={rows} onClose={() => undefined} returnFocus={null} />);
    });
    return view;
  }

  const check = (name: RegExp) => screen.getByRole('checkbox', { name });
  const click = async (element: HTMLElement) => {
    await act(async () => {
      fireEvent.click(element);
    });
  };

  it('exports just the picked games with the shared privacy choice and no PDF options', async () => {
    await open();
    await click(check(/Hide opponents' names/));
    await click(screen.getByRole('button', { name: 'CSV' }));
    expect(screen.queryByText('Include')).toBeNull();
    expect(screen.queryByText('Look')).toBeNull();
    expect(screen.getByText('Saved as games-boros-mice-selected-4-2026-12-01.csv')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(downloadGamesCsv).toHaveBeenCalledWith(ROWS, false, 'games-boros-mice-selected-4-2026-12-01');
    expect(downloadSelectedGamesReport).not.toHaveBeenCalled();
    await click(screen.getByRole('button', { name: 'PDF' }));
    expect(check(/Hide opponents' names/)).not.toBeChecked();
  });

  it('says what is in it, offers no period or result, and starts with everything included', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: 'Games Report' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('4 selected games: 3 losses, 1 win · 12 Oct – 1 Dec 2026');
    expect(screen.queryByRole('group', { name: 'Which games' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Result' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Period' })).toBeNull();
    expect(check(/^Summary/)).toBeChecked();
    expect(check(/^Every game/)).toBeChecked();
    expect(check(/^Every game/)).toHaveAccessibleName(/One row a game, newest first: 1 page$/);
    expect(check(/^Each game's own pages/)).toBeChecked();
    expect(check(/^Turn by turn/)).toBeChecked();
    // No saved answer among the picked games: the option is not offered.
    expect(screen.queryByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeNull();
    expect(check(/Hide opponents' names/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Standard' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Saved as games-boros-mice-selected-4-2026-12-01.pdf')).toBeInTheDocument();
    expect(screen.getByText('Made on this computer')).toBeInTheDocument();
    // Every picked game's saved answer was asked for, the list's order.
    expect(vi.mocked(fetchGameReviews).mock.calls.map(([id]) => id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('nests Turn by turn under each game\'s own pages, only while it is ticked', async () => {
    await open();
    const turns = check(/^Turn by turn/);
    expect(turns.closest('.coach-nested')).not.toBeNull();
    await click(check(/^Each game's own pages/));
    expect(screen.queryByRole('checkbox', { name: /^Turn by turn/ })).toBeNull();
    await click(check(/^Each game's own pages/));
    expect(check(/^Turn by turn/)).toBeChecked();
    // Nothing ticked: nothing to download.
    await click(check(/^Summary/));
    await click(check(/^Every game/));
    await click(check(/^Each game's own pages/));
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    expect(screen.getByText('Choose something to include.')).toBeInTheDocument();
  });

  it('offers each game\'s own pages for up to 25 games, and reads no answers past that', async () => {
    const many = Array.from({ length: 31 }, (_, index) => gameRow(index, { game_id: `g${index}` }));
    await open(many);
    expect(SELECTED_DETAIL_MAX).toBe(25);
    const pages = check(/^Each game's own pages/);
    expect(pages).not.toBeChecked();
    expect(pages).toBeDisabled();
    expect(screen.getByText('Offered for up to 25 games; 31 are selected.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /^Turn by turn/ })).toBeNull();
    expect(fetchGameReviews).not.toHaveBeenCalled();
    await click(screen.getByRole('button', { name: 'Download PDF' }));
    const [, , options] = vi.mocked(downloadSelectedGamesReport).mock.calls[0];
    expect(options.include).toEqual({ summary: true, games: true, gamePages: false, turns: false });
    expect(options.reviews).toBeUndefined();
  });

  it('offers the saved AI Coach answers when a picked game has one, and passes them with every choice', async () => {
    localStorage.setItem('tapps.palette', 'colorblind');
    vi.mocked(fetchGameReviews).mockImplementation(async (gameId: string) =>
      gameId === 'b' ? ({ ready: true, reviews: [savedReview({ game_id: 'b' })], images: {} } as unknown as AiGameReviews) : NONE,
    );
    await open();
    const answers = check(/^Saved AI Coach answers/);
    expect(answers).toBeChecked();
    expect(answers).toHaveAccessibleName(/Saved for 1 of the 4 games/);
    expect(answers.closest('.coach-nested')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Colorblind' })).toHaveAttribute('aria-pressed', 'true');
    await click(screen.getByRole('button', { name: 'Light' }));
    await click(screen.getByRole('button', { name: 'Download PDF' }));
    const [rows, scope, options] = vi.mocked(downloadSelectedGamesReport).mock.calls[0];
    expect(rows).toBe(ROWS);
    expect(scope).toEqual({ picked: 4, deck: 'Boros Mice' });
    expect(options).toMatchObject({
      theme: 'light',
      palette: 'colorblind',
      hideNames: true,
      include: { summary: true, games: true, gamePages: true, turns: true },
      fileBase: 'games-boros-mice-selected-4-2026-12-01',
    });
    expect(Object.keys(options.reviews ?? {})).toEqual(['b']);
    // Unticked: no answers go to the report; names shown when unticked too.
    await click(answers);
    await click(check(/Hide opponents' names/));
    await click(screen.getByRole('button', { name: 'Download PDF' }));
    const [, , second] = vi.mocked(downloadSelectedGamesReport).mock.calls[1];
    expect(second.reviews).toBeUndefined();
    expect(second.hideNames).toBe(false);
    expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
  });

  it('waits for the answers when Download is clicked before they are read', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(fetchGameReviews).mockImplementation(async (gameId: string) => {
      await held;
      return gameId === 'a' ? ({ ready: true, reviews: [savedReview({ game_id: 'a' })], images: {} } as unknown as AiGameReviews) : NONE;
    });
    await open();
    await click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(downloadSelectedGamesReport).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    const [, , options] = vi.mocked(downloadSelectedGamesReport).mock.calls[0];
    expect(Object.keys(options.reviews ?? {})).toEqual(['a']);
  });

  it('treats a refused read (AI off) as no answers, and shows a failed download plainly', async () => {
    vi.mocked(fetchGameReviews).mockRejectedValue(new Error('403'));
    vi.mocked(downloadSelectedGamesReport).mockRejectedValueOnce(new Error('Could not make the PDF. Please try again.'));
    await open();
    expect(screen.queryByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeNull();
    await click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(within(screen.getByRole('alert')).getByText('Could not make the PDF. Please try again.')).toBeInTheDocument();
    expect(vi.mocked(downloadSelectedGamesReport).mock.calls[0][2].reviews).toBeUndefined();
  });

  it('says one game in the singular, and words names shown with each game\'s pages', async () => {
    await open(ROWS.slice(3));
    expect(screen.getByRole('status')).toHaveTextContent('1 selected game: a loss · 1 Dec 2026');
    await click(check(/Hide opponents' names/));
    expect(screen.getByText("The game list and each game's pages show each opponent's name")).toBeInTheDocument();
  });
});
