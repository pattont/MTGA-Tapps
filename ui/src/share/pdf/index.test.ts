import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseDetail, baseShare, savedReview } from './testGames';

vi.mock('./render', () => ({ renderReportBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })) }));
vi.mock('./images', () => ({ loadReportImages: vi.fn(async () => ({ cards: {}, art: {} })) }));

import { downloadGameReport } from './index';
import { loadReportImages } from './images';
import { renderReportBlob } from './render';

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
});
