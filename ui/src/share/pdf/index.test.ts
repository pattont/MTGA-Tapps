import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseDetail, baseShare, bo3Match, savedReview } from './testGames';

vi.mock('./render', () => ({
  renderReportBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })),
  renderMatchBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })),
}));
vi.mock('./images', () => ({ loadReportImages: vi.fn(async () => ({ cards: {}, art: {} })) }));

import { downloadGameReport } from './index';
import { loadReportImages } from './images';
import { renderMatchBlob, renderReportBlob } from './render';

function respond(routes: Record<string, () => Response>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const key = Object.keys(routes).find((path) => url.startsWith(path));
    return key ? routes[key]() : new Response('missing', { status: 404 });
  });
}

describe('downloadGameReport', () => {
  let clicked: { download: string; href: string }[];

  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads the game, draws it and downloads it under the deck names', async () => {
    vi.stubGlobal(
      'fetch',
      respond({
        '/api/game/share?': () => Response.json(baseShare()),
        '/api/game?': () => Response.json(baseDetail()),
      }),
    );
    await downloadGameReport('game-a', { theme: 'light', hideOpponentName: true });
    expect(clicked).toEqual([{ download: 'izzet-spells-vs-mono-green-stompy-2026-08-12.pdf', href: 'blob:report' }]);
    // The light theme draws no backdrop, so it asks for no art.
    expect(vi.mocked(loadReportImages).mock.calls[0][0].art).toEqual([]);
  });

  it('prints the AI Coach answer the dialog hands it, and none when it hands none', async () => {
    vi.stubGlobal(
      'fetch',
      respond({
        '/api/game/share?': () => Response.json(baseShare()),
        '/api/game?': () => Response.json(baseDetail()),
      }),
    );
    await downloadGameReport('game-a', { theme: 'dark', hideOpponentName: true, review: savedReview() });
    expect(vi.mocked(renderReportBlob).mock.lastCall?.[0].review?.label).toBe('An AI opinion from the game log, gpt-6-luna, 1 Dec 2026');
    await downloadGameReport('game-a', { theme: 'dark', hideOpponentName: true });
    expect(vi.mocked(renderReportBlob).mock.lastCall?.[0].review).toBeNull();
    // The report itself asks for nothing more: the game and its share extras only.
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url).split('?')[0]);
    expect([...new Set(asked)].sort()).toEqual(['/api/game', '/api/game/share']);
  });

  it('throws a message the dialog can show when the game is unknown', async () => {
    vi.stubGlobal('fetch', respond({}));
    await expect(downloadGameReport('nope', { theme: 'dark', hideOpponentName: false })).rejects.toThrow(
      'This game is not in the tracker’s history.',
    );
  });

  it('throws a message the dialog can show when the dashboard is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(downloadGameReport('game-a', { theme: 'dark', hideOpponentName: false })).rejects.toThrow(
      'Could not reach the tracker’s dashboard to read this game.',
    );
  });

  describe('the whole match', () => {
    /** The three games of bo3Match by id; `fail` answers 500 for a game's reads. */
    function matchRoutes(fail: string | null = null) {
      const match = bo3Match(['win', 'loss', 'win']);
      const byId = new Map(match.games.map((game) => [game.detail.game.game_id, game]));
      return vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://dash');
        const game = byId.get(url.searchParams.get('id') ?? '');
        if (!game) return new Response('missing', { status: 404 });
        if (game.detail.game.game_id === fail) return new Response('broken', { status: 500 });
        return Response.json(url.pathname === '/api/game/share' ? game.share : game.detail);
      });
    }

    it('reads every game of the match and downloads one file named -match', async () => {
      const fetchMock = matchRoutes();
      vi.stubGlobal('fetch', fetchMock);
      vi.mocked(loadReportImages).mockClear();
      const other = savedReview({ game_id: 'game-3' });
      await downloadGameReport('game-2', { theme: 'dark', hideOpponentName: true, wholeMatch: true, otherReviews: { 'game-3': other } });
      expect(clicked).toEqual([{ download: 'izzet-spells-vs-mono-green-stompy-2026-08-12-match.pdf', href: 'blob:report' }]);
      const model = vi.mocked(renderMatchBlob).mock.lastCall![0];
      expect(model.games.map((game) => game.number)).toEqual([1, 2, 3]);
      expect(model.games.map((game) => Boolean(game.report.review))).toEqual([false, false, true]);
      // The game it was opened on is read once; the others once each; nothing else.
      const asked = fetchMock.mock.calls.map(([url]) => String(url));
      expect(asked.filter((url) => url.includes('game-2'))).toHaveLength(2);
      expect(asked.filter((url) => url.includes('game-1'))).toHaveLength(2);
      expect(asked.filter((url) => url.includes('game-3'))).toHaveLength(2);
      expect([...new Set(asked.map((url) => url.split('?')[0]))].sort()).toEqual(['/api/game', '/api/game/share']);
      // One image lookup for the whole file, the dark theme's art included.
      expect(vi.mocked(loadReportImages)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(loadReportImages).mock.calls[0][0]).toEqual({ cards: model.images.cards, art: model.images.art });
    });

    it('leaves out a game that cannot be read, and still downloads', async () => {
      vi.stubGlobal('fetch', matchRoutes('game-3'));
      await downloadGameReport('game-1', { theme: 'light', hideOpponentName: true, wholeMatch: true });
      expect(clicked).toHaveLength(1);
      const model = vi.mocked(renderMatchBlob).mock.lastCall![0];
      expect(model.games.map((game) => game.number)).toEqual([1, 2]);
      expect(model.summary[2].line).toBe('Game 3 · Won · details not available');
    });

    it('makes the one game’s report for a game that is not in such a match', async () => {
      vi.stubGlobal(
        'fetch',
        respond({
          '/api/game/share?': () => Response.json(baseShare()),
          '/api/game?': () => Response.json(baseDetail()),
        }),
      );
      vi.mocked(renderMatchBlob).mockClear();
      await downloadGameReport('game-a', { theme: 'light', hideOpponentName: true, wholeMatch: true });
      expect(clicked).toEqual([{ download: 'izzet-spells-vs-mono-green-stompy-2026-08-12.pdf', href: 'blob:report' }]);
      expect(renderMatchBlob).not.toHaveBeenCalled();
    });
  });
});
