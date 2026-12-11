import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail } from '../../api';
import { baseDetail, baseShare } from '../../share/pdf/testGames';
import type { SelectedGamesReportOptions } from '../selectedGames';
import { gameRow } from '../testRows';

vi.mock('../../api', () => ({ fetchGameDetail: vi.fn(), fetchGameShare: vi.fn() }));
vi.mock('../../share/pdf/images', () => ({ loadReportImages: vi.fn(async () => ({ cards: {}, art: {} })) }));
vi.mock('./selectedRender', () => ({ renderSelectedBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })) }));

import { fetchGameDetail, fetchGameShare } from '../../api';
import { loadReportImages } from '../../share/pdf/images';
import { downloadSelectedGamesReport } from './index';
import { renderSelectedBlob } from './selectedRender';

function options(include: Partial<SelectedGamesReportOptions['include']> = {}, theme: 'light' | 'dark' = 'dark'): SelectedGamesReportOptions {
  return { theme, hideNames: true, fileBase: 'games-selected-6-2026-12-06', include: { summary: true, games: true, gamePages: true, turns: true, ...include } };
}

/** Six Bo1 games, newest first by id: g0 is the newest. */
const ROWS = Array.from({ length: 6 }, (_, index) =>
  gameRow(index, { game_id: `g${index}`, match_id: `m${index}`, best_of: 1, game_number: 1, started_at: `2026-12-0${6 - index}T10:00:00` }),
);

describe('downloadSelectedGamesReport', () => {
  let clicked: string[];
  let running: number;
  let most: number;

  beforeEach(() => {
    clicked = [];
    running = 0;
    most = 0;
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
    vi.mocked(fetchGameDetail).mockImplementation(async (gameId: string) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      if (gameId === 'g3') throw new Error('Dashboard API returned 500');
      const detail: GameDetail = baseDetail();
      detail.game = { ...detail.game, game_id: gameId };
      return detail;
    });
    vi.mocked(fetchGameShare).mockImplementation(async (gameId: string) => {
      const share = baseShare();
      return { ...share, game_id: gameId, cards: gameId === 'g1' ? { 'Only Here': { image_url: null, art_url: null, print: 'abc/1' } } : share.cards };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(fetchGameDetail).mockReset();
    vi.mocked(fetchGameShare).mockReset();
    vi.mocked(loadReportImages).mockClear();
    vi.mocked(renderSelectedBlob).mockClear();
  });

  it('reads every picked game four at a time, gives an unreadable one no pages, and looks images up once', async () => {
    await downloadSelectedGamesReport(ROWS, { picked: 6 }, options());
    expect(vi.mocked(fetchGameDetail).mock.calls.map(([id]) => id)).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5']);
    expect(most).toBe(4);
    const [model] = vi.mocked(renderSelectedBlob).mock.calls[0];
    expect(model.games.map((game) => game.gameId)).toEqual(['g0', 'g1', 'g2', 'g4', 'g5']);
    expect(model.missing).toEqual([4]);
    expect(model.list.gameCount).toBe(6);
    expect(loadReportImages).toHaveBeenCalledTimes(1);
    const [request, share] = vi.mocked(loadReportImages).mock.calls[0];
    // Dark: the hand's cards and the backdrop's art; every game's printings merged.
    expect(request.art.length).toBeGreaterThan(0);
    expect(share.cards['Only Here']).toEqual({ image_url: null, art_url: null, print: 'abc/1' });
    expect(share.cards.Opt).toBeDefined();
    expect(clicked).toEqual(['games-selected-6-2026-12-06.pdf']);
  });

  it('reads nothing without each game\'s pages, or past the limit', async () => {
    await downloadSelectedGamesReport(ROWS, { picked: 6 }, options({ gamePages: false, turns: false }));
    const many = Array.from({ length: 26 }, (_, index) => gameRow(index, { game_id: `x${index}` }));
    await downloadSelectedGamesReport(many, { picked: 26 }, options());
    expect(fetchGameDetail).not.toHaveBeenCalled();
    expect(loadReportImages).not.toHaveBeenCalled();
    expect(clicked).toHaveLength(2);
  });

  it('says so plainly when the PDF cannot be made', async () => {
    vi.mocked(renderSelectedBlob).mockRejectedValueOnce(new Error('layout'));
    await expect(downloadSelectedGamesReport(ROWS.slice(0, 1), { picked: 1 }, options({}, 'light'))).rejects.toThrow('Could not make the PDF. Please try again.');
    expect(clicked).toEqual([]);
  });
});
