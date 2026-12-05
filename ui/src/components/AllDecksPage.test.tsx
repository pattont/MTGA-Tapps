import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteDecks, fetchDeckList, previewDeckDelete, type DeckListRow } from '../deleteApi';
import { AllDecksPage } from './AllDecksPage';

vi.mock('../deleteApi', () => ({ fetchDeckList: vi.fn(), previewDeckDelete: vi.fn(), deleteDecks: vi.fn() }));

function deck(name: string, games: number, extra: Partial<DeckListRow> = {}): DeckListRow {
  return {
    deck_name: name,
    games,
    matches: games,
    wins: Math.ceil(games / 2),
    losses: Math.floor(games / 2),
    win_rate: 50,
    colors: 'BG',
    last_played: '2026-11-01T18:00:00',
    deck_visual: { card_id: null, card_name: null, type_category: 'creature', image_url: null, source: 'deck_name' },
    ...extra,
  };
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
  });
  vi.mocked(fetchDeckList).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('lists every deck with full pagination, search and the sort menu', async () => {
  const user = userEvent.setup();
  const decks = Array.from({ length: 45 }, (_, index) => deck(`Deck ${String(index).padStart(2, '0')}`, 60 - index));
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: decks.length, filter_options: { decks: [], formats: [] } });
  render(<AllDecksPage filters={{}} />);
  const table = await screen.findByRole('table', { name: 'All decks' });
  expect(within(table).getAllByRole('link')[0]).toHaveTextContent('Deck 00');
  const pagination = screen.getByRole('navigation', { name: 'All decks pagination' });
  expect(within(pagination).getByText('Showing 1-20 of 45')).toBeInTheDocument();
  expect(screen.getByText(/Every deck you have games with \(45 decks\)/)).toBeInTheDocument();
  await user.type(screen.getByRole('searchbox', { name: 'Search decks' }), 'Deck 4');
  expect(within(table).getAllByRole('row')).toHaveLength(1 + 5);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort decks' }), 'name-desc');
  expect(within(table).getAllByRole('link')[0]).toHaveTextContent('Deck 44');
  // The deck links to its own page.
  expect(within(table).getAllByRole('link')[0].getAttribute('href')).toContain('#/deck/');
});

it('deletes the ticked decks after the confirmation says what goes and what stays', async () => {
  const user = userEvent.setup();
  const decks = [deck('Golgari Midrange', 12), deck('Izzet Prowess', 4)];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 2, filter_options: { decks: [], formats: [] } });
  vi.mocked(previewDeckDelete).mockResolvedValue({
    ready: true,
    games: [],
    game_count: 4,
    asked: 4,
    added: 0,
    matches: 3,
    bo3_matches: 1,
    notes: 0,
    reasons: 0,
    bookmarks: 1,
    ai_answers: 1,
    blocked: null,
    decks: [{ deck_name: 'Izzet Prowess', games: 4, matches: 3, sideboard_plans: 2, ai_answers: 1 }],
    sideboard_plans: 2,
    other_deck_games: 0,
  });
  vi.mocked(deleteDecks).mockResolvedValue({
    ok: true,
    deleted: { games: 4, matches: 3, sessions: 1, decks: 1, sideboard_plans: 2, ai_answers: 1 },
    backup: { name: 'tracker-pre-delete.tappsbackup', path: '/b/tracker-pre-delete.tappsbackup' },
  });
  render(<AllDecksPage filters={{}} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select Izzet Prowess' }));
  const toolbar = screen.getByRole('toolbar', { name: 'Selected decks' });
  expect(within(toolbar).getByText('1 deck selected')).toBeInTheDocument();
  expect(within(toolbar).getByText('4 games')).toBeInTheDocument();
  await user.click(within(toolbar).getByRole('button', { name: 'Delete 1 deck' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete 1 deck?' });
  expect(previewDeckDelete).toHaveBeenCalledWith(['Izzet Prowess'], expect.anything());
  expect(await within(dialog).findByText(/Every game played with this deck is deleted from the tracker: 4 games in 3 matches/)).toBeInTheDocument();
  expect(within(dialog).getByText(/Also deleted: 1 replay bookmark, 2 sideboard plans and 1 saved AI Coach answer\./)).toBeInTheDocument();
  expect(within(dialog).getByText(/The deck stays in Arena and in Deck Manager, and playing it again starts a new record/)).toBeInTheDocument();
  expect(within(dialog).getByText('4 games · 3 matches · 2 sideboard plans · 1 AI Coach answer')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Delete 1 deck' }));
  await waitFor(() => expect(deleteDecks).toHaveBeenCalledWith(['Izzet Prowess']));
  expect(await screen.findByText(/Deleted 1 deck and its 4 games/)).toBeInTheDocument();
});
