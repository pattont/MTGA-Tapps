import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coachData } from './pdf/testData';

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

  async function open() {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<CoachReportDialog decks={[DECK, 'Temur Battlecrier']} start={{ deck: DECK }} onClose={() => undefined} returnFocus={null} />);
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
    expect(asked[0]).toBe('/api/coach-report?deck=Gearwright+Artifacts+%28X%29&hide_names=1');
    expect(screen.getByText('gearwright-artifacts-x-coach-2026-11-23.pdf · made on this computer')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(downloadCoachReport).toHaveBeenCalledTimes(1);
    const [data, options] = vi.mocked(downloadCoachReport).mock.calls[0];
    expect(data.games).toBe(46);
    expect(options).toMatchObject({
      theme: 'light',
      hideNames: true,
      nickname: null,
      include: { summary: true, losses: 'all', turnTables: false },
      fileBase: 'gearwright-artifacts-x-coach-2026-11-23',
    });
  });

  it('passes the choices: only noted losses, turn tables, a nickname and the dark look', async () => {
    await open();
    expect(screen.getByText('All 19, or only the 2 with notes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Only those with notes' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /turn-by-turn table/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your name in the report' }), { target: { value: 'Coach Pip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    });
    expect(vi.mocked(downloadCoachReport).mock.calls[0][1]).toMatchObject({
      theme: 'dark',
      nickname: 'Coach Pip',
      include: { summary: true, losses: 'notes', turnTables: true },
    });
  });

  it('asks again for another period and for every deck', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    await waitFor(() => expect(asked.at(-1)).toContain('days=30'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Deck' }), { target: { value: '' } });
    await waitFor(() => expect(asked.at(-1)).toBe('/api/coach-report?days=30&hide_names=1'));
  });

  it('cannot download with nothing to include or no games', async () => {
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /Summary and matchups/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Losses, with your notes/ }));
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeDisabled();
    expect(screen.getByText('Choose something to include.')).toBeInTheDocument();
  });

  it('says nothing about AI while no second opinion is saved (or Game review is off)', async () => {
    const { container } = await open();
    expect(container.ownerDocument.body.textContent).not.toMatch(/\bAI\b|second opinion/i);
    expect(screen.queryByRole('checkbox', { name: /Saved second opinions/ })).toBeNull();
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
    expect(screen.getByRole('checkbox', { name: /Saved second opinions/ })).not.toBeChecked();
    expect(screen.getByText(/Your losses review\. Marked as an AI opinion in the report/)).toBeInTheDocument();
  });

  it('offers the saved second opinions when there are some, and asks for them when ticked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json(coachData({ reviews_available: 2 }));
      }),
    );
    await open();
    const box = screen.getByRole('checkbox', { name: /Saved second opinions/ });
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
});
