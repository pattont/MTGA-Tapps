import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCollectionExportJob, startCollectionScan, fetchDeckFinderCardInfo, fetchDeckFinderJob, fetchDeckFinderProviders, fetchDeckFinderSources,
  hydrateDeckFinderDeck, startDeckFinderFetch, startDeckFinderVariants,
  type DeckFinderDeck, type DeckFinderJobStatus, type DeckFinderProvider, type DeckFinderView,
} from '../api';
import { fetchDeckLibrary, importManagedDeck, addDeckToArena, fetchNativeDeckStatus, fetchNativeDeckJob } from '../deckManagerApi';
import { DeckFinderPage } from './DeckFinderPage';
import { formatDateTime } from '../format';
import { exportedDeckName } from '../deckFinderName';

vi.mock('../deckManagerApi', () => ({ fetchDeckLibrary: vi.fn().mockResolvedValue({ collections: [], decks: [] }), importManagedDeck: vi.fn(), addDeckToArena: vi.fn(), fetchNativeDeckStatus: vi.fn(), fetchNativeDeckJob: vi.fn() }));

vi.mock('../api', () => ({
  fetchCollectionExportJob: vi.fn(), startCollectionScan: vi.fn(), fetchDeckFinderCardInfo: vi.fn(), fetchDeckFinderJob: vi.fn(), fetchDeckFinderProviders: vi.fn(),
  fetchDeckFinderSources: vi.fn(), hydrateDeckFinderDeck: vi.fn(),
  startDeckFinderFetch: vi.fn(), startDeckFinderSurprise: vi.fn(),
  startDeckFinderVariants: vi.fn(),
}));

const youtube: DeckFinderProvider = {
  key: 'youtube', display_name: 'youtube.com', description: 'Creators',
  homepage: 'https://www.youtube.com/', format_options: ['any'],
  uses_source_picker: true, allow_all_sources: false, source_picker_title: 'Creators',
  source_picker_all_label: 'all matching endpoints', creators: [],
};
const sources = [
  { name: 'Hello Good Game', url: 'https://www.youtube.com/@HelloGoodGame/videos', description: 'Latest 15 descriptions', formats: ['any'] },
  { name: 'Sloth', url: 'https://www.youtube.com/@SlothMtg/videos', description: 'Latest 15 descriptions', formats: ['any'] },
];
const view: DeckFinderView = {
  title: 'Creator Decks', count_label: 'Decks found', name_column_label: 'Deck',
  selection_label: 'Deck', selection_action: 'details', helper_text: null, show_notes: false,
  columns: [{ key: 'name', label: 'Deck' }, { key: 'player', label: 'Creator' }],
};
const deck: DeckFinderDeck = {
  name: 'Ramp 5 Lands at Once', source_site: 'youtube.com',
  source_url: 'https://www.youtube.com/watch?v=BfEESYLUBLQ', format_label: 'Standard',
  matches: null, win_rate: null, player_name: 'Hello Good Game', placing: null,
  event_name: null, event_date: null, notes: null,
  deck_text: 'About\nName Ramp 5 Lands at Once (HGG)\n\nDeck\n60 Forest',
  cells: { name: 'Ramp 5 Lands at Once', player: 'Hello Good Game' },
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.removeItem('tapps.deckFinder.scan');
  localStorage.removeItem('tapps.deckFinder.crafting');
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
  });
  vi.mocked(fetchDeckLibrary).mockResolvedValue({ collections: [], decks: [], capabilities: { arena_transfers: false, native_section: false, capacity: null, message: '' } });
  vi.mocked(fetchDeckFinderProviders).mockResolvedValue([youtube]);
  vi.mocked(fetchDeckFinderSources).mockResolvedValue(sources);
  vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({ colors: null, card_info: {} });
  vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [deck], view });
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: false, connected: false, busy: false,
    decks: [], limit: null, limit_reached: null, deck_screen_open: false, message: '' });
});

async function chooseCreator(name = 'Hello Good Game') {
  fireEvent.click(await screen.findByRole('button', { name: /youtube\.com\s*Creators/ }));
  const creators = await screen.findByRole('group', { name: 'Creators' });
  fireEvent.click(within(creators).getByRole('button', { name }));
}

describe('Deck Finder results across providers', () => {
  const rankedView = { ...view, columns: [{ key: 'index', label: '#' }, ...view.columns] };
  function row(name: string, date: string | null, index: number) {
    return { ...deck, name, event_date: date, source_url: 'https://example.com/' + index,
      deck_text: 'Deck\n60 Island', cells: { index: String(index) } };
  }

  it('opens the newest deck across pages and resets a manual sort on the next list', async () => {
    const decks = Array.from({ length: 15 }, (_, i) => row('A' + i, '12/31/2025', i + 1));
    decks.push(row('Z new', '2026-01-01', 16));
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks, view: rankedView });
    const key = 'mtga-table-sort:Deck Finder results';
    sessionStorage.setItem(key, JSON.stringify({ key: 'name', direction: 'asc' }));
    try {
      render(<DeckFinderPage />);
      await chooseCreator();
      const first = () => within(screen.getByRole('table')).getAllByRole('row')[1];
      await screen.findByRole('heading', { name: 'Z new' });
      expect(first()).toHaveTextContent('1Z new');
      expect(within(first()).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'Deck' }));
      expect(first()).toHaveTextContent('A0');
      fireEvent.click(screen.getByRole('button', { name: 'Sloth' }));
      await screen.findByRole('heading', { name: 'Sloth Decks' });
      expect(first()).toHaveTextContent('1Z new');
    } finally {
      sessionStorage.removeItem(key);
    }
  });

  it('preserves undated archetype ranks and orders variants by date with stable ties', async () => {
    const parent = { ...youtube, key: 'untapped', display_name: 'untapped.gg', uses_source_picker: false };
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([parent]);
    vi.mocked(startDeckFinderFetch).mockResolvedValue({
      done: true, decks: [row('Zoo', null, 1), row('Aggro', null, 2)],
      view: { ...rankedView, selection_action: 'variants' },
    });
    vi.mocked(startDeckFinderVariants).mockResolvedValue({ job: 'variants' });
    vi.mocked(fetchDeckFinderJob).mockResolvedValue({ status: 'done', view: rankedView, decks: [
      row('Unknown', null, 1), row('Older', 'December 31, 2025', 2),
      row('Winner', 'January 2, 2026', 3), row('Finalist', '01/02/2026', 4),
      row('Bad date', '02/30/2026', 5),
    ] });
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: /untapped.gg/ }));
    const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)
      .map(r => within(r).getByRole('button').textContent);
    const zoo = await screen.findByRole('button', { name: 'Zoo' });
    expect(names()).toEqual(['Zoo', 'Aggro']);
    fireEvent.click(zoo);
    await screen.findByRole('heading', { name: 'Winner' });
    expect(names()).toEqual(['Winner', 'Finalist', 'Older', 'Unknown', 'Bad date']);
  });

  it.each(['moxfield', 'aetherhub', 'tcgplayer'])('uses the %s creator as the heading', async (key) => {
    const creator = { ...sources[0], name: key === 'moxfield' ? 'Alex' : 'Creator: Alex', label: 'Alex' };
    const provider = {
      ...youtube, key, display_name: key + '.com', source_picker_title: key === 'moxfield' ? 'Creators' : 'Sources',
      creators: key === 'aetherhub' ? [creator] : [],
    };
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([provider]);
    vi.mocked(fetchDeckFinderSources).mockResolvedValue(key === 'aetherhub' ? sources : [creator, sources[1]]);
    const listed = { ...deck, player_name: 'Alex', cells: { player: 'Alex', format: 'Standard' } };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view: { ...view, title: 'Deck Results' } });
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(provider.display_name) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Alex' }));
    const results = await screen.findByRole('region', { name: 'Deck results' });
    expect(within(results).getByRole('heading', { name: 'Alex Decks' })).toBeVisible();
    expect(within(results).getByRole('table')).not.toHaveTextContent('Alex');
    expect(within(results).getByRole('complementary')).not.toHaveTextContent('Alex');
  });

  it('keeps mixed creator names and shows the Moxfield update date once', async () => {
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([{ ...youtube, key: 'moxfield', display_name: 'moxfield.com', allow_all_sources: true }]);
    const listed = { ...deck, event_date: '12/14/2026', cells: { player: 'Alex', format: 'Standard', notes: '12/14/2026' } };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view: { ...view, title: 'Deck Results' } });
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: /moxfield.com/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^All \(/ }));
    const table = await screen.findByRole('table');
    expect(table).toHaveTextContent('Standard · Alex');
    expect(table.textContent?.match(/12\/14\/2026/g)).toHaveLength(1);
  });

  it('distinguishes TCGplayer sections with the same URL', async () => {
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([{ ...youtube, key: 'tcgplayer', display_name: 'tcgplayer.com', source_picker_title: 'Sections' }]);
    vi.mocked(fetchDeckFinderSources).mockResolvedValue(['Trending Decks', 'Latest Decks'].map(name => ({ ...sources[0], name })));
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [deck], view: { ...view, title: 'Latest Decks' } });
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: /tcgplayer.com/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Latest Decks' }));
    expect(await screen.findByRole('heading', { name: 'Latest Decks' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Trending Decks' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Latest Decks' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows AetherHub meta notes, matches and tournament results without repeating the date', async () => {
    const provider = { ...youtube, key: 'aetherhub', display_name: 'aetherhub.com', source_picker_title: 'Sources' };
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([provider]);
    vi.mocked(fetchDeckFinderSources).mockResolvedValue([{ ...sources[0], name: 'Tournament' }]);
    const notes = '8.09% of Metagame | Weekly change: 0.16%';
    const meta = { ...deck, source_site: provider.display_name, cells: { format: 'Standard / Bo1', notes, matches: '1466' } };
    const event = {
      ...meta, name: 'Test deck', source_url: 'https://example.com/event', event_name: 'Cup 12/14/2026',
      event_date: '12/14/2026', notes: '1st - Alex | 90 participants',
      cells: { format: 'Standard / Bo3', notes: 'Cup 12/14/2026 | 1st - Alex | 90 participants', date: '12/14/2026' },
    };
    const columns = [...view.columns, { key: 'matches', label: 'Matches', numeric: true }];
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [meta, event], view: { ...view, title: 'Deck Results', columns } });
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: /aetherhub.com/ }));
    const table = await screen.findByRole('table');
    expect(table).toHaveTextContent('Standard / Bo1 · ' + notes);
    expect(table).toHaveTextContent('1466');
    expect(table).toHaveTextContent('1st - Alex · Cup');
    expect(table.textContent?.match(/12\/14\/2026/g)).toHaveLength(1);
  });
});

describe('YouTube Deck Finder', () => {
  it('shows the creator once in the heading and automatically shows the last wildcard balance', async () => {
    const listed = { ...deck, deck_text: 'Deck\n4 Opt\n56 Island' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({
      done: true, decks: [listed], view: { ...view, helper_text: 'Latest 15 descriptions' },
    });
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({
      colors: 'U', card_info: {}, crafting: {
        collection: { scanned_at: '2026-12-06T14:36:00', owned: { Opt: 0 }, unmapped: 0 },
        rarities: { Opt: 'common' },
        inventory: { captured_at: '2026-12-07', wc_common: 3, wc_uncommon: 0, wc_rare: 8, wc_mythic: 5,
          gold: 0, gems: 0, vault_progress: 0 },
      },
    });
    render(<DeckFinderPage />);
    await chooseCreator();
    const header = (await screen.findByRole('heading', { name: 'Hello Good Game Decks' })).parentElement!;
    expect(header.textContent).toBe('Hello Good Game Decks');
    expect(screen.getByRole('table')).not.toHaveTextContent('Hello Good Game');
    const calculator = await screen.findByRole('region', { name: 'Deck crafting calculator' });
    expect(within(calculator).getByText('Wild Cards')).toBeVisible();
    expect(within(calculator).getByText(`Last scan ${formatDateTime('2026-12-06T14:36:00')}`)).toBeVisible();
    const common = within(calculator).getByRole('group', { name: 'common wildcards' });
    expect(common).toHaveTextContent('Need 4 · Have 3');
    expect(within(common).getByText('1 short')).toBeVisible();
    expect(within(calculator).getByRole('group', { name: 'rare wildcards' })).toHaveTextContent('Need 0 · Have 8');
    const balance = within(calculator).getByText(`Wild card balance as of ${formatDateTime('2026-12-07')}`);
    expect(balance).not.toBeVisible();
    fireEvent.click(within(calculator).getByText('Details'));
    expect(balance).toBeVisible();
    expect(calculator.querySelector('input[type=file]')).toBeNull();
  });

  it('only scans on request and refreshes the current list when the scan finishes', async () => {
    const listed = { ...deck, deck_text: 'Deck\n4 Opt\n56 Island' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view });
    const facts = { rarities: { Opt: 'common' as const }, scan_platform: 'macos' as const, inventory: null };
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValueOnce({ colors: 'U', card_info: {}, crafting: facts })
      .mockResolvedValue({ colors: 'U', card_info: {}, crafting: { ...facts,
        collection: { scanned_at: '2026-12-14', unmapped: 0, owned: { Opt: 3 } },
      } });
    const scan = { job: 'job-id', format: 'scan' as const, detail: 'Scanning', file: null,
      warning: null, unique: null, total: null, duration_seconds: null, error_code: null };
    vi.mocked(startCollectionScan).mockResolvedValue({ ...scan, state: 'running' });
    vi.mocked(fetchCollectionExportJob).mockResolvedValue({ ...scan, state: 'done' });
    render(<DeckFinderPage />);
    await chooseCreator();
    const calculator = within(await screen.findByRole('region', { name: 'Deck crafting calculator' }));
    expect(calculator.queryByRole('group', { name: 'common wildcards' })).toBeNull();
    expect(calculator.queryByRole('button', { name: 'Scan collection' })).toBeNull();
    fireEvent.click(calculator.getByRole('button', { name: 'Check crafting cost' }));
    expect(calculator.getByText(/macOS asks for administrator/)).toBeVisible();
    expect(startCollectionScan).not.toHaveBeenCalled();
    fireEvent.click(calculator.getByRole('button', { name: 'Scan collection' }));
    expect(await screen.findByText(`Last scan ${formatDateTime('2026-12-14')}`)).toBeVisible();
    expect(screen.getByRole('group', { name: 'common wildcards' })).toHaveTextContent('Need 1 · Have —');
    fireEvent.click(screen.getByText('Wild Cards'));
    expect(screen.getByText(/1× Opt/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Rescan collection' })).toBeVisible();
    expect(startCollectionScan).toHaveBeenCalledTimes(1);
    expect(fetchCollectionExportJob).toHaveBeenCalledWith('job-id', expect.any(AbortSignal));
  });

  it('keeps progress visible while browsing, then updates the newly selected deck', async () => {
    const first = { ...deck, deck_text: 'Deck\n4 Opt\n56 Island' };
    const second = { ...deck, name: 'Blue spells', source_url: 'https://example.com/b', deck_text: 'Deck\n3 Negate\n57 Island' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [first, second], view });
    const facts = { rarities: { Negate: 'uncommon' as const }, scan_platform: 'windows' as const, inventory: null };
    const info = { colors: 'U', card_info: {}, crafting: facts };
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValueOnce(info).mockResolvedValueOnce(info)
      .mockResolvedValue({ ...info, crafting: { ...facts, collection: { scanned_at: '2026-12-14', unmapped: 0, owned: { Negate: 2 } } } });
    const scan = { job: 'new-job', format: 'scan' as const, detail: 'Scanning… 38%', file: null,
      warning: null, unique: null, total: null, duration_seconds: null, error_code: null };
    vi.mocked(startCollectionScan).mockResolvedValue({ ...scan, state: 'running' });
    let complete!: () => void;
    vi.mocked(fetchCollectionExportJob).mockImplementation(() => new Promise(resolve => {
      complete = () => resolve({ ...scan, state: 'done', duration_seconds: 12.7 });
    }));
    render(<DeckFinderPage />);
    await chooseCreator();
    fireEvent.click(await screen.findByRole('button', { name: 'Check crafting cost' }));
    fireEvent.click(screen.getByRole('button', { name: 'Scan collection' }));
    expect(await screen.findByRole('progressbar')).toHaveValue(38);
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /Blue spells/ }));
    await screen.findByRole('heading', { name: 'Blue spells' });
    expect(screen.getByText('You can keep browsing.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Scan collection' })).toBeNull();
    expect(fetchDeckFinderCardInfo).toHaveBeenCalledTimes(2);
    await act(async () => complete());
    expect(await screen.findByRole('group', { name: 'uncommon wildcards' })).toHaveTextContent('Need 1');
    expect(screen.getByText('Collection updated in 12.7s.')).toBeVisible();
    expect(fetchDeckFinderCardInfo).toHaveBeenLastCalledWith(second.deck_text, expect.any(AbortSignal), true);
    expect(startCollectionScan).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('tapps.deckFinder.scan')).toBeNull();
  });

  it('resumes an existing scan and retains the previous counts on failure', async () => {
    sessionStorage.setItem('tapps.deckFinder.scan', JSON.stringify({ id: 'existing', started: Date.now() - 12000 }));
    vi.mocked(fetchCollectionExportJob).mockResolvedValue({
      state: 'error', format: 'scan', detail: 'Scan cancelled.', file: null, warning: null, unique: null,
      total: null, duration_seconds: null, error_code: 'permission_denied',
    });
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({ colors: 'U', card_info: {}, crafting: {
      collection: { scanned_at: '2026-12-06', owned: {}, unmapped: 0 },
      rarities: {}, inventory: null, scan_platform: 'macos',
    } });
    render(<DeckFinderPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Scan cancelled.');
    expect(fetchCollectionExportJob).toHaveBeenCalledWith('existing', expect.any(AbortSignal));
    await chooseCreator();
    expect(await screen.findByText(`Last scan ${formatDateTime('2026-12-06')}`)).toBeVisible();
    fireEvent.click(screen.getByText('Wild Cards'));
    expect(screen.getByRole('button', { name: 'Rescan collection' })).toBeEnabled();
    expect(startCollectionScan).not.toHaveBeenCalled();
  });

  it('skips crafting when disabled and still asks for the card costs and colors', async () => {
    localStorage.setItem('tapps.deckFinder.crafting', 'off');
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({ colors: 'G', card_info: {}, crafting: {
      rarities: {}, inventory: null, scan_platform: 'macos',
    } });
    render(<DeckFinderPage />);
    await chooseCreator();
    await waitFor(() => expect(fetchDeckFinderCardInfo).toHaveBeenCalledWith(deck.deck_text, expect.any(AbortSignal), false));
    expect(screen.queryByRole('region', { name: 'Deck crafting calculator' })).toBeNull();
    expect(startCollectionScan).not.toHaveBeenCalled();
  });

  it('keeps all 15 names selectable with the format and date below', async () => {
    const decks = Array.from({ length: 15 }, (_, i) => ({
      ...deck, name: `Deck ${i + 1} with a long title to fit in one row`, source_url: `${deck.source_url}-${i}`,
      cells: { index: String(i + 1), format: 'Standard', date: '12/15/2026' },
    }));
    const columns = ['index', 'name', 'format', 'date'].map((key) => ({ key, label: key }));
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks, view: { ...view, columns } });
    render(<DeckFinderPage />);
    await chooseCreator();
    const table = await screen.findByRole('table', { name: 'Deck Finder results' });
    expect(within(table).getAllByText('Standard')).toHaveLength(15);
    expect(within(table).getAllByText('12/15/2026')).toHaveLength(15);
    const last = within(table).getByRole('button', { name: decks[14].name });
    expect(last).toHaveAttribute('title', decks[14].name);
    fireEvent.click(last);
    await waitFor(() => expect(last).toHaveAttribute('aria-pressed', 'true'));
  });

  it('shows the deck colors beside its name and each card cost, the main deck by type', async () => {
    const listed = { ...deck, colors: 'U', deck_text: 'Deck\n4 Opt (STA) 19\n2 Tolarian Terror\n54 Island\nSideboard\n2 Negate (MOM) 68' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view });
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({
      colors: 'U',
      card_info: {
        Opt: { mana_cost: '{U}', mana_value: 1, type: 'Instant' },
        'Tolarian Terror': { mana_cost: '{6}{U}', mana_value: 7, type: 'Creature' },
        Island: { type: 'Land' },
        Negate: { mana_cost: '{1}{U}', mana_value: 2, type: 'Instant' },
      },
    });
    render(<DeckFinderPage />);
    await chooseCreator();

    const browser = await screen.findByRole('table', { name: 'Deck Finder results' });
    expect(within(browser).getByRole('img', { name: 'Colors: U' })).toBeInTheDocument();
    const detail = await screen.findByRole('complementary', { name: 'Selected deck' });
    expect(fetchDeckFinderCardInfo).toHaveBeenCalledWith(listed.deck_text, expect.any(AbortSignal), true);
    expect(within(detail).getByRole('heading', { level: 3 })).toContainElement(within(detail).getByRole('img', { name: 'Colors: U' }));
    const groups = await within(detail).findAllByRole('list', { name: /\(\d+\)$/ });
    expect(groups.map((list) => list.getAttribute('aria-label'))).toEqual(['Creatures (2)', 'Instants (4)', 'Lands (54)']);
    expect(within(detail).getByLabelText('Mana cost {6}{U}')).toBeInTheDocument();
    expect(within(detail).getByLabelText('Mana cost {1}{U}')).toBeInTheDocument();
  });

  it('replaces a site\'s listed colors with the opened list\'s', async () => {
    const listed = { ...deck, colors: 'URG', deck_text: null };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view });
    vi.mocked(hydrateDeckFinderDeck).mockResolvedValue({ ...listed, colors: 'RG', deck_text: 'Deck\n4 Opt\n56 Mountain' });
    vi.mocked(fetchDeckFinderCardInfo).mockResolvedValue({ colors: 'RG', card_info: {} });
    render(<DeckFinderPage />);
    await chooseCreator();

    const browser = await screen.findByRole('table', { name: 'Deck Finder results' });
    await waitFor(() => expect(within(browser).getByRole('img', { name: 'Colors: R, G' })).toBeInTheDocument());
    expect(within(browser).queryByRole('img', { name: 'Colors: U, R, G' })).not.toBeInTheDocument();
  });

  it('keeps the site order without costs when the card facts cannot be read', async () => {
    const listed = { ...deck, deck_text: 'Deck\n56 Island\n4 Opt' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view });
    vi.mocked(fetchDeckFinderCardInfo).mockRejectedValue(new Error('offline'));
    render(<DeckFinderPage />);
    await chooseCreator();

    const detail = await screen.findByRole('complementary', { name: 'Selected deck' });
    const list = within(detail).getByRole('list', { name: 'Deck cards' });
    await waitFor(() => expect(fetchDeckFinderCardInfo).toHaveBeenCalled());
    expect(within(list).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['56Island', '4Opt']);
    expect(within(detail).queryByRole('img', { name: /^Colors/ })).not.toBeInTheDocument();
  });

  it('opens the first deck in the selected panel and keeps the browser available', async () => {
    const listed = { ...deck, deck_text: 'About\nName Ramp 5 Lands at Once (HGG)\n\nDeck\n4 Opt (STA) 19\n56 Island\nSideboard\n2 Negate (MOM) 68' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [listed], view });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<DeckFinderPage />);
    await chooseCreator();
    const panel = await screen.findByRole('complementary', { name: 'Selected deck' });
    expect(within(panel).getByRole('heading', { name: 'Ramp 5 Lands at Once (HGG)' })).toBeInTheDocument();
    expect(within(panel).getByText('Standard · 60 cards')).toBeInTheDocument();
    expect(within(panel).queryByText('Selected deck')).not.toBeInTheDocument();
    expect(within(panel).queryByText(/card names/)).not.toBeInTheDocument();
    expect(within(panel).getByRole('list', { name: 'Deck cards' })).toHaveTextContent('4Opt56Island');
    expect(within(panel).getByRole('list', { name: 'Sideboard cards' })).toHaveTextContent('2Negate');
    expect(screen.getByRole('region', { name: 'Deck Finder results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: deck.name })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(panel).getByRole('button', { name: 'Export to Arena' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(listed.deck_text?.replace('\nSideboard', '\n\nSideboard')));
  });

  it('keeps the new deck loading when an older creator hydration finishes', async () => {
    let finishOld!: (value: DeckFinderDeck) => void;
    let finishNew!: (value: DeckFinderDeck) => void;
    const old = { ...deck, deck_text: null };
    const newer = { ...deck, name: 'Sloth Brew', source_url: sources[1].url, deck_text: null };
    vi.mocked(startDeckFinderFetch).mockResolvedValueOnce({ done: true, decks: [old], view });
    vi.mocked(hydrateDeckFinderDeck)
      .mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishNew = resolve; }));
    render(<DeckFinderPage />);
    await chooseCreator();
    await waitFor(() => expect(hydrateDeckFinderDeck).toHaveBeenCalledTimes(1));
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [newer], view });
    fireEvent.click(within(screen.getByRole('group', { name: 'Creators' })).getByRole('button', { name: 'Sloth' }));
    await waitFor(() => expect(hydrateDeckFinderDeck).toHaveBeenCalledTimes(2));
    await act(async () => { finishOld({ ...old, deck_text: 'Deck\n60 Forest' }); });
    const panel = screen.getByRole('complementary', { name: 'Selected deck' });
    expect(within(panel).getByRole('heading', { name: 'Sloth Brew' })).toBeInTheDocument();
    expect(within(panel).getByRole('status')).toHaveTextContent('Loading deck list');
    expect(within(panel).queryByText('Forest')).not.toBeInTheDocument();
    await act(async () => { finishNew({ ...newer, deck_text: 'Deck\n60 Island' }); });
    expect(within(panel).getByText('Island')).toBeInTheDocument();
    expect(within(panel).queryByRole('status')).not.toBeInTheDocument();
  });

  it('opens the site picker without fetching sources or decks', async () => {
    const moxfield = {
      ...youtube, key: 'moxfield', display_name: 'moxfield.com',
      description: 'Full details about the public creator decks.',
    };
    vi.mocked(fetchDeckFinderProviders).mockResolvedValue([moxfield, youtube]);
    render(<DeckFinderPage />);
    const site = await screen.findByRole('button', { name: /moxfield\.com\s*Creators/ });
    expect(site).toHaveAttribute('title', moxfield.description);
    expect(screen.getByRole('button', { name: /youtube\.com\s*Creators/ })).toBeInTheDocument();
    expect(fetchDeckFinderSources).not.toHaveBeenCalled();
    expect(startDeckFinderFetch).not.toHaveBeenCalled();
  });

  it('fits the provider cards and shows only a Creators picker', async () => {
    render(<DeckFinderPage />);
    await chooseCreator('Sloth');
    expect(screen.queryByRole('group', { name: 'Match format' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /All \(/ })).not.toBeInTheDocument();
    expect(startDeckFinderFetch).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'youtube', format: 'any', source_name: 'Sloth', source_url: sources[1].url,
    }));
  });

  it('shows a simple loading message without a progress bar and exports without hydration', async () => {
    let finish!: (value: DeckFinderJobStatus) => void;
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ job: 'youtube-job' });
    vi.mocked(fetchDeckFinderJob).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<DeckFinderPage />);
    await chooseCreator();
    expect(await screen.findByRole('status')).toHaveTextContent('Checking the latest 15 YouTube videos for decklists…');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await waitFor(() => expect(fetchDeckFinderJob).toHaveBeenCalled());
    await act(async () => { finish({ status: 'done', decks: [deck], view }); });
    fireEvent.click(await screen.findByRole('button', { name: deck.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Export to Arena' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(deck.deck_text));
    expect(hydrateDeckFinderDeck).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Source' })).toHaveAttribute('href', deck.source_url);
  });

  it('retains the completed table during a YouTube refresh', async () => {
    render(<DeckFinderPage />);
    await chooseCreator();
    expect(await screen.findByRole('button', { name: deck.name })).toBeInTheDocument();
    vi.mocked(startDeckFinderFetch).mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(screen.getByRole('button', { name: deck.name })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Checking the latest 15 YouTube videos');
    expect(startDeckFinderFetch).toHaveBeenLastCalledWith(expect.objectContaining({ refresh: true }));
  });

  it('links to Settings when all YouTube creators are removed', async () => {
    vi.mocked(fetchDeckFinderSources).mockResolvedValue([]);
    render(<DeckFinderPage />);
    fireEvent.click(await screen.findByRole('button', { name: /youtube\.com\s*Creators/ }));
    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute('href', '#/settings');
    expect(startDeckFinderFetch).not.toHaveBeenCalled();
  });

  it('does not replace a newly selected creator with an older completed job', async () => {
    let finish!: (value: DeckFinderJobStatus) => void;
    vi.mocked(startDeckFinderFetch).mockResolvedValueOnce({ job: 'old' });
    vi.mocked(fetchDeckFinderJob).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<DeckFinderPage />);
    await chooseCreator();
    await waitFor(() => expect(fetchDeckFinderJob).toHaveBeenCalled());
    const newer = { ...deck, name: 'Sloth Deck', source_url: 'https://www.youtube.com/watch?v=OVM43LPOhD4' };
    vi.mocked(startDeckFinderFetch).mockResolvedValue({ done: true, decks: [newer], view });
    fireEvent.click(within(screen.getByRole('group', { name: 'Creators' })).getByRole('button', { name: 'Sloth' }));
    expect(await screen.findByRole('button', { name: 'Sloth Deck' })).toBeInTheDocument();
    await act(async () => { finish({ status: 'done', decks: [deck], view }); });
    expect(screen.queryByRole('button', { name: deck.name })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sloth Deck' })).toBeInTheDocument();
  });
});


it('saves a selected Deck Finder list to the general library', async () => {
  vi.mocked(importManagedDeck).mockResolvedValue({ id: 'saved-id' } as Awaited<ReturnType<typeof importManagedDeck>>);
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  fireEvent.click(screen.getByRole('button', { name: 'Save to collection' }));
  expect(importManagedDeck).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Unsorted' }));
  await waitFor(() => expect(importManagedDeck).toHaveBeenCalledWith(deck.deck_text, 'Ramp 5 Lands at Once (HGG)', 'Standard', undefined, null));
  expect(await screen.findByText(/Deck saved to Unsorted/)).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Open Deck Manager' })).toHaveAttribute('href', '#/deck-manager');
});

it('adds the chosen list directly to Arena once and monitors the result without clipboard use', async () => {
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: false, busy: false, decks: [], limit: null, limit_reached: null, deck_screen_open: false, message: '' });
  vi.mocked(addDeckToArena).mockResolvedValue({ job_id: 'native-import' });
  vi.mocked(fetchNativeDeckJob).mockResolvedValue({ state: 'done', detail: 'Completed.', result: { action: 'add', count: 1 } });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add to Arena' }));
  await waitFor(() => expect(addDeckToArena).toHaveBeenCalledExactlyOnceWith(deck.deck_text, 'Ramp 5 Lands at Once (HGG)', 'Standard'));
  expect(await screen.findByRole('status')).toHaveTextContent('Deck added to Arena');
  expect(screen.getByRole('button', { name: 'Added to Arena' })).toBeDisabled();
  expect(importManagedDeck).not.toHaveBeenCalled();
});

it('tells the user to return to Arena’s Decks screen instead of opening Deck Manager', async () => {
  const reason = 'Arena isn’t on its Decks screen. Go to Decks in Arena, outside a match, then try again.';
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: false, busy: false, decks: [], limit: 100, limit_reached: false, deck_screen_open: false, message: '' });
  vi.mocked(addDeckToArena).mockResolvedValue({ job_id: 'not-on-decks' });
  vi.mocked(fetchNativeDeckJob).mockResolvedValue({ state: 'error', detail: reason });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  expect(screen.getByText('Arena must be on its Decks screen')).not.toHaveClass('deckfinder-manager-hint-alert');
  fireEvent.click(await screen.findByRole('button', { name: 'Add to Arena' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(reason);
  expect(screen.queryByRole('link', { name: 'Open Deck Manager' })).not.toBeInTheDocument();
  expect(screen.getByText('Arena must be on its Decks screen')).toHaveClass('deckfinder-manager-hint-alert');
});

it.each([{ in_game: true }])('blocks direct adds while a game is active', async (guard) => {
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: true, busy: false, decks: [], limit: 100, limit_reached: false, deck_screen_open: true, message: '', ...guard });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  expect(await screen.findByRole('button', { name: 'Add to Arena' })).toBeDisabled();
  expect(addDeckToArena).not.toHaveBeenCalled();
});

it('adds a previously saved deck using the same library entry and selected collection', async () => {
  vi.mocked(fetchDeckLibrary).mockResolvedValue({ collections: [{ id: 'green', name: 'Green' }], decks: [], capabilities: { arena_transfers: false, native_section: false, capacity: null, message: '' } });
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: false, busy: false, decks: [], limit: 100, limit_reached: false, deck_screen_open: true, message: '' });
  vi.mocked(importManagedDeck).mockResolvedValue({ id: 'saved-id' } as Awaited<ReturnType<typeof importManagedDeck>>);
  vi.mocked(addDeckToArena).mockResolvedValue({ job_id: 'add-job' });
  vi.mocked(fetchNativeDeckJob).mockResolvedValue({ state: 'running', detail: 'Preparing…', progress: { completed: 0, total: 1 } });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save to collection' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Green' }));
  await screen.findByText(/Deck saved to Green/);
  expect(importManagedDeck).toHaveBeenCalledWith(deck.deck_text, 'Ramp 5 Lands at Once (HGG)', 'Standard', undefined, 'green');
  fireEvent.click(screen.getByRole('button', { name: 'Add to Arena' }));
  await waitFor(() => expect(addDeckToArena).toHaveBeenCalledExactlyOnceWith(deck.deck_text, 'Ramp 5 Lands at Once (HGG)', 'Standard', 'saved-id', 'green'));
  expect(await screen.findByRole('progressbar')).toHaveAttribute('value', '0');
});

it('reads Deck Manager only once a deck is open, and pauses while the tab is hidden', async () => {
  render(<DeckFinderPage />);
  await chooseCreator();
  expect(fetchNativeDeckStatus).not.toHaveBeenCalled();
  expect(fetchDeckLibrary).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  await waitFor(() => expect(fetchNativeDeckStatus).toHaveBeenCalledTimes(1));
  expect(fetchDeckLibrary).not.toHaveBeenCalled();

  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  try {
    visibility.mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(fetchNativeDeckStatus).toHaveBeenCalledTimes(2));
  } finally {
    visibility.mockRestore();
  }
});

it('searches collections in the save picker', async () => {
  vi.mocked(fetchDeckLibrary).mockResolvedValue({ collections: [{ id: 'green', name: 'Green' }, { id: 'brawl', name: 'Brawl decks' }], decks: [], capabilities: { arena_transfers: false, native_section: false, capacity: null, message: '' } });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  fireEvent.click(screen.getByRole('button', { name: 'Save to collection' }));
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Search collections' }), { target: { value: 'braw' } });
  expect(screen.getByRole('button', { name: 'Brawl decks' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Green' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Unsorted' })).not.toBeInTheDocument();
});

it('explains that a pending transfer pauses direct adds', async () => {
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: true, busy: false, decks: [], limit: 100, limit_reached: false, deck_screen_open: true, message: '', pending_transfers: [{ id: 't', action: 'restore', phase: 'uncertain', deck_id: 'd' }] });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  expect(await screen.findByRole('button', { name: 'Add to Arena' })).toBeDisabled();
  expect(screen.getByText(/paused until an interrupted transfer is reconciled/)).toBeInTheDocument();
});

it('reads the exported Arena name, falling back to the listed name', () => {
  expect(exportedDeckName('About\nName Rakdos Lizards (Ash)\n\nDeck\n4 Forest', 'Rakdos Lizards')).toBe('Rakdos Lizards (Ash)');
  expect(exportedDeckName('Deck\n4 Forest', 'Rakdos Lizards')).toBe('Rakdos Lizards');
});

it('lets Add to Arena check again when the slots were full at the last check', async () => {
  vi.mocked(fetchNativeDeckStatus).mockResolvedValue({ available: true, connected: true, busy: false, decks: [], limit: 100, limit_reached: true, deck_screen_open: true, message: '' });
  vi.mocked(addDeckToArena).mockResolvedValue({ job_id: 'add-job' });
  vi.mocked(fetchNativeDeckJob).mockResolvedValue({ state: 'running', detail: 'Reading Arena’s current decks…' });
  render(<DeckFinderPage />);
  await chooseCreator();
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
  expect(await screen.findByText(/were full when last checked/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add to Arena' }));
  await waitFor(() => expect(addDeckToArena).toHaveBeenCalledOnce());
});
