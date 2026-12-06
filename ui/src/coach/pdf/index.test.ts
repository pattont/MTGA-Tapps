import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseDetail, baseShare } from '../../share/pdf/testGames';
import { coachBothData, coachData } from './testData';

vi.mock('./render', () => ({ renderCoachBlob: vi.fn(async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' })) }));

import { downloadCoachReport } from './index';
import { renderCoachBlob } from './render';

const options = {
  theme: 'light' as const,
  hideNames: true,
  include: { summary: true, losses: 'notes' as const, turnTables: false },
  fileBase: 'gearwright-artifacts-x-report-2026-11-23',
};

describe('downloadCoachReport', () => {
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

  it('draws the report and downloads it under its file name, asking the dashboard for nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await downloadCoachReport(coachData(), options);
    expect(clicked).toEqual(['gearwright-artifacts-x-report-2026-11-23.pdf']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads each listed loss for its turn table, names hidden', async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        asked.push(url);
        if (url.startsWith('/api/game/share?')) return Response.json(baseShare());
        if (url.includes('game-4')) return new Response('gone', { status: 404 });
        return Response.json(baseDetail());
      }),
    );
    await downloadCoachReport(coachData(), { ...options, include: { ...options.include, turnTables: true } });
    expect(asked.filter((url) => url.startsWith('/api/game?'))).toEqual(['/api/game?id=game-1', '/api/game?id=game-4']);
    // The unreadable game costs its table only.
    const tables = vi.mocked(renderCoachBlob).mock.calls.at(-1)?.[1] ?? [];
    expect(tables.map((table) => table.heading)).toEqual(['22 Nov · vs Rakdos Aggro']);
    expect(tables[0].report.opponentName).toBe('Opponent');
    expect(clicked).toHaveLength(1);
  });

  it('reads each listed win too, its table headed won or lost with both listed', async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        asked.push(url);
        if (url.startsWith('/api/game/share?')) return Response.json(baseShare());
        return Response.json(baseDetail());
      }),
    );
    await downloadCoachReport(coachBothData(), { ...options, include: { ...options.include, turnTables: true, results: 'both' } });
    expect(asked.filter((url) => url.startsWith('/api/game?'))).toEqual(['/api/game?id=game-1', '/api/game?id=win-1', '/api/game?id=game-4']);
    const tables = vi.mocked(renderCoachBlob).mock.calls.at(-1)?.[1] ?? [];
    expect(tables.map((table) => table.heading)).toEqual(['22 Nov · Lost vs Rakdos Aggro', '21 Nov · Won vs Dimir Doomsday', '19 Nov · Lost vs Boros Dwarf']);
  });
});
