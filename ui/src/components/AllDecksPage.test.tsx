import { act, render, screen, waitFor, within } from '@testing-library/react';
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
  vi.unstubAllGlobals();
});

it('lists every deck with full pagination; colors and sort sit with the filters, Edit and Deck Report right above the table', async () => {
  const user = userEvent.setup();
  const decks = Array.from({ length: 45 }, (_, index) => deck(`Deck ${String(index).padStart(2, '0')}`, 60 - index));
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: decks.length, filter_options: { decks: [], formats: [] } });
  const { container } = render(<AllDecksPage filters={{}} />);
  const table = await screen.findByRole('table', { name: 'All decks' });
  expect(within(table).getAllByRole('link')[0]).toHaveTextContent('Deck 00');
  const pagination = screen.getByRole('navigation', { name: 'All decks pagination' });
  expect(within(pagination).getByText('Showing 1-20 of 45')).toBeInTheDocument();
  const heading = screen.getByText(/Compare records, playstyles, and combat stats for 45 decks/).closest('.section-heading');
  expect(heading).toContainElement(screen.getByRole('button', { name: 'Collapse section' }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort decks' }), 'name-desc');
  expect(within(table).getAllByRole('link')[0]).toHaveTextContent('Deck 44');
  // The deck links to its own page.
  expect(within(table).getAllByRole('link')[0].getAttribute('href')).toContain('#/deck/');
  // No search box of its own: the deck picker has the search, as on All Games.
  expect(screen.queryByRole('searchbox', { name: 'Search decks' })).toBeNull();
  // Edit and Deck Report share the row right above the table, after the filters.
  const actions = container.querySelector('.list-toolbar-actions') as HTMLElement;
  expect(within(actions).getAllByRole('button').map((button) => button.textContent)).toEqual(['Edit', 'Deck Report']);
  expect(within(actions).getByRole('button', { name: 'Deck Report' })).toHaveClass('deck-report-button');
  // The color picker and the sort menu are up with the other filters, right after the deck picker.
  const filters = screen.getByRole('group', { name: 'Dashboard filters' });
  expect(within(filters).queryByRole('button', { name: 'Edit' })).toBeNull();
  const deckPicker = within(filters).getByRole('button', { name: 'Deck filter' });
  const colorPicker = within(filters).getByRole('button', { name: 'Deck colors: Any colors' });
  const sortMenu = within(filters).getByRole('combobox', { name: 'Sort decks' });
  expect(deckPicker.compareDocumentPosition(colorPicker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(colorPicker.compareDocumentPosition(sortMenu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(sortMenu.compareDocumentPosition(within(filters).getByLabelText('Period')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(filters.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('keeps the record visible and moves playstyle and combat stats into expandable rows as space shrinks', async () => {
  let resize: (width: number) => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
      resize = (width) => callback([{ contentRect: { width } }]);
    }
    observe() {}
    disconnect() {}
  });
  const user = userEvent.setup();
  const decks = [
    { ...deck('Food', 11, { wins: 6, losses: 4, win_rate: 60 }), damage_basis: 'new',
      aggression_profile: 'Midrange', avg_damage_dealt: 12.5 },
    deck('Draw', 1, { wins: 0, losses: 0, win_rate: null }),
  ];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 2, filter_options: { decks: [], formats: [] } });
  render(<AllDecksPage filters={{}} />);
  const table = await screen.findByRole('table', { name: 'All decks' });
  expect(within(table).getByRole('button', { name: 'Playstyle' })).toBeInTheDocument();
  expect(within(table).getByText('6W–4L').closest('td')).toHaveTextContent('60%');
  expect(within(table).queryByText('0W–0L')).toBeNull();
  act(() => resize(720));
  expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
  expect(within(table).queryByText('Midrange')).toBeNull();
  await user.click(within(table).getAllByRole('button', { name: 'Show deck stats' })[0]);
  expect(within(table).getByText('Midrange')).toBeInTheDocument();
  expect(within(table).getByText('12.5')).toBeInTheDocument();
  act(() => resize(350));
  expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
  expect(within(table).getByRole('row', { name: /Food/ })).toHaveTextContent('6W–4L');
  expect(within(table).getAllByLabelText('Colors: B, G')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  expect(within(table).getByText('Midrange').closest('td')).toHaveAttribute('colspan', '4');
  await user.click(within(table).getByRole('button', { name: 'Hide deck stats' }));
  expect(within(table).queryByText('Midrange')).toBeNull();
  act(() => resize(1200));
  expect(within(table).queryByRole('button', { name: 'Show deck stats' })).toBeNull();
  expect(within(table).getByText('Midrange')).toBeInTheDocument();
});

it('filters like All Games: the deck picker with its search, and the format pills', async () => {
  const user = userEvent.setup();
  const decks = [deck('Golgari Midrange', 12), deck('Izzet Prowess', 4), deck('Azorius Control', 2)];
  const formats = [
    { raw_format: 'Ladder', format_label: 'Standard Ranked BO1' },
    { raw_format: 'Play', format_label: 'Standard BO1' },
    { raw_format: 'Historic_Ladder', format_label: 'Historic Ranked BO1' },
  ];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 3, filter_options: { decks: [], formats } });
  const changes: unknown[] = [];
  const view = render(<AllDecksPage filters={{}} onFiltersChange={(next) => changes.push(next)} />);
  const table = await screen.findByRole('table', { name: 'All decks' });
  expect(within(table).getAllByRole('row')).toHaveLength(1 + 3);
  // The picker lists the decks in view and narrows as you type.
  await user.click(screen.getByRole('button', { name: 'Deck filter' }));
  await user.type(screen.getByRole('searchbox', { name: 'Search decks in filter' }), 'izz');
  const options = within(screen.getByRole('listbox', { name: 'Decks' })).getAllByRole('option');
  expect(options.map((option) => option.textContent)).toContain('Izzet Prowess');
  expect(options.map((option) => option.textContent)).not.toContain('Golgari Midrange');
  await user.click(within(screen.getByRole('listbox', { name: 'Decks' })).getByRole('option', { name: 'Izzet Prowess' }));
  expect(changes.at(-1)).toEqual({ deck: 'Izzet Prowess' });
  // A picked deck shows its row alone; the request never names the deck.
  view.rerender(<AllDecksPage filters={{ deck: 'Izzet Prowess' }} onFiltersChange={(next) => changes.push(next)} />);
  await waitFor(() => expect(within(screen.getByRole('table', { name: 'All decks' })).getAllByRole('row')).toHaveLength(1 + 1));
  // A format pill goes to the server as the raw formats of its family.
  await user.click(screen.getByRole('button', { name: 'Standard' }));
  expect(changes.at(-1)).toEqual({ deck: 'Izzet Prowess', quick: 'standard' });
  view.rerender(<AllDecksPage filters={{ quick: 'standard' }} onFiltersChange={(next) => changes.push(next)} />);
  await waitFor(() => expect(vi.mocked(fetchDeckList).mock.calls.at(-1)?.[2]).toEqual(['Ladder', 'Play']));
  expect(screen.getByRole('button', { name: 'Standard' })).toHaveAttribute('aria-pressed', 'true');
});

it('filters the list by deck colors, each choice with its mana symbols, kept in the address', async () => {
  const user = userEvent.setup();
  const decks = [
    deck('Golgari Midrange', 12),
    deck('Golgari Food', 5),
    deck('Izzet Prowess', 4, { colors: 'UR' }),
    deck('No Colors Yet', 1, { colors: '' }),
  ];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 4, filter_options: { decks: [], formats: [] } });
  const changes: unknown[] = [];
  const view = render(<AllDecksPage filters={{}} onFiltersChange={(next) => changes.push(next)} />);
  await screen.findByRole('table', { name: 'All decks' });
  await user.click(screen.getByRole('button', { name: 'Deck colors: Any colors' }));
  const list = screen.getByRole('listbox', { name: 'Deck colors' });
  // Counted in decks; a deck with no color known is not a choice.
  expect(within(list).getAllByRole('option').map((option) => option.getAttribute('aria-label') ?? option.textContent)).toEqual([
    'Any colors',
    'Golgari, 2 decks',
    'Izzet, 1 deck',
  ]);
  const izzet = within(list).getByRole('option', { name: 'Izzet, 1 deck' });
  expect(izzet.querySelector('.color-pips')).toHaveAttribute('aria-label', 'Colors: U, R');
  await user.click(izzet);
  expect(changes.at(-1)).toEqual({ deckColors: 'UR' });
  view.rerender(<AllDecksPage filters={{ deckColors: 'UR' }} onFiltersChange={(next) => changes.push(next)} />);
  const table = await screen.findByRole('table', { name: 'All decks' });
  await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(1 + 1));
  expect(within(table).getByRole('link', { name: /Izzet Prowess/ })).toBeInTheDocument();
  // Clear filters takes the colors off with the rest.
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(changes.at(-1)).toEqual({});
});

it('filters by games in view, including the boundary, without reloading the list', async () => {
  const user = userEvent.setup();
  const decks = [deck('One', 4), deck('Two', 5, { matches: 2 }), deck('Three', 20, { colors: 'UR' })];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 3, filter_options: { decks: [], formats: [] } });
  const onFiltersChange = vi.fn();
  const view = render(<AllDecksPage filters={{}} onFiltersChange={onFiltersChange} />);
  const minimum = await screen.findByRole('combobox', { name: 'Minimum games' });
  expect(minimum).toHaveDisplayValue('All');
  expect(within(minimum).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['All', '5+', '10+', '20+', '50+']);
  await user.selectOptions(minimum, '5+');
  expect(onFiltersChange).toHaveBeenCalledWith({ minGames: 5 });
  view.rerender(<AllDecksPage filters={{ minGames: 5 }} onFiltersChange={onFiltersChange} />);
  expect(screen.queryByRole('link', { name: 'One' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Two' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(onFiltersChange).toHaveBeenLastCalledWith({});
  view.rerender(<AllDecksPage filters={{ minGames: 10, deckColors: 'BG' }} onFiltersChange={onFiltersChange} />);
  expect(screen.getByText(/No decks match these filters/)).toBeInTheDocument();
  expect(fetchDeckList).toHaveBeenCalledTimes(1);
});

it('opens the Deck Report from the row above the table', async () => {
  const user = userEvent.setup();
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const decks = [deck('Golgari Midrange', 12)];
  vi.mocked(fetchDeckList).mockResolvedValue({ decks, total: 1, filter_options: { decks: ['Golgari Midrange'], formats: [] } });
  render(<AllDecksPage filters={{ days: 7 }} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Deck Report' }));
  const dialog = await screen.findByRole('dialog', { name: 'Deck Report' });
  // The page's period carries over; with none it would start on 30 days.
  expect(within(dialog).getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(dialog).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  vi.unstubAllGlobals();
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
  // The Games Report of a selection is All Games' alone.
  expect(within(toolbar).queryByRole('button', { name: 'Games Report' })).toBeNull();
  expect(within(toolbar).getAllByRole('button').map((button) => button.textContent)).toEqual(['', 'Select all on this page', 'Delete 1 deck', 'Done']);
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
