import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckDetail, DeckShare } from '../api';
import { saveDestination, SHARE_PREF_KEYS } from '../share/sharePrefs';
import DeckShareDialog from './DeckShareDialog';

// The Deck Report's form reads the tracker; here it only shows what it was given.
vi.mock('../coach/CoachReportDialog', () => ({
  CoachReportForm: ({ decks, start, fixedDeck, onBusyChange }: { decks: string[]; start: { deck?: string; days?: number }; fixedDeck?: boolean; onBusyChange?: (busy: boolean) => void }) => (
    <div data-testid="report-form" data-decks={decks.join('|')} data-deck={start.deck} data-days={String(start.days ?? '')} data-fixed={String(Boolean(fixedDeck))}>
      <button type="button" onClick={() => onBusyChange?.(true)}>
        Download PDF
      </button>
    </div>
  ),
}));

// A made-up deck; real card names.
const EXPORT_TEXT = 'About\nName Gearwright Artifacts (X)\n\nDeck\n4 Ornithopter\n20 Island\n\nSideboard\n2 Negate';

function makeDetail(changes: Partial<DeckDetail> = {}): DeckDetail {
  return {
    deck_name: 'Gearwright Artifacts (X)',
    deck_colors: 'U',
    deck_export: { available: true, source_game_id: 'g1', main_deck: [], sideboard: [], text: EXPORT_TEXT },
    summary: { games: 50, wins: 31, losses: 19, draws: 0, win_rate: 62 },
    formats: [{ format_label: 'Standard Best-of-1 (Ranked)', raw_formats: 'Ladder', games: 50, wins: 31, losses: 19, win_rate: 62 }],
    midweek_formats: [],
    matchups: [
      { deck_name: 'Gearwright Artifacts (X)', opponent_deck: 'Temur Battlecrier', games: 9, wins: 7, losses: 2, win_rate: 78, g1_wins: 0, g1_losses: 0, later_wins: 0, later_losses: 0 },
      { deck_name: 'Gearwright Artifacts (X)', opponent_deck: 'Dimir Midrange', games: 8, wins: 2, losses: 6, win_rate: 25, g1_wins: 0, g1_losses: 0, later_wins: 0, later_losses: 0 },
    ],
    matchup_decks: [
      { opponent_deck: 'Temur Battlecrier', colors: 'URG', source: 'list', type: 'Battlecrier', group: 'Battlecrier' },
      { opponent_deck: 'Dimir Midrange', colors: 'UB', source: 'list', type: 'Midrange', group: 'Midrange' },
    ],
    play_draw: { play: { games: 25, wins: 17, losses: 8 }, draw: { games: 25, wins: 14, losses: 11 } },
    ...changes,
  } as unknown as DeckDetail;
}

const SHARE: DeckShare = {
  deck_name: 'Gearwright Artifacts (X)',
  source_game_id: 'g1',
  list_date: '2026-11-23',
  deck_cards: [
    { display_name: 'Island', quantity: 20, type_category: 'Land', deck_zone: 'deck' },
    { display_name: 'Ornithopter', quantity: 4, type_category: 'Artifact,Creature', deck_zone: 'deck' },
    { display_name: 'Negate', quantity: 2, type_category: 'Instant', deck_zone: 'sideboard' },
  ],
  deck_card_images: {},
  card_mana: { Ornithopter: { mana_cost: '{0}', mana_value: 0 }, Negate: { mana_cost: '{1}{U}', mana_value: 2 } },
};

async function open(detail = makeDetail(), share: DeckShare | null = SHARE, filters = {}) {
  const onClose = vi.fn();
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <DeckShareDialog detail={detail} filters={filters} share={Promise.resolve(share)} returnFocus={null} onClose={onClose} />
      </Suspense>,
    );
  });
  return { onClose, dialog: await screen.findByRole('dialog', { name: 'Share this deck' }) };
}

const postBox = () => screen.getByRole('textbox', { name: 'Post' }) as HTMLTextAreaElement;
const decoded = (href: string | null) => new URL(href ?? '').searchParams.get('text');

describe('DeckShareDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
      close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
    });
    // jsdom has no canvas: the picture is laid out with a rough measure and not drawn.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    // Nothing is fetched: the words come from the page, the list from the promise; card pictures fail offline.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens on X with the deck on one line and the record post in the box', async () => {
    const { dialog } = await open();
    expect(dialog.querySelector('.deck-share-summary')).toHaveTextContent('Gearwright Artifacts·Standard Ranked·31–19·62%');
    expect(screen.getByRole('tab', { name: 'X' })).toHaveAttribute('aria-selected', 'true');
    const picks = within(screen.getByRole('radiogroup', { name: 'Suggested posts' })).getAllByRole('radio');
    expect(picks.map((pick) => pick.querySelector('.share-pick-tag')?.textContent)).toEqual(['Record', 'Matchups', 'Play and draw']);
    expect(picks[0]).toHaveAttribute('aria-checked', 'true');
    expect(postBox().value).toBe(
      "I'm 31–19 with Gearwright Artifacts in Ranked Standard. That's a 62% win rate over 50 games.\n\nTracked with @tappstracker · tappstracker.com\n#MTGArena",
    );
    // Open X is only a link with the text in it; the counter is not a live region.
    expect(decoded(screen.getByRole('link', { name: 'Open X' }).getAttribute('href'))).toBe(postBox().value);
    expect(dialog.querySelector('.share-count')?.closest('[aria-live]')).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/api/'), expect.anything());
  });

  it('picks another post by click or arrow key, and an edit leaves the suggestions', async () => {
    await open();
    const picks = within(screen.getByRole('radiogroup', { name: 'Suggested posts' })).getAllByRole('radio');
    fireEvent.click(picks[1]);
    expect(postBox().value).toMatch(/^With Gearwright Artifacts, my best matchup is Temur Battlecrier at 7–2 and my toughest is Dimir Midrange at 2–6\./);
    fireEvent.keyDown(picks[1], { key: 'ArrowDown' });
    expect(postBox().value).toMatch(/^With Gearwright Artifacts, I win 68% on the play \(17–8\) and 56% on the draw \(14–11\)\./);
    fireEvent.change(postBox(), { target: { value: 'My own words' } });
    expect(picks.every((pick) => pick.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('remembers the product line and hashtag switches the game Share dialog remembers', async () => {
    await open();
    fireEvent.click(screen.getByRole('switch', { name: '#MTGArena' }));
    expect(postBox().value).not.toContain('#MTGArena');
    expect(localStorage.getItem(SHARE_PREF_KEYS.hashtag)).toBe('off');
    fireEvent.click(screen.getByRole('switch', { name: '@tappstracker line' }));
    expect(postBox().value).toBe("I'm 31–19 with Gearwright Artifacts in Ranked Standard. That's a 62% win rate over 50 games.");
    expect(localStorage.getItem(SHARE_PREF_KEYS.brandLine)).toBe('off');
  });

  it('says the period the page is filtered to', async () => {
    await open(makeDetail(), SHARE, { days: 30 });
    expect(postBox().value).toMatch(/^I'm 31–19 with Gearwright Artifacts in Ranked Standard in the last 30 days\./);
  });

  it('offers one deck picture across post tabs, without a YouTube tab', async () => {
    saveDestination('x', false);
    saveDestination('threads', true);
    const { dialog } = await open();
    expect(screen.getAllByRole('tab').map((t) => t.title)).toEqual(['Bluesky', 'Threads', 'Instagram', 'PDF']);
    const canvas = dialog.querySelector('canvas');
    expect(canvas).toBeVisible();
    expect(decoded(screen.getByRole('link', { name: 'Open Bluesky' }).getAttribute('href'))).toBe(postBox().value);
    fireEvent.click(screen.getByRole('tab', { name: 'Instagram' }));
    expect(dialog.querySelector('canvas')).toBe(canvas);
    expect(screen.getByRole('textbox', { name: 'Caption' })).toBeVisible();
  });

  it('starts the report immediately when only YouTube and PDF are enabled', async () => {
    saveDestination('x', false);
    saveDestination('bluesky', false);
    saveDestination('instagram', false);
    const { dialog } = await open();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByTestId('report-form')).toBeVisible();
    expect(dialog.querySelector('canvas')).toBeNull();
  });

  it('moves between tabs with the arrow keys, Home and End', async () => {
    await open();
    const x = screen.getByRole('tab', { name: 'X' });
    fireEvent.keyDown(x, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Bluesky' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    const pdf = screen.getByRole('tab', { name: 'PDF' });
    expect(pdf).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(pdf);
    fireEvent.keyDown(pdf, { key: 'Home' });
    expect(x).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(x, { key: 'End' });
    expect(pdf).toHaveAttribute('aria-selected', 'true');
  });

  it("holds the Deck Report's choices in the PDF tab, for this deck and the page's period, read only once the tab is opened", async () => {
    await open(makeDetail(), SHARE, { days: 30 });
    expect(screen.queryByTestId('report-form')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    const form = screen.getByTestId('report-form');
    expect(form).toHaveAttribute('data-deck', 'Gearwright Artifacts (X)');
    expect(form).toHaveAttribute('data-decks', 'Gearwright Artifacts (X)');
    expect(form).toHaveAttribute('data-days', '30');
    expect(form).toHaveAttribute('data-fixed', 'true');
    // The choices stay as they are while the X tab is looked at.
    fireEvent.click(screen.getByRole('tab', { name: 'X' }));
    expect(screen.getByTestId('report-form')).toBeInTheDocument();
  });

  it('keeps the dialog on the PDF tab while a PDF is being made', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(screen.getByRole('tab', { name: 'X' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'PDF' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'PDF' })).toHaveAttribute('aria-selected', 'true');
  });

  it('copies the Arena export text Copy Arena Deck copies', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy deck list' }));
    });
    expect(writeText).toHaveBeenCalledWith(EXPORT_TEXT);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('shows the picture, offers Copy picture only where the browser can, and names the file', async () => {
    await open();
    expect(screen.getByRole('img', { name: /A picture of the deck: Gearwright Artifacts/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy picture' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save picture' })).toBeInTheDocument();
    expect(screen.getByText('Saved as gearwright-artifacts-x-deck-2026-11-23.png')).toBeInTheDocument();
    expect(screen.getByText('X cannot take a picture from a link. Save it here, then add it to your post.')).toBeInTheDocument();
  });

  it('offers Copy picture where the browser can put a picture on the clipboard', async () => {
    vi.stubGlobal('ClipboardItem', class {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write: vi.fn(), writeText: vi.fn() } });
    await open();
    expect(screen.getByRole('button', { name: 'Copy picture' })).toBeInTheDocument();
    expect(screen.getByText('X cannot take a picture from a link. Copy it here, then paste it into your post.')).toBeInTheDocument();
  });

  it('says there is no picture for a deck with no list, or one that could not be read', async () => {
    await open(makeDetail(), { ...SHARE, deck_cards: [], source_game_id: null });
    expect(screen.getByText('No decklist was saved for this deck in view, so there is no picture or list to share.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save picture' })).not.toBeInTheDocument();
  });

  it('has only the plain post under three decided games', async () => {
    await open(makeDetail({ summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 } }), null);
    const picks = within(screen.getByRole('radiogroup', { name: 'Suggested posts' })).getAllByRole('radio');
    expect(picks).toHaveLength(1);
    expect(postBox().value).toMatch(/^I've been playing Gearwright Artifacts in Ranked Standard\./);
    expect(screen.getByText("Couldn't read this deck's list. Close Share and open it again.")).toBeInTheDocument();
  });
});
