/** An invented deck report payload for the tests: one deck, 46 games, 19 losses. */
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

/** An invented win, as `win_games` carries it (the losses' fields). */
export function coachWin(index: number, extra: Partial<CoachLoss> = {}): CoachLoss {
  const day = 23 - 2 * index;
  return coachLoss(index, {
    game_id: `win-${index}`,
    started_at: `2026-11-${String(Math.max(1, day)).padStart(2, '0')}T21:00:00`,
    opponent_deck: OPPONENTS[(index + 1) % OPPONENTS.length],
    outcome_reason: index % 2 ? 'Opponent reached 0 life' : 'Opponent conceded',
    player_life: 12,
    opponent_life: index % 2 ? 0 : 9,
    flags: [],
    ...extra,
  });
}

/** The payload asked for with `results=both`: the losses above and six wins, one with a note. */
export function coachBothData(extra: Partial<CoachReportData> = {}): CoachReportData {
  const wins = Array.from({ length: 6 }, (_, index) => coachWin(index));
  wins[1] = { ...wins[1], note: 'Held up removal and curved out.', tags: ['Played well'] };
  return coachData({ results: 'both', win_games: wins, win_reviews: [], ...extra });
}

/** Newest first, as the payload orders a list. */
function newest(rows: CoachLoss[]): CoachLoss[] {
  return [...rows].sort((a, b) => ((a.started_at ?? '') < (b.started_at ?? '') ? 1 : -1));
}

/** One invented Best-of-3 game with its match's tallies (every recorded game of the match). */
export function bo3Game(
  match: string,
  game: number,
  result: 'win' | 'loss',
  at: string,
  tally: { games: number; wins: number; losses: number; result: 'win' | 'loss' | 'draw' | null },
  extra: Partial<CoachLoss> = {},
): CoachLoss {
  const base = result === 'win' ? coachWin(0) : coachLoss(0);
  return {
    ...base,
    game_id: `${match}-${game}`,
    started_at: at,
    format_label: 'Traditional Standard Best-of-3 (Ranked)',
    game_number: game,
    best_of: 3,
    opponent_deck: 'Izzet Spellslinger',
    colors: 'UR',
    flags: [],
    note: '',
    tags: [],
    match_id: match,
    match_games: tally.games,
    match_wins: tally.wins,
    match_losses: tally.losses,
    match_result: tally.result,
    ...extra,
  };
}

/**
 * The wins-and-losses payload with five Best-of-3 matches mixed in: lost 1–2
 * (newest), lost 0–2, won game 1 then left (Arena: lost), one game of an
 * unfinished match, and won 2–1 (only its lost game 2 is a loss).
 */
export function coachBo3Data(extra: Partial<CoachReportData> = {}): CoachReportData {
  const lost12 = { games: 3, wins: 1, losses: 2, result: 'loss' as const };
  const lost02 = { games: 2, wins: 0, losses: 2, result: 'loss' as const };
  const early = { games: 1, wins: 1, losses: 0, result: 'loss' as const };
  const open = { games: 1, wins: 0, losses: 1, result: null };
  const won21 = { games: 3, wins: 2, losses: 1, result: 'win' as const };
  const bo3Losses = [
    bo3Game('m-a', 1, 'loss', '2026-11-22T22:00:00', lost12),
    bo3Game('m-a', 3, 'loss', '2026-11-22T22:40:00', lost12, { note: 'Kept a two-lander on the draw.', tags: ['Bad keep'] }),
    bo3Game('m-b', 1, 'loss', '2026-11-20T22:00:00', lost02),
    bo3Game('m-b', 2, 'loss', '2026-11-20T22:20:00', lost02),
    bo3Game('m-d', 1, 'loss', '2026-11-16T22:00:00', open),
    bo3Game('m-e', 2, 'loss', '2026-11-14T22:20:00', won21),
  ];
  const bo3Wins = [
    bo3Game('m-a', 2, 'win', '2026-11-22T22:20:00', lost12),
    bo3Game('m-c', 1, 'win', '2026-11-18T22:00:00', early),
    bo3Game('m-e', 1, 'win', '2026-11-14T22:00:00', won21),
    bo3Game('m-e', 3, 'win', '2026-11-14T22:40:00', won21),
  ];
  const both = coachBothData();
  return {
    ...both,
    loss_games: newest([...both.loss_games, ...bo3Losses]),
    win_games: newest([...(both.win_games ?? []), ...bo3Wins]),
    ...extra,
  };
}
