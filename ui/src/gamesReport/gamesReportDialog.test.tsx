import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameRow } from './testRows';

vi.mock('./gamesReportPdfLoader', () => ({ downloadGamesReport: vi.fn(async () => undefined) }));

import { GamesReportDialog } from './GamesReportDialog';
import type { GamesReportScope } from './gamesReportModel';
import { downloadGamesReport } from './gamesReportPdfLoader';

const ROWS = [gameRow(1, { started_at: '2026-03-03T10:00:00' }), gameRow(2, { started_at: '2026-04-01T22:00:00' }), gameRow(3, { started_at: '2026-03-20T12:00:00' })];
const SCOPE: GamesReportScope = { days: 30, formatLabel: 'Standard' };

describe('GamesReportDialog', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(downloadGamesReport).mockReset();
  });

  async function open(rows = ROWS, scope = SCOPE) {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<GamesReportDialog rows={rows} scope={scope} onClose={() => undefined} returnFocus={null} />);
    });
    return view;
  }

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
