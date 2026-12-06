import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameRows } from '../testRows';

vi.mock('./render', () => ({ renderGamesBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })) }));

import { downloadGamesReport } from './index';
import { renderGamesBlob } from './render';

const options = { theme: 'dark' as const, hideNames: true, include: { summary: true, games: true }, fileBase: 'games-last-30-days-2026-11-28' };

describe('downloadGamesReport', () => {
  let clicked: string[];

  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('draws the report from the rows and downloads it under its file name, asking for nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await downloadGamesReport(gameRows(12), { days: 30 }, options);
    expect(clicked).toEqual(['games-last-30-days-2026-11-28.pdf']);
    expect(fetchMock).not.toHaveBeenCalled();
    const [model] = vi.mocked(renderGamesBlob).mock.calls[0];
    expect(model.gameCount).toBe(12);
    expect(model.theme).toBe('dark');
  });

  it('says so plainly when the PDF cannot be made', async () => {
    vi.mocked(renderGamesBlob).mockRejectedValueOnce(new Error('layout'));
    await expect(downloadGamesReport(gameRows(3), {}, options)).rejects.toThrow('Could not make the PDF. Please try again.');
    expect(clicked).toEqual([]);
  });
});
