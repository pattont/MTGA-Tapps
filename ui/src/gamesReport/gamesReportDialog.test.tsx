import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { AllGamesRow } from '../api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameRow, gameRows } from './testRows';

vi.mock('./gamesReportPdfLoader', () => ({ downloadGamesReport: vi.fn(async () => undefined) }));

import { GamesReportDialog } from './GamesReportDialog';
import type { GamesReportScope } from './gamesReportModel';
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

  it('says what it covers, starts on Dark with names hidden, and asks the dashboard for nothing', async () => {
    await open();
    expect(screen.getByText('3 games in view: All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('checkbox', { name: /Hide opponents' names/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Summary/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Every game/ })).toBeChecked();
    expect(screen.getByText('Saved as all-decks-games-2026-04-01.pdf · made on this computer')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadRows).not.toHaveBeenCalled();
    expect(within(group('Period')).getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group('Games')).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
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

  it('keeps the newest N games of the period and says so', async () => {
    const period = gameRows(60);
    loadRows.mockResolvedValue(period);
    await open(ROWS, {});
    await pick('Games', 'Newest 25');
    expect(screen.getByText(/^25 games: All decks · Last 30 days · newest 25 of 60 · /)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    const [rows, scope] = vi.mocked(downloadGamesReport).mock.calls[0];
    expect(rows).toHaveLength(25);
    expect(scope).toMatchObject({ days: 30, cut: { newest: 25, of: 60 } });
    const newestFirst = [...period].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 25).map((row) => row.game_id);
    expect(rows.map((row) => row.game_id)).toEqual(newestFirst);
  });

  it('keeps "in view" and names no cut when Newest N leaves nothing out', async () => {
    await open();
    await pick('Games', 'Newest 10');
    expect(screen.getByText('3 games in view: All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadGamesReport).mock.calls[0][1].cut).toBeUndefined();
  });

  it('drops "in view" when a cut on the page period leaves games out', async () => {
    await open(gameRows(40), SCOPE);
    await pick('Games', 'Newest 10');
    expect(screen.getByText(/^10 games: All decks · Last 30 days · Standard · newest 10 of 40 · /)).toBeInTheDocument();
    expect(loadRows).not.toHaveBeenCalled();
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
    expect(options).toEqual({ theme: 'dark', hideNames: true, include: { summary: true, games: true }, fileBase: 'boros-mice-games-2026-04-01' });

    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Hide opponents' names/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Summary/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadGamesReport).mock.calls[1][2]).toEqual({
      theme: 'light',
      hideNames: false,
      include: { summary: false, games: true },
      fileBase: 'boros-mice-games-2026-04-01',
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
});
