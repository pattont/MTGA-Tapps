/** An invented coach report payload for the tests: one deck, 46 games, 19 losses. */
import type { CoachLoss, CoachReportData } from '../coachApi';

const OPPONENTS = ['Selesnya Counters', 'Rakdos Aggro', 'Dimir Doomsday', 'Temur Kona', 'Boros Dwarf', null];

export function coachLoss(index: number, extra: Partial<CoachLoss> = {}): CoachLoss {
  const day = 23 - index;
  return {
    game_id: `game-${index}`,
    started_at: `2026-11-${String(Math.max(1, day)).padStart(2, '0')}T20:${String(10 + index).padStart(2, '0')}:00`,
    deck: 'Gearwright Artifacts (X)',
    format_label: 'Standard Best-of-1 (Ranked)',
    game_number: 1,
    best_of: 1,
    opponent_deck: OPPONENTS[index % OPPONENTS.length],
    colors: index % 2 ? 'BR' : 'GW',
    went_first: index % 3 === 0 ? null : index % 2 === 0,
    mulligans: index % 4 === 0 ? 1 : 0,
    total_turns: 8 + index,
    outcome_reason: index % 2 ? 'You reached 0 life' : 'You conceded',
    player_life: index % 2 ? 0 : 6,
    opponent_life: 14 - index,
    lands_seen: 5,
    total_cards_seen: 15,
    expected_lands_seen: 6.3,
    flags: index === 2 ? ['flood'] : index === 5 ? ['screw', 'land_streak'] : [],
    note: '',
    tags: [],
    ...extra,
  };
}

export function coachData(extra: Partial<CoachReportData> = {}): CoachReportData {
  const losses = Array.from({ length: 19 }, (_, index) => coachLoss(index));
  losses[1] = { ...losses[1], note: 'Three burn spells in a row on the last turn. Opponent had it every time.', tags: ['Shuffler'] };
  losses[4] = { ...losses[4], note: 'Doomsday into a win from nowhere.', tags: ['Combo', 'Unlucky'] };
  return {
    deck: 'Gearwright Artifacts (X)',
    deck_colors: 'WU',
    format: null,
    format_label: 'Standard Best-of-1',
    period: { since: null, until: null, days: null, first: '2026-10-26T19:00:00', last: '2026-11-23T21:40:00' },
    games: 46,
    wins: 27,
    losses: 19,
    draws: 0,
    win_rate: 58.7,
    ranked: { wins: 25, losses: 18, win_rate: 58.1 },
    unranked: { wins: 2, losses: 1, win_rate: 66.7 },
    play: { wins: 9, losses: 9, win_rate: 50 },
    draw: { wins: 18, losses: 10, win_rate: 64.3 },
    flood_games: 2,
    screw_games: 1,
    normal_games: 43,
    classified_games: 46,
    flood_losses: 1,
    screw_losses: 0,
    deck_lands: 23,
    deck_size: 60,
    avg_turns: 13.2,
    standouts: [
      { kind: 'play_draw', title: 'Better on the draw.', text: '64.3% on the draw against 50% on the play, over 28 and 18 games.' },
      { kind: 'best_matchup', title: '7–0 against Mono-White Auras,', text: 'the most-faced deck.' },
      { kind: 'worst_matchup', title: '0–2 against Dimir Doomsday and Temur Kona.', text: 'Small samples.' },
    ],
    matchups: [
      { opponent_deck: 'Mono-White Auras', games: 7, wins: 7, losses: 0, win_rate: 100 },
      { opponent_deck: 'Mono-Green Landfall', games: 4, wins: 2, losses: 2, win_rate: 50 },
      { opponent_deck: 'Dimir Doomsday', games: 2, wins: 0, losses: 2, win_rate: 0 },
      { opponent_deck: null, games: 3, wins: 1, losses: 2, win_rate: 33.3 },
    ],
    matchups_rest: { decks: 29, games: 29, wins: 16, losses: 13 },
    loss_games: losses,
    reviews: [],
    ...extra,
  };
}
