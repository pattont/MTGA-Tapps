import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoachReportData } from './coachApi';
import { coachBothData, coachData, coachDeckData } from './pdf/testData';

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
    await screen.findByText(/Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins, 19 losses/);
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
    // A page with no period chosen starts on the last 30 days, in the dark look, wins and
    // losses listed, saved AI Coach answers asked for from the start (ticked whenever they
    // are offered).
    expect(asked[0]).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1&reviews=1&results=both');
    expect(screen.getByRole('button', { name: 'By period' })).toHaveAttribute('aria-pressed', 'true');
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
      include: { summary: true, losses: 'all', results: 'both', turnTables: true, reviews: false, deckList: false, combat: false },
      fileBase: 'gearwright-artifacts-x-report-2026-11-23',
    });
  });

  it('passes the choices: only noted losses, no turn tables and the light look', async () => {
    await open();
    expect(screen.getByText('All 19, or only the 2 with notes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Only those with notes' }));
    // Ticked from the start: unticking leaves them out.
    const tables = screen.getByRole('checkbox', { name: /turn-by-turn table/ });
    expect(tables).toBeChecked();
    fireEvent.click(tables);
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
      theme: 'light',
      include: { summary: true, losses: 'notes', turnTables: false },
    });
  });

  it('asks again for another period and for every deck', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(asked.at(-1)).toContain('days=7'));
    fireEvent.click(screen.getByRole('button', { name: `Deck: ${DECK}` }));
    fireEvent.click(screen.getByRole('option', { name: 'All decks' }));
    await waitFor(() => expect(asked.at(-1)).toBe('/api/coach-report?days=7&hide_names=1&reviews=1&results=both'));
    expect(screen.getByRole('button', { name: 'Deck: All decks' })).toBeInTheDocument();
  });

  it('opens on All when the deck has no games in the last 30 days, once, and keeps a period that was picked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        asked.push(url);
        return Response.json(url.includes('days=') ? coachData({ games: 0, wins: 0, losses: 0, loss_games: [] }) : coachData());
      }),
    );
    await act(async () => {
      render(<CoachReportDialog decks={[DECK]} start={{ deck: DECK }} onClose={() => undefined} returnFocus={null} />);
    });
    await screen.findByText(/Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games/);
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    // Picked by hand, an empty period stays.
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await screen.findByText('No games in this period.');
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  it("keeps the page's own period even when it holds no games", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(coachData({ games: 0, wins: 0, losses: 0, loss_games: [] }))));
    await act(async () => {
      render(<CoachReportDialog decks={[DECK]} start={{ deck: DECK, days: 30 }} onClose={() => undefined} returnFocus={null} />);
    });
    await screen.findByText('No games in this period.');
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('cannot download with nothing to include or no games', async () => {
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /Summary and matchups/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Losses and wins, with your notes/ }));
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
    expect(screen.getByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeChecked();
    expect(screen.getByText(/Your losses review\. Marked as an AI opinion in the report/)).toBeInTheDocument();
  });

  it('offers the saved AI Coach answers ticked when there are some, asked for from the start', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json(coachData({ reviews_available: 2 }));
      }),
    );
    await open();
    const box = screen.getByRole('checkbox', { name: /Saved AI Coach answers/ });
    expect(box).toBeChecked();
    expect(screen.getByText(/2 losses have one/)).toBeInTheDocument();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('reviews=1');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
      include: { reviews: true },
    });
    // Unticked: asked again without them, and left out of the report.
    fireEvent.click(box);
    await waitFor(() => expect(asked.at(-1)).not.toContain('reviews=1'));
    await screen.findByText(/Every game with this deck/);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[1][1]).toMatchObject({
      include: { reviews: false },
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
      await waitFor(() => expect(asked.at(-1)).toBe('/api/coach-report?deck=Temur+Battlecrier&days=30&hide_names=1&reviews=1&results=both'));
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
    it('lists both by default, Both first as in the games report', async () => {
      answerWith();
      await open();
      expect(asked).toEqual(['/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1&reviews=1&results=both']);
      const group = screen.getByRole('group', { name: 'Which games to list' });
      expect([...group.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Both', 'Wins', 'Losses']);
      expect(screen.getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('checkbox', { name: /Losses and wins, with your notes and reasons/ })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'All games' })).toBeChecked();
    });

    it('lists the losses: asked for as before results could be', async () => {
      answerWith();
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Losses' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 19 losses');
      expect(asked.at(-1)).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1&reviews=1');
      expect(screen.getByRole('checkbox', { name: /Losses, with your notes and reasons/ })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'All losses' })).toBeChecked();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({ include: { losses: 'all', results: 'losses' } });
    });

    it('lists the wins: asked for, worded and passed to the report', async () => {
      answerWith();
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins');
      expect(asked.at(-1)).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&days=30&hide_names=1&reviews=1&results=wins');
      expect(screen.getByRole('checkbox', { name: /Wins, with your notes and reasons/ })).toBeChecked();
      expect(screen.getByText('All 6, or only the 1 with notes')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'All wins' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: /turn-by-turn table/ })).toBeChecked();
      expect(screen.getByText("Each win's turn-by-turn table")).toBeInTheDocument();
      expect(screen.getByText('Adds about 1 page per win (6)')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
        include: { summary: true, losses: 'all', results: 'wins', turnTables: true },
      });
    });

    it('lists both together, and back to both after the wins', async () => {
      answerWith();
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins');
      fireEvent.click(screen.getByRole('button', { name: 'Both' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 27 wins, 19 losses');
      expect(asked.at(-1)).toContain('&results=both');
      expect(screen.getByRole('checkbox', { name: /Losses and wins, with your notes and reasons/ })).toBeChecked();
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
      fireEvent.click(screen.getByRole('button', { name: 'Losses' }));
      await screen.findByText('Every game with this deck: 26 Oct – 23 Nov 2026 · 46 games, 19 losses');
      expect(screen.queryByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText(/2 wins have one\. Each is marked as an AI opinion/);
      expect(screen.getByRole('checkbox', { name: /Saved AI Coach answers/ })).toBeChecked();
      expect(asked.at(-1)).toContain('reviews=1&results=wins');
    });

    it("words a mix of losses' and wins' answers, and leaves the losses review to the losses", async () => {
      answerWith({ reviews_available: 1, win_reviews_available: 2, losses_review_available: 1 });
      await open();
      expect(screen.getByText(/3 games have one, and your losses review/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Losses' }));
      await screen.findByText(/One loss has one, and your losses review/);
      fireEvent.click(screen.getByRole('button', { name: 'Wins' }));
      await screen.findByText(/2 wins have one\. Each is marked/);
      expect(screen.queryByText(/losses review/)).toBeNull();
    });
  });

  describe('which games: by period or the newest', () => {
    /** The endpoint: the newest N's payload (`of` games of all time) when `newest` is asked for. */
    function answerNewest(of: number) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          asked.push(url);
          const newest = Number(new URL(url, 'http://localhost').searchParams.get('newest'));
          if (!newest) return Response.json(coachData());
          const games = Math.min(newest, of);
          const base = coachData();
          return Response.json(
            coachData({ games, wins: Math.max(0, games - 9), losses: Math.min(9, games), period: { ...base.period, first: '2026-10-12T19:00:00', last: '2026-12-01T21:40:00', newest, of } }),
          );
        }),
      );
    }

    it('starts by period, and the newest games are of all time, 25 at first', async () => {
      answerNewest(140);
      await open();
      expect(screen.getByRole('group', { name: 'Period' })).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'How many' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Newest games' }));
      expect(screen.queryByRole('group', { name: 'Period' })).toBeNull();
      expect(screen.getByRole('button', { name: '25 games' })).toHaveAttribute('aria-pressed', 'true');
      await screen.findByText('Newest 25 of 140 games with this deck: 12 Oct – 1 Dec 2026 · 16 wins, 9 losses');
      // No period is sent with them.
      expect(asked.at(-1)).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&hide_names=1&reviews=1&results=both&newest=25');
      expect(screen.getByText('Saved as gearwright-artifacts-x-report-newest-25-2026-12-01.pdf · made on this computer')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '100 games' }));
      await screen.findByText('Newest 100 of 140 games with this deck: 12 Oct – 1 Dec 2026 · 91 wins, 9 losses');
      expect(asked.at(-1)).toContain('&newest=100');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      const [data, options] = vi.mocked(downloadCoachReport).mock.calls[0];
      expect(data.period).toMatchObject({ newest: 100, of: 140 });
      expect(options.fileBase).toBe('gearwright-artifacts-x-report-newest-100-2026-12-01');
      // Back to the period it had.
      fireEvent.click(screen.getByRole('button', { name: 'By period' }));
      expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
      await waitFor(() => expect(asked.at(-1)).toContain('days=30'));
    });

    it('reads as every game when the deck has fewer games than asked for', async () => {
      answerNewest(17);
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Newest games' }));
      await screen.findByText('Every game with this deck: 12 Oct – 1 Dec 2026 · 17 games, 8 wins, 9 losses');
      expect(screen.getByText('Saved as gearwright-artifacts-x-report-2026-12-01.pdf · made on this computer')).toBeInTheDocument();
    });

    it('says when there is no game at all', async () => {
      answerNewest(0);
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Newest games' }));
      await screen.findByText('No games to put in a report.');
      expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    });
  });

  describe('the deck list and Combat & Resources', () => {
    function answerDeck(extra: Partial<CoachReportData> = {}) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          asked.push(url);
          const deck = new URL(url, 'http://localhost').searchParams.get('deck');
          // One deck carries its list; every deck only Combat & Resources.
          const data = coachDeckData(undefined, extra);
          return Response.json(deck ? data : { ...data, deck: null, deck_list: undefined });
        }),
      );
    }

    it('offers both ticked when the answer has them, and passes them to the report', async () => {
      answerDeck();
      await open();
      const list = screen.getByRole('checkbox', { name: /Deck list/ });
      const combat = screen.getByRole('checkbox', { name: /Combat & Resources/ });
      expect(list).toBeChecked();
      expect(combat).toBeChecked();
      expect(screen.getByText('The cards in the deck, by type')).toBeInTheDocument();
      expect(screen.getByText('Per-game averages, you and your opponent')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({ include: { deckList: true, combat: true } });
      // Unticked: left out.
      fireEvent.click(list);
      fireEvent.click(combat);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[1][1]).toMatchObject({ include: { deckList: false, combat: false } });
    });

    it('offers no deck list for every deck, and either alone is enough to download', async () => {
      answerDeck();
      await open();
      fireEvent.click(screen.getByRole('checkbox', { name: /Summary and matchups/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Losses and wins, with your notes/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Combat & Resources/ }));
      // The deck list alone.
      expect(screen.getByRole('button', { name: /Download PDF/ })).toBeEnabled();
      fireEvent.click(screen.getByRole('checkbox', { name: /Deck list/ }));
      expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: `Deck: ${DECK}` }));
      fireEvent.click(screen.getByRole('option', { name: 'All decks' }));
      await screen.findByText(/Every game: 26 Oct – 23 Nov 2026/);
      expect(screen.queryByRole('checkbox', { name: /Deck list/ })).toBeNull();
      expect(screen.getByRole('checkbox', { name: /Combat & Resources/ })).not.toBeChecked();
      fireEvent.click(screen.getByRole('checkbox', { name: /Combat & Resources/ }));
      expect(screen.getByRole('button', { name: /Download PDF/ })).toBeEnabled();
    });

    it('offers neither when the answer has neither', async () => {
      await open();
      expect(screen.queryByRole('checkbox', { name: /Deck list/ })).toBeNull();
      expect(screen.queryByRole('checkbox', { name: /Combat & Resources/ })).toBeNull();
    });
  });

  it("starts Colors on the dashboard's palette, passes the choice and never writes the palette", async () => {
    localStorage.setItem('tapps.palette', 'colorblind');
    try {
      const first = await open();
      const colors = screen.getByRole('group', { name: 'Colors' });
      expect(within(colors).getByRole('button', { name: 'Colorblind' })).toHaveAttribute('aria-pressed', 'true');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({ theme: 'dark', palette: 'colorblind' });
      fireEvent.click(within(colors).getByRole('button', { name: 'Standard' }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
      });
      expect(vi.mocked(downloadCoachReport).mock.calls[1][1]).toMatchObject({ palette: 'standard' });
      expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
      first.unmount();
      localStorage.removeItem('tapps.palette');
      await open();
      expect(within(screen.getByRole('group', { name: 'Colors' })).getByRole('button', { name: 'Standard' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      localStorage.removeItem('tapps.palette');
    }
  });
});
