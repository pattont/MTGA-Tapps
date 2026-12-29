import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDetail, MatchupName, MatchupOwnDeck, MatchupRecentGame, SnapshotFilters } from '../api';
import { fetchMatchupDetail, MatchupNotFoundError } from '../api';
import { formatDate, formatDateTime } from '../format';
import { makeRecentGameColumns } from '../recentGameColumns';
import { cellTint } from '../opponentGrid';
import { MatchupFocus } from './MatchupFocus';
import { fetchSideboardPlan } from '../sideboardApi';

vi.mock('../sideboardApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../sideboardApi')>(),
  fetchSideboardPlan: vi.fn(),
}));

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchMatchupDetail: vi.fn() };
});

const fetchDetail = vi.mocked(fetchMatchupDetail);

function detail(overrides: Partial<MatchupDetail> = {}): MatchupDetail {
  return {
    opponent_deck: 'Lifegain',
    colors: 'W',
    source: 'list',
    games: 56,
    wins: 25,
    losses: 31,
    win_rate: (100 * 25) / 56,
    last_faced: '2026-11-23T20:15:00',
    play: { wins: 12, losses: 20 },
    draw: { wins: 13, losses: 11 },
    ranked: { games: 56, wins: 25, losses: 31 },
    unranked: { games: 0, wins: 0, losses: 0 },
    bo1: { games: 56, wins: 25, losses: 31 },
    bo3: { games: 0, wins: 0, losses: 0 },
    game1: { games: 0, wins: 0, losses: 0 },
    game2: { games: 0, wins: 0, losses: 0 },
    game3: { games: 0, wins: 0, losses: 0 },
    bo3_matches: { matches: 0, wins: 0, losses: 0 },
    cards: [
      { display_name: 'Hinterland Sanctifier', type_category: 'Creature', games: 44 },
      { display_name: "Ajani's Pridemate", type_category: 'Creature', games: 19 },
    ],
    recent: [
      latestGame('game-1', '2026-11-23T20:15:00', 'Golgari Annex', 'win', 1, { opponent_deck: 'Orzhov Lifegain', total_turns: 9 }),
      latestGame('game-2', '2026-11-22T19:00:00', 'Mono Black Skellies', 'loss', 0, { opponent_deck: 'Mono-White Lifegain', total_turns: 12 }),
      latestGame('game-3', '2026-11-21T18:00:00', 'Azorius Artifacts', 'loss', null, { opponent_deck: 'Orzhov Lifegain', total_turns: 7 }),
    ],
    decks: OWN_DECKS,
    ...overrides,
  };
}

/** A latest game as the tracker sends it: an All Games row with the opponent's deck name. */
function latestGame(
  id: string,
  startedAt: string,
  deck: string,
  outcome: string,
  wentFirst: number | null,
  extra: Partial<MatchupRecentGame> = {},
): MatchupRecentGame {
  return {
    game_id: id,
    match_id: `match-${id}`,
    game_number: 1,
    started_at: startedAt,
    deck_name: deck,
    format_label: 'Standard Best-of-1 (Ranked)',
    best_of: 1,
    outcome,
    mulligans: 0,
    went_first: wentFirst,
    duration_seconds: 600,
    total_turns: 9,
    cards_seen: 16,
    lands_seen: 7,
    land_seen_pct: 43.75,
    flood_reasons: [],
    is_flood: false,
    is_screw: false,
    is_land_streak: false,
    opp_colors: 'WB',
    deck_colors: 'BG',
    ...extra,
  };
}

function ownRow(deck: string, wins: number, losses: number, games = wins + losses): MatchupOwnDeck {
  return { deck_name: deck, games, wins, losses, win_rate: wins + losses ? (100 * wins) / (wins + losses) : null };
}

const OWN_DECKS = [ownRow('Azorius Artifacts', 2, 2), ownRow('Mono Black Skellies', 2, 5), ownRow('Golgari Annex', 4, 2)];
const FILTERS: SnapshotFilters = {};

interface Deferred {
  resolve: (value: MatchupDetail) => void;
  reject: (error: unknown) => void;
}

/** Each call waits until the test settles it; the abort signal is ignored on purpose. */
function deferCalls(): Deferred[] {
  const calls: Deferred[] = [];
  fetchDetail.mockImplementation(
    () =>
      new Promise<MatchupDetail>((resolve, reject) => {
        calls.push({ resolve, reject });
      }),
  );
  return calls;
}

function renderFocus(props: Partial<Parameters<typeof MatchupFocus>[0]> = {}) {
  const onNotFound = vi.fn();
  const result = render(
    <MatchupFocus opponentDeck="Lifegain" filters={FILTERS} backHref="#opponents" onNotFound={onNotFound} {...props} />,
  );
  return { ...result, onNotFound };
}

function focusElement(props: Partial<Parameters<typeof MatchupFocus>[0]> = {}) {
  return <MatchupFocus opponentDeck="Lifegain" filters={FILTERS} backHref="#opponents" {...props} />;
}

function nameAction() {
  return vi.fn((entry: MatchupName) => <button type="button">{`Rename ${entry.name} (${entry.games})`}</button>);
}

async function renderLoaded(body: MatchupDetail = detail(), props: Partial<Parameters<typeof MatchupFocus>[0]> = {}) {
  fetchDetail.mockResolvedValue(body);
  const rendered = renderFocus(props);
  await screen.findAllByText(/in 56 games|in \d+ games?$/);
  return rendered;
}

/** A header stat (On the play / On the draw) or a record card, by its label. */
function tile(label: string): HTMLElement {
  const heading = screen.getByText(label, { selector: '.matchup-focus-tile-label' });
  return heading.closest('.matchup-focus-headstat, .matchup-card') as HTMLElement;
}

/** A Bo3 game cell, by its label. */
function gameCell(label: string): HTMLElement {
  return screen.getByText(label, { selector: '.matchup-game-cell-label' }).closest('.matchup-game-cell') as HTMLElement;
}

const BO3_MIXED: Partial<MatchupDetail> = {
  bo1: { games: 53, wins: 24, losses: 29 },
  bo3: { games: 3, wins: 1, losses: 2 },
  bo3_matches: { matches: 1, wins: 0, losses: 1 },
  game1: { games: 1, wins: 1, losses: 0 },
  game2: { games: 1, wins: 0, losses: 1 },
  game3: { games: 1, wins: 0, losses: 1 },
};

beforeEach(() => {
  fetchDetail.mockReset();
});

afterEach(() => {
  sessionStorage.clear();
});

describe('MatchupFocus', () => {
  it('pages your decks with the simple pager, as befits a side box', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ownRow(`Deck ${String(index + 1).padStart(2, '0')}`, 1, 0));
    await renderLoaded(detail({ decks: many }));

    const pager = screen.getByRole('navigation', { name: 'Your decks against Lifegain pagination' });
    expect(within(pager).getByText('Page 1 of 2')).toBeInTheDocument();
    expect(within(pager).getByRole('button', { name: 'Next page' })).toBeInTheDocument();
    expect(within(pager).queryByRole('button', { name: 'First page' })).not.toBeInTheDocument();
    expect(within(pager).queryByRole('button', { name: 'Page 2' })).not.toBeInTheDocument();
  });

  it('heads the page with the way back to the Matchups section', async () => {
    await renderLoaded();
    const back = screen.getByRole('link', { name: '← Back to Matchups' });
    expect(back).toHaveAttribute('href', '#opponents');
    expect(screen.getByRole('heading', { level: 2, name: 'Lifegain' })).toBeInTheDocument();
    expect(screen.getByText('Opponent deck', { selector: '.detail-eyebrow' })).toBeInTheDocument();
    // The page leaves keyboard focus where the browser put it.
    expect(back).not.toHaveFocus();
  });

  it('names your deck when the filters carry it', async () => {
    await renderLoaded(detail(), { filters: { deck: 'Golgari Annex', days: 30 }, showOwnDecks: false });
    const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
    expect(within(header).getByRole('link', { name: 'Golgari Annex' })).toHaveAttribute('href', '#/deck/Golgari%20Annex');
    expect(fetchDetail.mock.calls[0][1]).toEqual({ deck: 'Golgari Annex', days: 30 });
  });

  it('heads the view with the deck, its record and when it was last faced', async () => {
    await renderLoaded();
    const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
    expect(within(header).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();
    expect(within(header).getByText('Meta list')).toBeInTheDocument();
    expect(within(header).getByText(`Last faced ${formatDate('2026-11-23T20:15:00')}`)).toBeInTheDocument();
    expect(within(header).getByText('45%')).toBeInTheDocument();
    expect(within(header).getByText('25–31 in 56 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
  });

  it('puts On the play and On the draw in the header, left of the overall rate, and not in the cards', async () => {
    await renderLoaded(detail({ play: { wins: 12, losses: 20 }, draw: { wins: 0, losses: 0 } }));
    const header = document.querySelector('.matchup-focus-header') as HTMLElement;
    const stats = within(header).getAllByText(/^On the (play|draw)$/);
    expect(stats.map((label) => label.textContent)).toEqual(['On the play', 'On the draw']);
    // Before the overall rate in reading order.
    const summary = header.querySelector('.matchup-focus-summary') as HTMLElement;
    expect(stats[1].compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(tile('On the play')).getByText('38%')).toBeInTheDocument();
    expect(within(tile('On the play')).getByText('12–20')).toBeInTheDocument();
    expect(tile('On the play')).toHaveClass('matchup-focus-headstat-play');
    // Their old empty text, no dash.
    expect(within(tile('On the draw')).getByText('No games')).toBeInTheDocument();
    expect(within(tile('On the draw')).queryByText('—')).toBeNull();
    expect(document.querySelector('.matchup-focus-strip .matchup-focus-headstat')).toBeNull();
  });

  it('groups Ranked and Casual together and compares Best-of-1 with Best-of-3', async () => {
    await renderLoaded(detail({ ...BO3_MIXED, ranked: { games: 40, wins: 20, losses: 20 }, unranked: { games: 16, wins: 5, losses: 11 } }));
    const rows = [...document.querySelectorAll('.matchup-focus-strip > .matchup-card-row')];
    expect(rows).toHaveLength(2);
    const labels = rows.map((row) =>
      [...row.children].map((card) => card.querySelector('.matchup-card-summary .matchup-focus-tile-label')?.textContent),
    );
    expect(labels).toEqual([
      ['Ranked', 'Casual'],
      ['Best-of-1', 'Best-of-3'],
    ]);
    expect(within(tile('Ranked')).getByText('50%')).toBeInTheDocument();
    expect(tile('Ranked')).toHaveTextContent('20–20 in 40 games');
    expect(tile('Casual')).toHaveTextContent('31%5–11 in 16 games');
    // One word across the app (Deck Manager, the Stream Kit), with what it covers on hover.
    expect(screen.getByText('Casual', { selector: '.matchup-focus-tile-label' })).toHaveAttribute(
      'title',
      'Casual (unranked queues and events)',
    );
    expect(screen.queryByText('Unranked')).toBeNull();
    expect(tile('Best-of-1')).toHaveTextContent('45%24–29 in 53 games');
    // Every card with games carries the win/loss bar.
    for (const label of ['Ranked', 'Casual', 'Best-of-1', 'Best-of-3']) {
      expect(tile(label).querySelector('.win-rate-track.matchup-card-bar')).not.toBeNull();
    }
  });

  it('shows a bracketed rate in a card at the normal colour, not the faint style', async () => {
    await renderLoaded(detail({ ...BO3_MIXED }));
    const rate = within(tile('Best-of-3')).getByText('(33%)');
    expect(rate).toHaveClass('low-sample');
    expect(rate.closest('.matchup-card-rate')).not.toBeNull();
  });

  it('labels a single queue in the header without repeating the record or an empty tile', async () => {
    await renderLoaded(detail());
    expect(screen.getByText('Ranked').closest('.matchup-focus-header')).toBeInTheDocument();
    expect(screen.queryByText('Casual')).toBeNull();
    expect(document.querySelector('.matchup-focus-strip')).toBeNull();
  });

  it('shows no Best-of-1 / Best-of-3 row when every game is Bo1', async () => {
    await renderLoaded(detail());
    expect(screen.queryByText('Best-of-1')).toBeNull();
    expect(screen.queryByText('Best-of-3')).toBeNull();
    expect(screen.queryByText('Game 1')).toBeNull();
    expect(document.querySelector('.matchup-focus-formats')).toBeNull();
  });

  it('puts games 1 to 3 inside the Best-of-3 card, each with its record first, then the rate', async () => {
    await renderLoaded(detail({ ...BO3_MIXED }));
    const formats = document.querySelector('.matchup-focus-formats') as HTMLElement;
    expect(formats).not.toHaveClass('matchup-focus-formats-bo3-only');
    const card = screen.getByRole('region', { name: 'Best-of-3' });
    expect(card).toHaveClass('matchup-card');
    expect(card).toHaveTextContent('1–2 in 3 games');
    expect(card).toHaveTextContent('0–1 in matches');
    const games = within(card).getByRole('group', { name: 'Best-of-3 games by game number' });
    expect([...games.querySelectorAll('.matchup-game-cell-label')].map((label) => label.textContent)).toEqual([
      'Game 1',
      'Game 2',
      'Game 3',
    ]);
    // In the card's body beside its summary, not in a row of their own.
    expect(games.parentElement).toHaveClass('matchup-card-bo3-body');
    const first = gameCell('Game 1');
    expect(first.querySelector('.matchup-game-cell-record')).toHaveTextContent('1–0');
    expect(first.querySelector('.matchup-game-cell-rate')).toHaveTextContent('(100%)');
    expect([...first.children].map((child) => child.className)).toEqual([
      'matchup-game-cell-label',
      'matchup-game-cell-record',
      'matchup-game-cell-rate',
    ]);
  });

  it('tints each game cell by its record with the Opponents grid tint', async () => {
    await renderLoaded(
      detail({
        ...BO3_MIXED,
        game1: { games: 6, wins: 5, losses: 1 },
        game2: { games: 1, wins: 0, losses: 1 },
        game3: { games: 2, wins: 1, losses: 1 },
      }),
    );
    expect(gameCell('Game 1')).toHaveClass('tint-win');
    expect(gameCell('Game 2')).toHaveClass('tint-loss');
    expect(gameCell('Game 3')).toHaveClass('tint-even');
    // Strength as the grid works it out: full at five decided games, faint over one.
    const strength = (label: string) => Number(gameCell(label).style.getPropertyValue('--tint-strength'));
    expect(strength('Game 1')).toBeCloseTo(cellTint({ games: 6, wins: 5, losses: 1 }).strength);
    expect(strength('Game 2')).toBeCloseTo(cellTint({ games: 1, wins: 0, losses: 1 }).strength);
  });

  it('shows an empty game cell as its label and a dim dash, No games only as its name', async () => {
    await renderLoaded(
      detail({
        bo1: { games: 55, wins: 25, losses: 30 },
        bo3: { games: 1, wins: 0, losses: 1 },
        bo3_matches: { matches: 1, wins: 0, losses: 1 },
        game1: { games: 1, wins: 0, losses: 1 },
      }),
    );
    for (const label of ['Game 2', 'Game 3']) {
      const cell = gameCell(label);
      expect(cell).toHaveClass('matchup-game-cell-empty');
      expect(cell).not.toHaveClass('tint-loss');
      expect(cell).toHaveAttribute('title', 'No games');
      expect(within(cell).getByText('—')).toHaveAttribute('aria-hidden', 'true');
      expect(within(cell).getByText('No games')).toHaveClass('visually-hidden');
    }
    expect(screen.getByRole('region', { name: 'Best-of-3' })).toHaveTextContent('0–1 in matches');
  });

  it('shows the Best-of-3 card alone, full width, when every game is Bo3', async () => {
    await renderLoaded(
      detail({
        bo1: { games: 0, wins: 0, losses: 0 },
        bo3: { games: 56, wins: 25, losses: 31 },
        bo3_matches: { matches: 24, wins: 10, losses: 12 },
        game1: { games: 24, wins: 12, losses: 12 },
        game2: { games: 24, wins: 10, losses: 14 },
        game3: { games: 8, wins: 3, losses: 5 },
      }),
    );
    const formats = document.querySelector('.matchup-focus-formats') as HTMLElement;
    expect(formats).toHaveClass('matchup-focus-formats-bo3-only');
    expect(formats.children).toHaveLength(1);
    expect(screen.queryByText('Best-of-1')).toBeNull();
    // The game strip stays in the card.
    expect(within(screen.getByRole('region', { name: 'Best-of-3' })).getByRole('group', { name: 'Best-of-3 games by game number' })).toBeInTheDocument();
    // Two matches left level count as matches, neither side's.
    expect(screen.getByRole('region', { name: 'Best-of-3' })).toHaveTextContent('10–12 in 24 matches');
  });

  it('shows only play and draw for an older tracker without the splits', async () => {
    const old = detail();
    for (const key of ['ranked', 'unranked', 'bo1', 'bo3', 'game1', 'game2', 'game3', 'bo3_matches'] as const) {
      delete old[key];
    }
    await renderLoaded(old);
    expect(screen.queryByText('Ranked')).toBeNull();
    expect(screen.queryByText('Best-of-3')).toBeNull();
    expect(document.querySelector('.matchup-focus-strip')).toBeNull();
    expect(tile('On the play')).toBeInTheDocument();
  });

  it('lists your decks against it, most games first, every column sorting', async () => {
    const user = userEvent.setup();
    await renderLoaded();
    expect(screen.getByRole('heading', { name: 'Your decks against it' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Your decks against Lifegain' });
    const deckNames = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent);

    expect(deckNames()).toEqual(['Mono Black Skellies', 'Golgari Annex', 'Azorius Artifacts']);
    const skellies = within(table).getAllByRole('row')[1];
    expect(within(skellies).getByRole('link', { name: 'Mono Black Skellies' })).toBeInTheDocument();
    expect(within(skellies).getByText('7')).toBeInTheDocument();
    expect(within(skellies).getByText('2–5')).toBeInTheDocument();
    expect(within(skellies).getByText('29%')).toBeInTheDocument();
    // Four decided games: the rate is faint and bracketed.
    expect(within(within(table).getAllByRole('row')[3]).getByText('(50%)')).toHaveClass('low-sample');

    await user.click(within(table).getByRole('button', { name: /Win rate/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Azorius Artifacts', 'Golgari Annex']);
    await user.click(within(table).getByRole('button', { name: /Record/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Azorius Artifacts', 'Golgari Annex']);
    await user.click(within(table).getByRole('button', { name: /Your deck/ }));
    expect(deckNames()).toEqual(['Azorius Artifacts', 'Golgari Annex', 'Mono Black Skellies']);
    await user.click(within(table).getByRole('button', { name: /Games/ }));
    expect(deckNames()).toEqual(['Azorius Artifacts', 'Golgari Annex', 'Mono Black Skellies']);
    await user.click(within(table).getByRole('button', { name: /Games/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Golgari Annex', 'Azorius Artifacts']);
  });

  it('leaves out your decks when told to (the filters name your deck)', async () => {
    await renderLoaded(detail(), { showOwnDecks: false });
    expect(screen.queryByRole('heading', { name: 'Your decks against it' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Your decks against Lifegain' })).toBeNull();
    // The cards then take their row alone.
    expect(document.querySelector('.matchup-focus-columns')).toHaveClass('matchup-focus-columns-single');
  });

  it('lists what they played as N of M games', async () => {
    await renderLoaded();
    const list = screen.getByRole('list', { name: 'What they played against you' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole('link', { name: 'Hinterland Sanctifier' })).toBeInTheDocument();
    expect(within(items[0]).getByText('Creature')).toBeInTheDocument();
    expect(within(items[0]).getByText('44 of 56 games')).toBeInTheDocument();
    expect(within(items[1]).getByText('19 of 56 games')).toBeInTheDocument();
  });

  it('compares game one with the post-board games and keeps the recorded sample sizes', async () => {
    await renderLoaded(detail({
      ...BO3_MIXED,
      insights: { avg_turns: 19, turn_games: 53, mulliganed: 9, mulligan_games: 51 },
    }));
    expect(screen.getByText('19 turns')).toBeVisible();
    expect(screen.getByText('Across 53 games')).toBeVisible();
    expect(screen.getByText('9 of 51 games')).toBeVisible();
    expect(screen.getByText('Before boarding').parentElement).toHaveTextContent('1–0');
    expect(screen.getByText('After boarding').parentElement).toHaveTextContent('0–2');
  });

  it('previews only saved swaps for the selected deck and plan group', async () => {
    vi.mocked(fetchSideboardPlan).mockResolvedValueOnce({
      ready: true,
      plan: {
        own_deck: 'Mono Black', own_deck_id: null, opponent: 'Lifegain', opponent_kind: 'group', side: 'any',
        base_main_count: 60, decklist_digest: null, created_at: null, updated_at: null,
        cards_in: [{ name: 'Duress', quantity: 2 }], cards_out: [{ name: 'Opt', quantity: 2 }],
        note: 'Private plan note',
      },
    });
    await renderLoaded(detail({ plan_group: 'Lifegain' }), {
      filters: { deck: 'Mono Black' }, tabHash: (tab) => '#/' + tab,
    });
    expect(fetchSideboardPlan).toHaveBeenCalledWith('Lifegain', 'Mono Black', null, expect.any(AbortSignal));
    expect(await screen.findByText('+2 Duress')).toBeVisible();
    expect(screen.getByText('−2 Opt')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open guide' })).toHaveAttribute('href', '#/sideboard');
    expect(screen.queryByText('Private plan note')).toBeNull();
  });

  it('groups a Bo3 and links the individual games in play order', async () => {
    const recent = [3, 2, 1].map((n) => latestGame(
      'g' + n, `2026-12-20T12:0${n}:00`, 'Mono Black', n === 2 ? 'loss' : 'win', n === 2 ? 0 : 1,
      { game_number: n, best_of: 3, match_id: 'one', match_wins: 2, match_losses: 1, match_result: 'win' },
    ));
    await renderLoaded(detail({ recent }), { selfHash: '#/matchup/Lifegain' });
    const table = screen.getByRole('table', { name: 'Latest games against this opponent deck' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(table.querySelector('.mu-results')).toHaveTextContent('WLW');
    expect(within(table).getByRole('link', { name: 'Game 2 · Loss' })).toHaveAttribute(
      'href', '#/game/g2?return=%23%2Fmatchup%2FLifegain',
    );
    await userEvent.setup().click(within(table).getByRole('button', { expanded: false }));
    expect(table.querySelectorAll('.subrow-link')).toHaveLength(3);
    expect(table).toHaveTextContent('Match record: 2–1');
  });

  it('reports missing spells even with a short history', async () => {
    await renderLoaded(detail({ games: 2, wins: 1, losses: 1, cards: [] }));
    expect(screen.getByText('No nonland cards seen yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'What they played against you' })).toBeNull();
  });

  it('says when a deck faced 3 times or more showed no nonland cards', async () => {
    await renderLoaded(detail({ games: 3, wins: 2, losses: 1, cards: [] }));
    expect(screen.getByText('No nonland cards seen yet.')).toBeInTheDocument();
    expect(screen.queryByText('Shown after 3 games against this deck.')).toBeNull();
  });

  it('shows the latest games full width with the Recent Games columns, each game linking back here', async () => {
    await renderLoaded(detail(), { selfHash: '#/matchup/Lifegain?days=30' });
    const section = screen.getByRole('region', { name: 'Latest games' });
    // A row of its own, not beside the cards.
    expect(section.parentElement).toHaveClass('matchup-focus');
    const table = within(section).getByRole('table', { name: 'Latest games against this opponent deck' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent?.replace(/[↕↑↓]/g, '').trim());
    // The Overview's Recent Games columns, in their order; an exact name adds no deck column.
    expect(headers).toEqual(
      makeRecentGameColumns({ returnHash: '#x' }).map((column) => column.header),
    );
    expect(headers).not.toContain('Opp Deck');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const first = within(rows[0]).getByRole('link', { name: formatDateTime('2026-11-23T20:15:00') });
    expect(first).toHaveAttribute('href', `#/game/game-1?return=${encodeURIComponent('#/matchup/Lifegain?days=30')}`);
    expect(rows[0]).toHaveTextContent('Golgari Annex');
    expect(rows[0]).toHaveTextContent('Win');
    expect(rows[0]).toHaveTextContent('7 (44%)');
    expect(within(rows[0]).getByText('Play')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Draw')).toBeInTheDocument();
    // 56 games in view, 3 shown.
    expect(section).toHaveTextContent('Latest 3 of 56 games');
  });

  it('sorts the latest games by any column, one row a game', async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const table = screen.getByRole('table', { name: 'Latest games against this opponent deck' });
    const decks = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[1].textContent);
    expect(decks()).toEqual(['Golgari Annex', 'Mono Black Skellies', 'Azorius Artifacts']);
    await user.click(within(table).getByRole('button', { name: /^Turns/ }));
    const byTurns = decks();
    // 7, 9 and 12 turns, one way or the other.
    expect([byTurns, [...byTurns].reverse()]).toContainEqual(['Azorius Artifacts', 'Golgari Annex', 'Mono Black Skellies']);
    await user.click(within(table).getByRole('button', { name: /^Turns/ }));
    expect(decks()).toEqual([...byTurns].reverse());
    expect(within(table).queryByRole('button', { expanded: false })).toBeNull();
  });

  it('names each game\'s opponent deck on a group page, and says nothing more when every game is shown', async () => {
    await renderLoaded(detail({ games: 3, wins: 1, losses: 2 }), { group: true });
    const table = screen.getByRole('table', { name: 'Latest games against this opponent deck' });
    expect(within(table).getByRole('columnheader', { name: /Opp Deck/ })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Orzhov Lifegain');
    expect(rows[1]).toHaveTextContent('Mono-White Lifegain');
    expect(screen.queryByText(/^Latest \d+ of/)).toBeNull();
  });

  it('shows the five most recent results with the newest on the right and keeps collapses independent', async () => {
    const recent = ['win', 'loss', 'draw', 'win', 'win', 'loss'].map((outcome, i) =>
      latestGame('g' + i, '2026-12-20T12:0' + (6 - i) + ':00', 'Mono Black', outcome, 1));
    await renderLoaded(detail({ recent }), { tabHash: tab => '#/' + tab });
    expect(screen.getByRole('img', { name: /Recent games, newest on the right/ })).toHaveTextContent('WWDLW');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Collapse What they played against you' }));
    expect(screen.queryByRole('list', { name: 'What they played against you' })).toBeNull();
    expect(screen.getByRole('table', { name: 'Latest games against this opponent deck' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Expand What they played against you' }));
    expect(screen.getByRole('list', { name: 'What they played against you' })).toBeVisible();
    expect(fetchDetail).toHaveBeenCalledTimes(1);
  });

  it('previews the most played card in the banner and uses its art as a decorative backdrop', async () => {
    const { unmount } = await renderLoaded(
      detail({
        art: {
          card_name: 'Hinterland Sanctifier',
          image_url: 'https://api.scryfall.com/cards/arena/1234?format=image&version=art_crop',
        },
      }),
    );
    const header = document.querySelector('.matchup-focus-header') as HTMLElement;
    const art = within(header).getByRole('img', { name: 'Preview Hinterland Sanctifier' });
    expect(art).toHaveAttribute('tabindex', '0');
    const backdrop = document.querySelector('.matchup-focus > .deck-art-backdrop') as HTMLElement;
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    expect(backdrop.style.backgroundImage).toBe(art.style.backgroundImage);
    expect(art.style.backgroundImage).toContain('cards/arena/1234');
    unmount();

    await renderLoaded(detail({ art: null }));
    expect(document.querySelector('.deck-art-backdrop')).toBeNull();
    expect(document.querySelector('.matchup-focus-art')).toBeNull();
  });

  it('shows the name and a loading line until the answer comes', async () => {
    const calls = deferCalls();
    renderFocus();
    expect(screen.getByRole('heading', { name: 'Lifegain' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');

    await act(async () => calls[0].resolve(detail()));
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();
    expect(screen.getByText('Meta list')).toBeInTheDocument();
    expect(screen.getByText('25–31 in 56 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
  });

  it('shows a failure and keeps the way back', async () => {
    fetchDetail.mockRejectedValue(new Error('Dashboard API returned 500'));
    const { onNotFound } = renderFocus();
    expect(await screen.findByRole('alert')).toHaveTextContent('Dashboard API returned 500');
    expect(onNotFound).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '← Back to Matchups' })).toHaveAttribute('href', '#opponents');
  });

  it('shows a plain empty state and the way back when the deck has no games in view', async () => {
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Lifegain'));
    const { onNotFound } = renderFocus();
    await vi.waitFor(() => expect(onNotFound).toHaveBeenCalledTimes(1));
    expect(screen.getByText('No constructed games against Lifegain in view.')).toHaveClass('empty-state');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lifegain' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Back to Matchups' })).toBeInTheDocument();
    // Asked once: no retry loop.
    expect(fetchDetail).toHaveBeenCalledTimes(1);
  });

  it('asks nothing for an address that names no deck', async () => {
    const { onNotFound } = renderFocus({ opponentDeck: '' });
    expect(fetchDetail).not.toHaveBeenCalled();
    expect(screen.getByText('This address names no opponent deck.')).toHaveClass('empty-state');
    expect(screen.getByRole('heading', { level: 2, name: 'Opponent deck' })).toBeInTheDocument();
    expect(onNotFound).toHaveBeenCalledTimes(1);
  });

  it('reports no games once when new filters leave the deck with none', async () => {
    const calls = deferCalls();
    const onNotFound = vi.fn();
    const { rerender } = render(focusElement({ filters: {}, onNotFound }));
    await act(async () => calls[0].resolve(detail()));
    rerender(focusElement({ filters: { days: 1 }, onNotFound }));
    expect(fetchDetail).toHaveBeenCalledTimes(2);
    await act(async () => calls[1].reject(new MatchupNotFoundError('Lifegain')));
    expect(onNotFound).toHaveBeenCalledTimes(1);
  });

  it('neither refetches nor blanks the view for equal filters in a new object', async () => {
    fetchDetail.mockResolvedValue(detail());
    const { rerender } = render(focusElement({ filters: { deck: 'Golgari Annex' } }));
    await screen.findByText('25–31 in 56 games', { selector: '.matchup-focus-total' });
    rerender(focusElement({ filters: { deck: 'Golgari Annex' } }));
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('25–31 in 56 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
    expect(fetchDetail).toHaveBeenCalledTimes(1);
  });

  it('reads again on a new reload key, keeping the last answer on screen meanwhile', async () => {
    const calls = deferCalls();
    const { rerender } = render(focusElement({ reloadKey: 0 }));
    await act(async () => calls[0].resolve(detail()));
    rerender(focusElement({ reloadKey: 1 }));
    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(screen.getByText('25–31 in 56 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).toBeNull();
    await act(async () => calls[1].resolve(detail({ games: 57, wins: 26 })));
    expect(screen.getByText('26–31 in 57 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
  });

  it('aborts the earlier request and never shows its late answer when the deck changes', async () => {
    const calls = deferCalls();
    const { rerender } = render(focusElement({ opponentDeck: 'Lifegain' }));
    rerender(focusElement({ opponentDeck: 'Landfall' }));

    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(fetchDetail.mock.calls[0][0]).toBe('Lifegain');
    expect(fetchDetail.mock.calls[0][2]?.aborted).toBe(true);
    expect(fetchDetail.mock.calls[1][0]).toBe('Landfall');
    expect(fetchDetail.mock.calls[1][2]?.aborted).toBe(false);

    await act(async () => calls[1].resolve(detail({ opponent_deck: 'Landfall', games: 9, wins: 4, losses: 5 })));
    await act(async () => calls[0].resolve(detail()));
    expect(screen.getByRole('heading', { name: 'Landfall' })).toBeInTheDocument();
    expect(screen.getByText('4–5 in 9 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
    expect(screen.queryByText('25–31 in 56 games', { selector: '.matchup-focus-total' })).toBeNull();
  });

  it('aborts the earlier request when the filters change', async () => {
    const calls = deferCalls();
    const onNotFound = vi.fn();
    const { rerender } = render(focusElement({ filters: {}, onNotFound }));
    const narrowed: SnapshotFilters = { days: 7 };
    rerender(focusElement({ filters: narrowed, onNotFound }));

    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(fetchDetail.mock.calls[0][2]?.aborted).toBe(true);
    expect(fetchDetail.mock.calls[1][1]).toBe(narrowed);

    await act(async () => calls[1].resolve(detail({ games: 3, wins: 2, losses: 1 })));
    // A late 404 for the old filters must not empty the newer view.
    await act(async () => calls[0].reject(new MatchupNotFoundError('Lifegain')));
    expect(screen.getByText('2–1 in 3 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
    expect(onNotFound).not.toHaveBeenCalled();
  });

  describe('a group of names', () => {
    const groupDetail = () =>
      detail({
        opponent_deck: 'Lifegain',
        group: 'Lifegain',
        source: 'rule',
        names: [
          { name: 'Mono-White Lifegain', games: 40, colors: 'W', source: 'rule', type: 'Lifegain' },
          { name: 'Orzhov Lifegain', games: 16, colors: 'WB', source: 'list', type: 'Lifegain' },
        ],
      });

    it('links each variant with its filters, colors and own record', async () => {
      const group = groupDetail();
      group.names![0] = { ...group.names![0], wins: 15, losses: 25 };
      await renderLoaded(group, { group: true, filters: { days: 7, deck: 'My deck' } });
      const list = screen.getByRole('list', { name: 'Names in this group' });
      const link = within(list).getByRole('link', { name: /Mono-White Lifegain/ });
      expect(link).toHaveAttribute('href', '#/matchup/Mono-White%20Lifegain?deck=My+deck&days=7');
      expect(link.closest('li')).toHaveTextContent('15–25');
      expect(link.closest('li')).toHaveTextContent('38%');
      expect(within(list).getByRole('img', { name: 'Colors: W, B' })).toBeVisible();
      expect(document.querySelector('.matchup-focus-name-row .color-pips')).toBeNull();
    });

    it('asks for the group by its name', async () => {
      await renderLoaded(groupDetail(), { group: true });
      expect(fetchDetail).toHaveBeenCalledTimes(1);
      expect(fetchDetail.mock.calls[0][0]).toEqual({ group: 'Lifegain' });
      expect(fetchDetail.mock.calls[0][1]).toBe(FILTERS);
    });

    it('lists the names in the group with their games, under the group name', async () => {
      await renderLoaded(groupDetail(), { group: true });
      expect(screen.getByRole('heading', { name: 'Lifegain' })).toBeInTheDocument();
      expect(screen.getByText('Opponent archetype', { selector: '.detail-eyebrow' })).toBeInTheDocument();
      const list = screen.getByRole('list', { name: 'Names in this group' });
      const items = within(list).getAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toEqual(['Mono-White Lifegain40 games', 'Orzhov Lifegain16 games']);
      // Several names: no name tag for the group.
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).queryByText('Archetype')).toBeNull();
    });

    it('puts the name action beside each listed name, with what the tracker says of it', async () => {
      const action = nameAction();
      await renderLoaded(groupDetail(), { group: true, renderNameAction: action });
      const list = screen.getByRole('list', { name: 'Names in this group' });
      expect(within(list).getByRole('button', { name: 'Rename Mono-White Lifegain (40)' })).toBeInTheDocument();
      expect(within(list).getByRole('button', { name: 'Rename Orzhov Lifegain (16)' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /^Rename/ })).toHaveLength(2);
      expect(action).toHaveBeenCalledWith(expect.objectContaining({ name: 'Orzhov Lifegain', colors: 'WB', type: 'Lifegain' }));
    });
  });

  describe('one name', () => {
    it('shows no names list, and puts the name action beside the name', async () => {
      const action = nameAction();
      await renderLoaded(detail({ names: [{ name: 'Lifegain', games: 56 }] }), { renderNameAction: action });
      expect(screen.queryByRole('list', { name: 'Names in this group' })).toBeNull();
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).getByRole('button', { name: 'Rename Lifegain (56)' })).toBeInTheDocument();
      expect(action).toHaveBeenLastCalledWith({ name: 'Lifegain', games: 56 });
    });

    it('still offers the action with an older tracker that sends no names', async () => {
      const action = nameAction();
      await renderLoaded(detail(), { renderNameAction: action });
      expect(screen.getByRole('button', { name: 'Rename Lifegain (56)' })).toBeInTheDocument();
    });

    it('shows a user name tag as Yours', async () => {
      await renderLoaded(detail({ source: 'user' }));
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).getByText('Yours')).toBeInTheDocument();
    });
  });
});
