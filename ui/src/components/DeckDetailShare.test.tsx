import { act, fireEvent, render, screen } from '@testing-library/react';
import { use, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckDetail, DeckShare } from '../api';
import { fetchDeckDetail } from '../api';
import { DeckDetailPage } from './DeckDetailPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchDeckDetail: vi.fn() };
});

// Stand-ins: the deck Share dialog waits for its list like the real one and can fail; the Deck Report is a plain dialog.
const mode = vi.hoisted(() => ({ fail: false }));
vi.mock('../deckShare/DeckShareDialog', () => ({
  default: function FakeDeckShareDialog({ share, onReady, onOpenReport }: { share: Promise<DeckShare | null>; onReady?: () => void; onOpenReport: () => void }) {
    if (mode.fail) throw new Error('chunk failed');
    const list = use(share);
    useEffect(() => onReady?.(), [onReady]);
    return (
      <div role="dialog" aria-label="Share this deck">
        {list ? `cards: ${list.deck_cards.length}` : 'no list'}
        <button type="button" onClick={onOpenReport}>
          Open Deck Report options
        </button>
      </div>
    );
  },
}));
vi.mock('../coach/CoachReportDialog', () => ({
  CoachReportDialog: () => <div role="dialog" aria-label="Deck Report" />,
}));

const DETAIL = {
  deck_name: 'Boros Mouse',
  deck_visual: { card_id: null, card_name: null, type_category: 'Creature', image_url: null, source: 'deck_name' },
  deck_export: { available: true, source_game_id: 'g1', main_deck: [], sideboard: [], text: 'About\nName Boros Mouse\n\nDeck\n4 Shock' },
  summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
  profile: { avg_duration_seconds: 270, avg_turns: 9, avg_mulligans: 0.5, on_play_pct: 50 },
  combat_profile: null,
  composition: [],
  versions: [],
  mana_readiness: [],
  formats: [],
  midweek_formats: [],
  card_performance: [],
  opening_hands: [],
  mulligans: [],
  recent: [],
  trend: [],
  sideboard: null,
} as unknown as DeckDetail;

const LIST: DeckShare = {
  deck_name: 'Boros Mouse',
  source_game_id: 'g1',
  list_date: '2026-06-04',
  deck_cards: [{ display_name: 'Shock', quantity: 4, type_category: 'Instant', deck_zone: 'deck' }],
  deck_card_images: {},
  card_mana: {},
};

describe('Share on the deck page', () => {
  beforeEach(() => {
    mode.fail = false;
    vi.mocked(fetchDeckDetail).mockResolvedValue(DETAIL);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubList(answer: () => Promise<Response>) {
    const fetchMock = vi.fn(async (url: string) => (String(url).startsWith('/api/deck/share') ? answer() : new Response('{}', { status: 404 })));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('takes the Deck Report button\'s place, busy until the dialog is up, and asks for the list with the page filters', async () => {
    let answer: (response: Response) => void = () => {};
    const fetchMock = stubList(() => new Promise((resolve) => (answer = resolve)));
    render(<DeckDetailPage deckName="Boros Mouse" filters={{ days: 30, format: 'Ladder' }} />);
    const button = await screen.findByRole('button', { name: 'Share' });
    expect(screen.queryByRole('button', { name: 'Deck Report' })).not.toBeInTheDocument();
    expect(button).toHaveClass('deck-export-button', 'game-share-button');
    expect(button).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    const url = String(fetchMock.mock.calls.find(([called]) => String(called).startsWith('/api/deck/share'))?.[0]);
    expect(new URL(url, 'http://x').searchParams.toString()).toBe('deck=Boros+Mouse&format=Ladder&days=30');
    await act(async () => answer(new Response(JSON.stringify(LIST), { status: 200 })));
    expect(await screen.findByRole('dialog', { name: 'Share this deck' })).toHaveTextContent('cards: 1');
    expect(button).toHaveAttribute('aria-busy', 'false');
  });

  it('opens the Deck Report from the PDF tab and closes Share', async () => {
    stubList(async () => new Response(JSON.stringify(LIST), { status: 200 }));
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    const share = await screen.findByRole('button', { name: 'Share' });
    // The dialog waits for its list with use(): click and let it settle inside one act.
    await act(async () => {
      fireEvent.click(share);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Open Deck Report options' }));
    expect(await screen.findByRole('dialog', { name: 'Deck Report' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Share this deck' })).not.toBeInTheDocument();
  });

  it('opens with no list when it cannot be read', async () => {
    stubList(async () => new Response('', { status: 500 }));
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    const share = await screen.findByRole('button', { name: 'Share' });
    await act(async () => {
      fireEvent.click(share);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(await screen.findByRole('dialog', { name: 'Share this deck' })).toHaveTextContent('no list');
  });

  it('keeps the page and says so when the dialog cannot load', async () => {
    mode.fail = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubList(async () => new Response(JSON.stringify(LIST), { status: 200 }));
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open Share. Reload the page and try again.");
    expect(screen.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-busy', 'false');
    quiet.mockRestore();
  });
});
