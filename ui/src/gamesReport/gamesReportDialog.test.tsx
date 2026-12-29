import { downloadGamesCsv } from './gamesReportCsv';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { AllGamesRow } from '../api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameRow, gameRows, matchHistory } from './testRows';

vi.mock('./gamesReportCsv', () => ({ downloadGamesCsv: vi.fn() }));
vi.mock('./gamesReportPdfLoader', () => ({ downloadGamesReport: vi.fn(async () => undefined) }));

import { GamesReportDialog } from './GamesReportDialog';
import { listPageCount, type GamesReportScope } from './gamesReportModel';
import { downloadGamesReport } from './gamesReportPdfLoader';

const ROWS = [gameRow(1, { started_at: '2026-03-03T10:00:00' }), gameRow(2, { started_at: '2026-04-01T22:00:00' }), gameRow(3, { started_at: '2026-03-20T12:00:00' })];
const SCOPE: GamesReportScope = { days: 30, formatLabel: 'Standard' };

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

type LoadRows = (period: { days?: number; since?: string; until?: string }, signal: AbortSignal) => Promise<AllGamesRow[]>;

describe('GamesReportDialog', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let loadRows: ReturnType<typeof vi.fn<LoadRows>>;

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    loadRows = vi.fn<LoadRows>(async () => []);
  });

  afterEach(() => {
    vi.mocked(downloadGamesCsv).mockClear();
    vi.unstubAllGlobals();
    vi.mocked(downloadGamesReport).mockReset();
  });

  async function open(rows = ROWS, scope = SCOPE) {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<GamesReportDialog rows={rows} scope={scope} loadRows={loadRows} onClose={() => undefined} returnFocus={null} />);
    });
    return view;
  }

  const group = (name: string) => screen.getByRole('group', { name });
  const pick = async (groupName: string, button: string) => {
    await act(async () => {
      fireEvent.click(within(group(groupName)).getByRole('button', { name: button }));
    });
  };

  it('exports the filtered rows even with PDF sections off and blocks stale downloads while loading', async () => {
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Summary/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Every game/ }));
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    await pick('File format', 'CSV');
    await pick('Result', 'Losses');
    const csv = () => screen.getByRole('button', { name: 'Download CSV' });
    fireEvent.click(csv());
    expect(downloadGamesCsv).toHaveBeenCalledWith([ROWS[0]], true, expect.stringContaining('losses'));
    expect(downloadGamesReport).not.toHaveBeenCalled();
    const read = deferred<AllGamesRow[]>();
    loadRows.mockReturnValueOnce(read.promise);
    await pick('Which games', 'Newest games');
    expect(csv()).toBeDisabled();
    await act(async () => { read.resolve([]); });
    expect(csv()).toBeDisabled();
    await pick('File format', 'PDF');
    expect(screen.getByRole('checkbox', { name: /^Summary/ })).not.toBeChecked();
  });

  it('says what it covers, starts on Dark with names hidden, and asks the dashboard for nothing', async () => {
    await open();
    expect(screen.getByText('3 games in view: All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('checkbox', { name: /Hide opponents' names/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Summary/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Every game/ })).toBeChecked();
    expect(screen.getByText('Saved as games-last-30-days-2026-04-01.pdf')).toBeInTheDocument();
    expect(screen.getByText('Made on this computer')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadRows).not.toHaveBeenCalled();
    expect(within(group('Which games')).getByRole('button', { name: 'By period' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group('Which games')).getByRole('button', { name: 'Newest games' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(group('Period')).getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group('Result')).getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
    // One filter or the other: the newest-N choices are not on screen with a period.
    expect(screen.queryByRole('group', { name: 'How many' })).toBeNull();
  });

  it('starts on 30 days and reads them when the page has no period', async () => {
    loadRows.mockResolvedValue(ROWS);
    await open(gameRows(40), { formatLabel: 'Standard' });
    expect(loadRows).toHaveBeenCalledTimes(1);
    expect(loadRows.mock.calls[0][0]).toEqual({ days: 30 });
    expect(within(group('Period')).getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    // Not what the table shows any more: no "in view".
    expect(screen.getByText('3 games: All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026')).toBeInTheDocument();
  });

  it('reads again for another period, and back on the page period uses the table rows', async () => {
    loadRows.mockResolvedValue(gameRows(5));
    await open();
    await pick('Period', '90 days');
    expect(loadRows.mock.calls.at(-1)![0]).toEqual({ days: 90 });
    expect(screen.getByText(/^5 games: All decks · Last 90 days · Standard/)).toBeInTheDocument();
    await pick('Period', 'All');
    expect(loadRows.mock.calls.at(-1)![0]).toEqual({});
    await pick('Period', '30 days');
    expect(loadRows).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/^3 games in view: /)).toBeInTheDocument();
  });

  it('starts on the page range and asks for both dates of From–To', async () => {
    loadRows.mockResolvedValue(ROWS);
    await open(ROWS, { since: '2026-03-01', until: '2026-04-02' });
    expect(within(group('Period')).getByRole('button', { name: 'From–To' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('From')).toHaveValue('2026-03-01');
    expect(loadRows).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-25' } });
    });
    expect(loadRows.mock.calls.at(-1)![0]).toEqual({ since: '2026-03-01', until: '2026-03-25' });
    expect(screen.getByText(/^3 games: All decks · 1 Mar – 25 Mar 2026$/)).toBeInTheDocument();
  });

  it('counts only the answer to the period on screen: a late older answer is ignored', async () => {
    const slow = deferred<AllGamesRow[]>();
    const fast = deferred<AllGamesRow[]>();
    loadRows.mockImplementationOnce(() => slow.promise).mockImplementationOnce(() => fast.promise);
    await open(ROWS, {});
    expect(screen.getByText('Reading your games…', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    await pick('Period', '7 days');
    await act(async () => fast.resolve(gameRows(2)));
    expect(screen.getByText(/^2 games: All decks · Last 7 days/)).toBeInTheDocument();
    await act(async () => slow.resolve(gameRows(9)));
    expect(screen.getByText(/^2 games: All decks · Last 7 days/)).toBeInTheDocument();
    expect(screen.queryByText(/^9 games/)).toBeNull();
    expect(loadRows.mock.calls[0][1].aborted).toBe(true);
  });

  it('shows a failed read plainly and cannot download', async () => {
    loadRows.mockRejectedValue(new Error('Games API returned 500'));
    await open(ROWS, {});
    expect(screen.getByText('Games API returned 500')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    expect(screen.getByText('These games could not be read.')).toBeInTheDocument();
  });

  it('reads every game for Newest games and keeps the newest N of all time, with no period', async () => {
    const allTime = gameRows(60);
    loadRows.mockResolvedValue(allTime);
    await open();
    await pick('Which games', 'Newest games');
    expect(loadRows.mock.calls.at(-1)![0]).toEqual({});
    expect(screen.queryByRole('group', { name: 'Period' })).toBeNull();
    expect(within(group('How many')).getByRole('button', { name: '25 games' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/^25 games: All decks · Newest 25 games · Standard · /)).toBeInTheDocument();
    expect(screen.getByText(/^Saved as games-newest-25-\d{4}-\d{2}-\d{2}\.pdf/)).toBeInTheDocument();
    await pick('How many', '10 games');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    const [rows, scope, options] = vi.mocked(downloadGamesReport).mock.calls[0];
    expect(rows).toHaveLength(10);
    expect(scope).toMatchObject({ cut: { newest: 10, of: 60 } });
    expect(scope.days).toBeUndefined();
    expect(scope.since).toBeUndefined();
    const newestFirst = [...allTime].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 10).map((row) => row.game_id);
    expect(rows.map((row) => row.game_id)).toEqual(newestFirst);
    expect(options.fileBase).toMatch(/^games-newest-10-\d{4}-\d{2}-\d{2}$/);
  });

  it('filters by result before the cut: Newest 25 with Losses is the last 25 losses', async () => {
    const allTime = gameRows(200);
    loadRows.mockResolvedValue(allTime);
    await open();
    await pick('Which games', 'Newest games');
    await pick('Result', 'Losses');
    expect(within(group('How many')).getByRole('button', { name: '25 losses' })).toHaveAttribute('aria-pressed', 'true');
    const losses = allTime.filter((row) => row.outcome === 'loss');
    expect(screen.getByText(new RegExp(`^25 games: All decks · Newest 25 losses · Standard · `))).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    const [rows, scope, options] = vi.mocked(downloadGamesReport).mock.calls[0];
    expect(rows).toHaveLength(25);
    expect(rows.every((row) => row.outcome === 'loss')).toBe(true);
    expect(scope).toMatchObject({ result: 'loss', cut: { newest: 25, of: losses.length } });
    expect(options.fileBase).toMatch(/^games-newest-25-losses-\d{4}-\d{2}-\d{2}$/);
    expect(options.fileBase).not.toMatch(/zibbleworth|all-decks/i);
  });

  it('keeps wins alone over a period, without a cut and without "in view"', async () => {
    await open(ROWS.map((row, index) => ({ ...row, outcome: index === 1 ? 'loss' : 'win' })), SCOPE);
    await pick('Result', 'Wins');
    expect(loadRows).not.toHaveBeenCalled();
    expect(screen.getByText('2 games: All decks · Last 30 days · wins only · Standard · 3 Mar – 20 Mar 2026')).toBeInTheDocument();
    expect(screen.getByText('Saved as games-last-30-days-wins-2026-03-20.pdf')).toBeInTheDocument();
    expect(screen.getByText('Made on this computer')).toBeInTheDocument();
    expect(screen.getByText(/^Play and draw, mulligans/)).toBeInTheDocument();
    await pick('Result', 'Both');
    expect(screen.getByText(/^3 games in view: /)).toBeInTheDocument();
  });

  it('keeps "in view" and names no cut when Newest N leaves nothing out of an all-time page', async () => {
    await open(ROWS, { formatLabel: 'Standard' });
    // The page shows every game: Newest games needs no read.
    await act(async () => undefined);
    loadRows.mockClear();
    await pick('Which games', 'Newest games');
    await pick('How many', '10 games');
    expect(loadRows).not.toHaveBeenCalled();
    expect(screen.getByText('3 games in view: All decks · All time · Standard · 3 Mar – 1 Apr 2026')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadGamesReport).mock.calls[0][1].cut).toBeUndefined();
  });

  it('says when no games of the chosen result are there', async () => {
    await open(ROWS.map((row) => ({ ...row, outcome: 'win' })), SCOPE);
    await pick('Result', 'Losses');
    expect(screen.getByText('No games: All decks · Last 30 days · losses only · Standard.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
  });

  it('goes back to the period chosen before after a trip to Newest games', async () => {
    loadRows.mockResolvedValue(gameRows(5));
    await open();
    await pick('Period', '90 days');
    await pick('Which games', 'Newest games');
    await pick('Which games', 'By period');
    expect(within(group('Period')).getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(loadRows.mock.calls.at(-1)![0]).toEqual({ days: 90 });
  });

  it('says a period has no games and cannot download', async () => {
    loadRows.mockResolvedValue([]);
    await open(ROWS, {});
    expect(screen.getByText('No games: All decks · Last 30 days.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
  });

  it("hides opponents' names every time it opens", async () => {
    const first = await open();
    const box = screen.getByRole('checkbox', { name: /Hide opponents' names/ });
    fireEvent.click(box);
    expect(box).not.toBeChecked();
    expect(screen.getByText("The game list gets each opponent's name")).toBeInTheDocument();
    first.unmount();
    await open();
    expect(screen.getByRole('checkbox', { name: /Hide opponents' names/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('downloads the rows in view with the choices made', async () => {
    await open(ROWS, { deck: 'Boros Mice', days: 7 });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(downloadGamesReport).toHaveBeenCalledTimes(1);
    const [rows, scope, options] = vi.mocked(downloadGamesReport).mock.calls[0];
    expect(rows).toBe(ROWS);
    expect(scope).toEqual({ deck: 'Boros Mice', days: 7 });
    expect(options).toEqual({ theme: 'dark', palette: 'standard', hideNames: true, include: { summary: true, games: true }, fileBase: 'games-boros-mice-last-7-days-2026-04-01' });

    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Hide opponents' names/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Summary/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadGamesReport).mock.calls[1][2]).toEqual({
      theme: 'light',
      palette: 'standard',
      hideNames: false,
      include: { summary: false, games: true },
      fileBase: 'games-boros-mice-last-7-days-2026-04-01',
    });
  });

  it('cannot download with nothing included', async () => {
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Summary/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Every game/ }));
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    expect(screen.getByText('Choose something to include.')).toBeInTheDocument();
  });

  it('cannot download with no games in view', async () => {
    await open([], SCOPE);
    expect(screen.getByText('No games in view. Change the filters to choose some.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    expect(screen.getByText('No games to put in a report.')).toBeInTheDocument();
  });

  it('shows a plain error line when the PDF cannot be made', async () => {
    vi.mocked(downloadGamesReport).mockRejectedValueOnce(new Error('Could not make the PDF. Please try again.'));
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not make the PDF. Please try again.');
    expect(screen.getByRole('button', { name: /Download PDF/ })).not.toBeDisabled();
  });

  it('counts the pages of the grouped list exactly, and says a Best-of-3 match reads together', async () => {
    const history = matchHistory(130);
    await open(history, { days: 30 });
    const pages = listPageCount(history, false);
    expect(screen.getByText(`One row a game, newest first, a Best-of-3 match together: ${pages} pages`)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: /^Summary/ }));
    });
    expect(screen.getByText(`One row a game, newest first, a Best-of-3 match together: ${listPageCount(history, true)} pages`)).toBeInTheDocument();
  });

  it('keeps the plain wording when the report holds no Best-of-3 game', async () => {
    const solo = matchHistory(130).filter((row) => row.best_of === 1);
    await open(solo, { days: 30 });
    expect(screen.getByText(`One row a game, newest first: ${listPageCount(solo, false)} page${listPageCount(solo, false) === 1 ? '' : 's'}`)).toBeInTheDocument();
  });

  it("starts Colors on the dashboard's palette, passes the choice and never writes the palette", async () => {
    localStorage.setItem('tapps.palette', 'colorblind');
    try {
      const first = await open(ROWS, { deck: 'Boros Mice', days: 7 });
      expect(within(group('Colors')).getByRole('button', { name: 'Colorblind' })).toHaveAttribute('aria-pressed', 'true');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadGamesReport).mock.calls[0][2]).toMatchObject({ theme: 'dark', palette: 'colorblind' });
      await pick('Colors', 'Standard');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadGamesReport).mock.calls[1][2]).toMatchObject({ palette: 'standard' });
      expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
      first.unmount();
      localStorage.removeItem('tapps.palette');
      await open();
      expect(within(group('Colors')).getByRole('button', { name: 'Standard' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      localStorage.removeItem('tapps.palette');
    }
  });
});
