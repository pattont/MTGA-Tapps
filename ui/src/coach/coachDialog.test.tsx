import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoachReportData } from './coachApi';
import { coachBothData, coachData } from './pdf/testData';

vi.mock('./coachPdfLoader', () => ({ downloadCoachReport: vi.fn(async () => undefined) }));

import { CoachReportDialog } from './CoachReportDialog';
import { downloadCoachReport } from './coachPdfLoader';

const DECK = 'Gearwright Artifacts (X)';

describe('CoachReportDialog', () => {
  let asked: string[];

  beforeEach(() => {
    asked = [];
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json(coachData());
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(downloadCoachReport).mockClear();
  });

  /** The endpoint: the losses' payload, or the wins and losses one when `results` is asked for. */
  function answerWith(extra: Partial<CoachReportData> = {}) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        asked.push(url);
        return Response.json(url.includes('results=') ? coachBothData(extra) : coachData(extra));
      }),
    );
  }

  async function open(onClose: () => void = () => undefined) {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<CoachReportDialog decks={[DECK, 'Temur Battlecrier', 'Orzhov Tokens']} start={{ deck: DECK }} onClose={onClose} returnFocus={null} />);
    });
    await screen.findByText(/Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 19 losses/);
    return view;
  }

  it("hides opponents' names every time it opens", async () => {
    const first = await open();
    const box = screen.getByRole('checkbox', { name: /Hide opponents' names/ });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(box).not.toBeChecked();
    await waitFor(() => expect(asked.at(-1)).toContain('hide_names=0'));
    first.unmount();
    await open();
    expect(screen.getByRole('checkbox', { name: /Hide opponents' names/ })).toBeChecked();
    expect(asked.at(-1)).toContain('hide_names=1');
  });

  it('downloads with names hidden by default, under the deck and the last day', async () => {
    await open();
    // A page with no period chosen starts on the last 30 days, in the dark look.
    expect(asked[0]).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1');
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Saved as gearwright-artifacts-x-report-2026-11-23.pdf · made on this computer')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(downloadCoachReport).toHaveBeenCalledTimes(1);
    const [data, options] = vi.mocked(downloadCoachReport).mock.calls[0];
    expect(data.games).toBe(46);
    expect(options).toMatchObject({
      theme: 'dark',
      hideNames: true,
      nickname: null,
      include: { summary: true, losses: 'all', turnTables: false },
      fileBase: 'gearwright-artifacts-x-report-2026-11-23',
    });
  });

  it('passes the choices: only noted losses, turn tables, a nickname and the light look', async () => {
    await open();
    expect(screen.getByText('All 19, or only the 2 with notes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Only those with notes' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /turn-by-turn table/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your name in the report' }), { target: { value: 'Coach Pip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
      theme: 'light',
      nickname: 'Coach Pip',
      include: { summary: true, losses: 'notes', turnTables: true },
    });
  });

  it('asks again for another period and for every deck', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(asked.at(-1)).toContain('days=7'));
    fireEvent.click(screen.getByRole('button', { name: `Deck: ${DECK}` }));
    fireEvent.click(screen.getByRole('option', { name: 'All decks' }));
    await waitFor(() => expect(asked.at(-1)).toBe('/api/coach-report?days=7&hide_names=1'));
    expect(screen.getByRole('button', { name: 'Deck: All decks' })).toBeInTheDocument();
  });

  it('cannot download with nothing to include or no games', async () => {
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /Summary and matchups/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Losses, with your notes/ }));
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    expect(screen.getByText('Choose something to include.')).toBeInTheDocument();
  });

  it('says nothing about AI while no AI Coach answer is saved (or Game review is off)', async () => {
    const { container } = await open();
    expect(container.ownerDocument.body.textContent).not.toMatch(/\bAI\b/);
    expect(screen.queryByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeNull();
  });

  it("offers the deck's losses review on its own", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json(coachData({ losses_review_available: 1 }));
      }),
    );
    await open();
    expect(screen.getByRole('checkbox', { name: /Saved AI Coach answers/ })).not.toBeChecked();
    expect(screen.getByText(/Your losses review\. Marked as an AI opinion in the report/)).toBeInTheDocument();
  });

  it('offers the saved AI Coach answers when there are some, and asks for them when ticked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json(coachData({ reviews_available: 2 }));
      }),
    );
    await open();
    const box = screen.getByRole('checkbox', { name: /Saved AI Coach answers/ });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/2 losses have one/)).toBeInTheDocument();
    expect(asked.at(-1)).not.toContain('reviews=1');
    fireEvent.click(box);
    await waitFor(() => expect(asked.at(-1)).toContain('reviews=1'));
    await screen.findByText(/Every game with this deck/);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
      include: { reviews: true },
    });
  });

  describe('deck picker', () => {
    it('opens on a search box over the decks, All decks first, and Enter takes the first match', async () => {
      await open();
      const trigger = screen.getByRole('button', { name: `Deck: ${DECK}` });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(trigger);
      const search = screen.getByRole('searchbox', { name: 'Search decks' });
      expect(search).toHaveFocus();
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['All decks', DECK, 'Temur Battlecrier', 'Orzhov Tokens']);
      fireEvent.change(search, { target: { value: 'temur' } });
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['All decks', 'Temur Battlecrier']);
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(screen.queryByRole('searchbox')).toBeNull();
      await waitFor(() => expect(asked.at(-1)).toBe('/api/coach-report?deck=Temur+Battlecrier&days=30&hide_names=1'));
      expect(screen.getByRole('button', { name: 'Deck: Temur Battlecrier' })).toHaveFocus();
    });

    it('moves through the list with the arrow keys', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: `Deck: ${DECK}` }));
      const search = screen.getByRole('searchbox', { name: 'Search decks' });
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      expect(screen.getByRole('option', { name: 'All decks' })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      expect(screen.getByRole('option', { name: DECK })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'End' });
      expect(screen.getByRole('option', { name: 'Orzhov Tokens' })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Home' });
      expect(screen.getByRole('option', { name: 'All decks' })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
      expect(search).toHaveFocus();
    });

    it('closes the list with Esc and leaves the dialog open', async () => {
      const onClose = vi.fn();
      await open(onClose);
      const trigger = screen.getByRole('button', { name: `Deck: ${DECK}` });
      fireEvent.click(trigger);
      const search = screen.getByRole('searchbox', { name: 'Search decks' });
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => {
        search.dispatchEvent(escape);
      });
      // Kept from the dialog: a native dialog would take it as Close.
      expect(escape.defaultPrevented).toBe(true);
      expect(screen.queryByRole('searchbox')).toBeNull();
      expect(trigger).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
      // The dialog's own Esc (its cancel event) closes only the list while the list is open...
      fireEvent.click(trigger);
      const dialog = trigger.closest('dialog')!;
      act(() => {
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      });
      expect(screen.queryByRole('searchbox')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      // ...and the dialog once it is closed.
      act(() => {
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('floats the list so the dialog body cannot clip it', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: `Deck: ${DECK}` }));
      const popup = screen.getByRole('searchbox', { name: 'Search decks' }).parentElement!;
      expect(popup).toHaveClass('deck-select-popup-floating');
      expect(popup.style.top).toBe('4px');
      expect(popup.style.getPropertyValue('--deck-select-list-max')).toMatch(/^\d+px$/);
    });
  });

  describe('losses, wins or both', () => {
    it('lists the losses by default, asked for as before', async () => {
      answerWith();
      await open();
      expect(asked).toEqual(['/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1']);
      expect(screen.getByRole('button', { name: 'Losses' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('checkbox', { name: /Losses, with your notes and tags/ })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'All losses' })).toBeChecked();
    });

    it('lists the wins: asked for, worded and passed to the report', async () => {
      answerWith();
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins');
      expect(asked.at(-1)).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1&results=wins');
      expect(screen.getByRole('checkbox', { name: /Wins, with your notes and tags/ })).toBeChecked();
      expect(screen.getByText('All 6, or only the 1 with notes')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'All wins' })).toBeChecked();
      fireEvent.click(screen.getByRole('checkbox', { name: /turn-by-turn table/ }));
      expect(screen.getByText("Each win's turn-by-turn table")).toBeInTheDocument();
      expect(screen.getByText('Adds about 1 page per win (6)')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
        include: { summary: true, losses: 'all', results: 'wins', turnTables: true },
      });
    });

    it('lists both together', async () => {
      answerWith();
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Both' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins, 19 losses');
      expect(asked.at(-1)).toContain('&results=both');
      expect(screen.getByRole('checkbox', { name: /Losses and wins, with your notes and tags/ })).toBeChecked();
      expect(screen.getByText('All 25, or only the 3 with notes')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('radio', { name: 'Only those with notes' }));
      expect(screen.getByRole('radiogroup', { name: 'Which games' })).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({ include: { losses: 'notes', results: 'both' } });
    });

    it("offers a win's saved AI Coach answer only when the wins are listed", async () => {
      answerWith({ win_reviews_available: 2 });
      await open();
      expect(screen.queryByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText(/2 wins have one\. Each is marked as an AI opinion/);
      fireEvent.click(screen.getByRole('checkbox', { name: /Saved AI Coach answers/ }));
      await waitFor(() => expect(asked.at(-1)).toContain('reviews=1&results=wins'));
    });

    it("words a mix of losses' and wins' answers, and leaves the losses review to the losses", async () => {
      answerWith({ reviews_available: 1, win_reviews_available: 2, losses_review_available: 1 });
      await open();
      expect(screen.getByText(/One loss has one, and your losses review/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Both' }));
      await screen.findByText(/3 games have one, and your losses review/);
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText(/2 wins have one\. Each is marked/);
      expect(screen.queryByText(/losses review/)).toBeNull();
    });
  });
});
