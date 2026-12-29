import { describe, expect, it } from 'vitest';
import { cardRouteHash, gameRouteHash, parseCardRoute, parseGameRoute } from './routes';

describe('detail route return context', () => {
  it('only highlights a positive turn on a game timeline link', () => {
    const link = gameRouteHash('game:2', '#/review', 'game-timeline', { turn: 12 });
    expect(parseGameRoute(link)).toEqual({ id: 'game:2', focusId: 'game-timeline', turn: 12, returnHash: '#/review' });
    expect(parseGameRoute('#/game/g?focus=game-notes&turn=5')).not.toHaveProperty('turn');
    expect(parseGameRoute('#/game/g?focus=game-timeline&turn=-1')).not.toHaveProperty('turn');
  });

  it('round-trips a timeline card route back to the same game timeline', () => {
    const gameHash = gameRouteHash('game:1', '#recent-games', 'game-timeline');
    const cardHash = cardRouteHash('Sheltered by Ghosts', gameHash);

    expect(parseCardRoute(cardHash)).toEqual({
      name: 'Sheltered by Ghosts',
      returnHash: gameHash,
      filters: {},
    });
    expect(parseGameRoute(gameHash)).toEqual({
      id: 'game:1',
      returnHash: '#recent-games',
      focusId: 'game-timeline',
    });
  });

  it('round-trips a card back to Deck Manager', () => {
    expect(parseCardRoute(cardRouteHash('Forest', '#/deck-manager'))?.returnHash).toBe('#/deck-manager');
  });

  it('rejects external return locations on card routes', () => {
    expect(parseCardRoute('#/card/Swamp?return=https%3A%2F%2Fexample.com')).toEqual({
      name: 'Swamp',
      returnHash: '#overview',
      filters: {},
    });
  });
});


describe('filter round-trips', () => {
  it('carries season and date-range filters through the dashboard route', async () => {
    const { dashboardRouteHash, parseDashboardRouteFilters } = await import('./routes');
    const hash = dashboardRouteHash({
      deck: 'Boros Mouse',
      format: 'Play',
      days: 30,
      season: 91,
      since: '2026-06-01',
      until: '2026-06-30',
    });
    expect(parseDashboardRouteFilters(hash)).toEqual({
      deck: 'Boros Mouse',
      format: 'Play',
      days: 30,
      season: 91,
      since: '2026-06-01',
      until: '2026-06-30',
    });
  });

  it('parses opponent routes with filters', async () => {
    const { parseOpponentRoute } = await import('./routes');
    expect(parseOpponentRoute('#/opponent/Foe?format=Play&days=7')).toEqual({
      name: 'Foe',
      filters: { format: 'Play', days: 7 },
    });
  });

  it('drops malformed date filters', async () => {
    const { parseDashboardRouteFilters } = await import('./routes');
    expect(parseDashboardRouteFilters('#overview?since=yesterday&until=2026-13-99x')).toEqual({});
  });
});

describe('all-games route', () => {
  it('round-trips filters through the games route', async () => {
    const { gamesRouteHash, parseGamesRoute } = await import('./routes');
    expect(parseGamesRoute('#/games')).toEqual({ filters: {} });
    const hash = gamesRouteHash({ deck: 'Boros Mouse', days: 30 });
    expect(parseGamesRoute(hash)).toEqual({ filters: { deck: 'Boros Mouse', days: 30 } });
    expect(parseGamesRoute('#/game/abc')).toBeNull();
  });
});

describe('review route: opponent colors', () => {
  it('round-trips the opponent-color filter with the rest and ignores anything else', async () => {
    const { reviewRouteHash, parseReviewRoute } = await import('./routes');
    const hash = reviewRouteHash({ deck: 'Boros Mouse', days: 7, wins: true, opp: 'UR' });
    expect(hash).toBe('#/review?result=wins&deck=Boros+Mouse&days=7&opp=UR');
    expect(parseReviewRoute(hash)).toEqual({ deck: 'Boros Mouse', days: 7, wins: true, opp: 'UR' });
    expect(parseReviewRoute('#/review?opp=purple')).toEqual({ days: 30 });
    expect(reviewRouteHash({ days: 30 })).toBe('#/review');
  });
});

describe('all-decks route', () => {
  it('round-trips the deck picked, the period, the format and the format pill, and is not a deck page', async () => {
    const { decksRouteHash, parseDecksRoute, parseDeckRoute } = await import('./routes');
    expect(parseDecksRoute('#/decks')).toEqual({ filters: {} });
    expect(parseDecksRoute(decksRouteHash({ minGames: 20 }))).toEqual({ filters: { minGames: 20 } });
    expect(parseDecksRoute('#/decks?minGames=17')).toEqual({ filters: {} });
    expect(decksRouteHash({ minGames: 0 })).toBe('#/decks');
    const hash = decksRouteHash({ deck: 'Boros Mouse', days: 30, format: 'Ladder', quick: 'standard', deckColors: 'RW' });
    expect(hash).toBe('#/decks?deck=Boros+Mouse&format=Ladder&days=30&mine=RW&q=standard');
    expect(parseDecksRoute(hash)).toEqual({
      filters: { deck: 'Boros Mouse', format: 'Ladder', days: 30, quick: 'standard', deckColors: 'RW' },
    });
    // Anything that is not a color combination is ignored.
    expect(parseDecksRoute('#/decks?mine=XYZ')).toEqual({ filters: {} });
    expect(parseDecksRoute('#/deck/Boros%20Mouse')).toBeNull();
    expect(parseDeckRoute('#/decks')).toBeNull();
  });
});

describe('replay routes', () => {
  it('parses the replay list route', async () => {
    const { parseReplayRoute, replayRouteHash } = await import('./routes');
    expect(replayRouteHash()).toBe('#/replay');
    expect(parseReplayRoute('#/replay')).toEqual({ gameId: null, at: null, row: null, returnHash: null });
    expect(parseReplayRoute('#/replay/')).toEqual({ gameId: null, at: null, row: null, returnHash: null });
    expect(parseReplayRoute('#/replays')).toBeNull();
    expect(parseReplayRoute('#/game/abc')).toBeNull();
  });

  it('round-trips a game replay with seq and return hash', async () => {
    const { gameRouteHash, parseReplayRoute, replayRouteHash } = await import('./routes');
    const back = gameRouteHash('game:1', '#recent-games');
    const hash = replayRouteHash('game:1/2', { at: 42, returnHash: back });
    expect(parseReplayRoute(hash)).toEqual({ gameId: 'game:1/2', at: 42, row: null, returnHash: back });
    expect(parseReplayRoute(replayRouteHash('g', { at: 0 }))).toEqual({ gameId: 'g', at: 0, row: null, returnHash: null });
  });

  it('carries a bookmark’s step and turn, and only whole numbers', async () => {
    const { gameRouteHash, parseReplayRoute, replayRouteHash } = await import('./routes');
    const back = gameRouteHash('g1', '#overview');
    const hash = replayRouteHash('g1', { row: 77, step: 2, turn: 5, returnHash: back });
    expect(hash).toBe(`#/replay/g1?row=77&step=2&turn=5&return=${encodeURIComponent(back)}`);
    expect(parseReplayRoute(hash)).toEqual({ gameId: 'g1', at: null, row: 77, step: 2, turn: 5, returnHash: back });
    // Step 0 is the row's own first event: left out.
    expect(replayRouteHash('g1', { row: 77, step: 0, turn: 0 })).toBe('#/replay/g1?row=77&turn=0');
    expect(parseReplayRoute('#/replay/g1?step=-1&turn=x')).toEqual({ gameId: 'g1', at: null, row: null, returnHash: null });
    expect(parseReplayRoute('#/replay/g1?turn=3')).toEqual({ gameId: 'g1', at: null, row: null, turn: 3, returnHash: null });
  });

  it('carries the Share dialog’s export speed, and only a replay speed', async () => {
    const { gameRouteHash, parseReplayRoute, replayRouteHash } = await import('./routes');
    const back = gameRouteHash('g1', '#overview');
    const hash = replayRouteHash('g1', { exportSpeed: 2, returnHash: back });
    expect(hash).toBe(`#/replay/g1?return=${encodeURIComponent(back)}&export=2`);
    expect(parseReplayRoute(hash)).toEqual({ gameId: 'g1', at: null, row: null, returnHash: back, exportSpeed: 2 });
    expect(parseReplayRoute(replayRouteHash('g1', { exportSpeed: 1, exportClip: true }))).toMatchObject({ exportClip: true });
    expect(parseReplayRoute('#/replay/g1?clip=1')).not.toHaveProperty('exportClip');
    expect(parseReplayRoute('#/replay/g1?export=0.5')?.exportSpeed).toBe(0.5);
    expect(parseReplayRoute('#/replay/g1?export=3')).not.toHaveProperty('exportSpeed');
    expect(parseReplayRoute('#/replay/g1')).not.toHaveProperty('exportSpeed');
    expect(replayRouteHash('g1', { exportSpeed: null })).toBe('#/replay/g1');
  });

  it('carries the Share dialog’s name switch and file name with the export, and only with it', async () => {
    const { parseReplayRoute, replayRouteHash } = await import('./routes');
    const hash = replayRouteHash('g1', { exportSpeed: 2, exportHide: true, exportName: 'a-vs-b-2026-10-27' });
    expect(hash).toBe('#/replay/g1?export=2&anon=1&name=a-vs-b-2026-10-27');
    expect(parseReplayRoute(hash)).toMatchObject({ exportSpeed: 2, exportHide: true, exportName: 'a-vs-b-2026-10-27' });
    expect(parseReplayRoute('#/replay/g1?anon=1&name=x')).not.toHaveProperty('exportHide');
    expect(replayRouteHash('g1', { exportHide: true, exportName: 'x' })).toBe('#/replay/g1');
  });

  it('opens a game page with its Share dialog from ?share=1', async () => {
    const { gameRouteHash, parseGameRoute } = await import('./routes');
    const hash = gameRouteHash('g1', '#overview', undefined, { share: true });
    expect(hash).toBe('#/game/g1?return=%23overview&share=1');
    expect(parseGameRoute(hash)).toMatchObject({ id: 'g1', share: true });
    expect(parseGameRoute('#/game/g1')).not.toHaveProperty('share');
    expect(parseGameRoute('#/game/g1?share=yes')).not.toHaveProperty('share');
  });

  it('round-trips a timeline row deep link', async () => {
    const { gameRouteHash, parseReplayRoute, replayRouteHash } = await import('./routes');
    const back = gameRouteHash('g1', '#overview');
    const hash = replayRouteHash('g1', { row: 1234, returnHash: back });
    expect(hash).toBe(`#/replay/g1?row=1234&return=${encodeURIComponent(back)}`);
    expect(parseReplayRoute(hash)).toEqual({ gameId: 'g1', at: null, row: 1234, returnHash: back });
    expect(parseReplayRoute('#/replay/g1?at=5&row=9')).toMatchObject({ at: 5, row: 9 });
    expect(parseReplayRoute('#/replay/g1?row=abc')?.row).toBeNull();
    expect(parseReplayRoute('#/replay/g1?row=-2')?.row).toBeNull();
    expect(replayRouteHash('g1', { row: null })).toBe('#/replay/g1');
    expect(replayRouteHash('g1', { row: 1.5 })).toBe('#/replay/g1');
  });

  it('drops malformed seq and non-hash return targets', async () => {
    const { parseReplayRoute, replayRouteHash } = await import('./routes');
    expect(parseReplayRoute('#/replay/g?at=-3&return=https%3A%2F%2Fexample.com')).toEqual({
      gameId: 'g',
      at: null,
      row: null,
      returnHash: null,
    });
    expect(parseReplayRoute('#/replay/g?at=1.5')?.at).toBeNull();
    expect(replayRouteHash('g', { at: -1, returnHash: 'https://x' })).toBe('#/replay/g');
  });
});

describe('matchup routes', () => {
  it('round-trips an exact name and a group', async () => {
    const { matchupRouteHash, parseMatchupRoute } = await import('./routes');
    expect(matchupRouteHash('Mono-Red Aggro')).toBe('#/matchup/Mono-Red%20Aggro');
    expect(parseMatchupRoute('#/matchup/Mono-Red%20Aggro')).toEqual({ name: 'Mono-Red Aggro', group: false, filters: {} });
    expect(matchupRouteHash('Lifegain', { group: true })).toBe('#/matchup/Lifegain?group=1');
    expect(parseMatchupRoute('#/matchup/Lifegain?group=1')).toEqual({ name: 'Lifegain', group: true, filters: {} });
    // Anything but group=1 is an exact name.
    expect(parseMatchupRoute('#/matchup/Lifegain?group=yes')?.group).toBe(false);
  });

  it.each([
    "Kiki's Combo",
    'Rakdos / Sacrifice',
    'R&D "Burn" 100%? #1',
    'Izzet  Spells ',
    'Ünder the Söil',
    'a/b?c=d&group=1',
  ])('keeps the name %j whole', async (name) => {
    const { matchupRouteHash, parseMatchupRoute } = await import('./routes');
    for (const group of [false, true]) {
      const hash = matchupRouteHash(name, { group, filters: { days: 7 } });
      expect(hash.split('?')).toHaveLength(2);
      expect(parseMatchupRoute(hash)).toEqual({ name, group, filters: { days: 7 } });
    }
  });

  it('round-trips the Sideboard guide tab with a group and filters', async () => {
    const { matchupRouteHash, parseMatchupRoute } = await import('./routes');
    const hash = matchupRouteHash('Lifegain', { group: true, filters: { deck: 'Boros Mouse', days: 30 }, tab: 'sideboard' });
    expect(hash).toBe('#/matchup/Lifegain?group=1&deck=Boros+Mouse&days=30&tab=sideboard');
    expect(parseMatchupRoute(hash)).toEqual({
      name: 'Lifegain',
      group: true,
      filters: { deck: 'Boros Mouse', days: 30 },
      tab: 'sideboard',
    });
    // Overview is the address without a tab; anything else reads as Overview.
    expect(matchupRouteHash('Lifegain', { tab: 'overview' })).toBe('#/matchup/Lifegain');
    expect(parseMatchupRoute('#/matchup/Lifegain?tab=other')?.tab).toBeUndefined();
  });

  it('carries the deck, format, days and dates, and only those', async () => {
    const { matchupRouteHash, parseMatchupRoute } = await import('./routes');
    const filters = { deck: 'Boros Mouse', format: 'Ladder', days: 30, since: '2026-06-01', until: '2026-06-30' };
    const hash = matchupRouteHash('Lifegain', {
      group: true,
      filters: { ...filters, season: 91, colors: 'WU', quick: 'bo1' },
    });
    expect(hash).toBe(
      '#/matchup/Lifegain?group=1&deck=Boros+Mouse&format=Ladder&days=30&since=2026-06-01&until=2026-06-30',
    );
    expect(parseMatchupRoute(hash)).toEqual({ name: 'Lifegain', group: true, filters });
    expect(parseMatchupRoute('#/matchup/X?days=0&since=nope&season=3&colors=WU')).toEqual({
      name: 'X',
      group: false,
      filters: {},
    });
  });

  it('reads an address with no name as an empty name, and others as not a matchup', async () => {
    const { parseMatchupRoute } = await import('./routes');
    expect(parseMatchupRoute('#/matchup/')).toEqual({ name: '', group: false, filters: {} });
    expect(parseMatchupRoute('#/matchup')).toEqual({ name: '', group: false, filters: {} });
    expect(parseMatchupRoute('#/matchup/%20?group=1')).toEqual({ name: '', group: true, filters: {} });
    expect(parseMatchupRoute('#/matchups')).toBeNull();
    expect(parseMatchupRoute('#/opponent/Foe')).toBeNull();
    expect(parseMatchupRoute('#opponents')).toBeNull();
    // A malformed escape keeps the raw text.
    expect(parseMatchupRoute('#/matchup/100%')?.name).toBe('100%');
  });
});
