/** Made-up Review payloads for the tests (no real player or deck names). */
import type { GameDetail, GameTimelineRow } from '../api';
import type { ReasonOption, ReviewData, ReviewLoss } from './reviewApi';

export const STARTERS: ReasonOption[] = [
  'Misplay',
  'Missed lethal',
  'Bad keep',
  'Mana screw',
  'Flood',
  'Bad matchup',
  'Unlucky',
  'Tilted',
].map((label) => ({ label, own: false, hidden: false, bo3_only: false }));

export const OPTIONS: ReasonOption[] = [
  ...STARTERS,
  { label: 'Sideboarding', own: false, hidden: false, bo3_only: true },
  { label: 'Shuffler', own: true, hidden: false, bo3_only: false },
  { label: 'Roper', own: true, hidden: true, bo3_only: false },
];

/** The win side's starters and an own reason offered on wins. */
export const WIN_OPTIONS: ReasonOption[] = [
  ...['Played well', 'Great win', 'Good matchup', 'Got lucky', 'Opponent misplayed', 'Opponent mana trouble'].map((label) => ({
    label,
    own: false,
    hidden: false,
    bo3_only: false,
  })),
  { label: 'Sideboarding', own: false, hidden: false, bo3_only: true },
  { label: 'Clutch topdeck', own: true, hidden: false, bo3_only: false },
];

export function loss(id: string, extra: Partial<ReviewLoss> = {}): ReviewLoss {
  return {
    game_id: id,
    started_at: '2026-12-01T21:40:00',
    deck: 'Golgari Midrange',
    format_label: 'Standard Best-of-1 (Ranked)',
    game_number: 1,
    best_of: 1,
    opponent_deck: 'Azorius Lifegain',
    colors: 'WU',
    went_first: true,
    mulligans: 0,
    total_turns: 8,
    outcome_reason: 'You conceded',
    player_life: 6,
    opponent_life: 14,
    lands_seen: 5,
    total_cards_seen: 15,
    expected_lands_seen: 5.9,
    flags: [],
    note: '',
    tags: [],
    reasons: [],
    suggested: [],
    nothing_to_learn: false,
    reviewed: false,
    quick: false,
    after_two_losses: false,
    state: 'to_review',
    has_second_opinion: false,
    ...extra,
  };
}

const count = (n: number, before: number | null = 0) => ({ count: n, before, by_week: [n] });

export function reviewData(losses: ReviewLoss[], extra: Partial<ReviewData> = {}): ReviewData {
  const reviewed = losses.filter((item) => item.reviewed).length;
  const toReview = losses.filter((item) => !item.reviewed);
  return {
    ready: true,
    period: {
      days: 7,
      since: null,
      until: null,
      first: '2026-11-26',
      last: '2026-12-02',
      label: 'the last 7 days',
      before: { first: '2026-11-19', last: '2026-11-25' },
    },
    weeks: [{ first: '2026-11-26', last: '2026-12-02' }],
    losses: losses.length,
    reviewed,
    to_review: toReview.length,
    quick_to_review: toReview.filter((item) => item.quick).length,
    nothing_to_learn: losses.filter((item) => item.nothing_to_learn).length,
    with_reason: losses.filter((item) => item.reasons.length).length,
    reviewed_this_week: reviewed,
    last_reviewed_at: '2026-11-18T00:49:53',
    oldest_unreviewed: toReview.length
      ? { game_id: toReview[toReview.length - 1].game_id, started_at: toReview[toReview.length - 1].started_at }
      : null,
    strip: [...losses].reverse().map((item) => ({ game_id: item.game_id, started_at: item.started_at, state: item.state })),
    loss_games: losses,
    reasons: OPTIONS,
    you_said: [],
    tracker_saw: {
      after_two_losses: count(1, 0),
      conceded_by_turn_6: count(0, 0),
      after_mulligan: { ...count(1, 1), to_five_or_fewer: 0, to_five_or_fewer_before: 0 },
      mana_screw: count(0, 2),
      flood: count(1, 0),
      land_streak: count(0, 0),
      play: { games: 7, losses: 6, loss_rate: 85.7, before: { games: 3, losses: 2, loss_rate: 66.7 } },
      draw: { games: 1, losses: 1, loss_rate: 100, before: { games: 0, losses: 0, loss_rate: null } },
      lost_to_most: { opponent_deck: 'Mono-Red Aggro', colors: 'R', count: 4, before: 1, by_week: [4] },
    },
    older_tags: [],
    notes_without_reason: [],
    filter_options: {
      decks: ['Golgari Midrange', 'Izzet Tempo'],
      formats: [{ raw_format: 'Ladder', format_label: 'Standard Best-of-1 (Ranked)' }],
    },
    ...extra,
  };
}

/** Made-up display names: the recap must never show them. */
export const PLAYER_NAME = 'Brambleton';
export const OPPONENT_NAME = 'Quillfeather';

function row(id: number, turn: number, type: string, actor: string | null, text: string, life: [number, number], card?: string): GameTimelineRow {
  return {
    id,
    turn_number: turn,
    phase: null,
    step: null,
    event_type: type,
    actor_role: actor,
    text,
    text_segments: card ? [{ kind: 'card', text: card, card_name: card }] : [{ kind: 'text', text }],
    player_life: life[0],
    opponent_life: life[1],
  };
}

/** A three-turn loss as `/api/game` sends it (made-up names, real card names). */
export function recapDetail(gameId = 'a1'): GameDetail {
  return {
    game: {
      game_id: gameId,
      match_id: `m-${gameId}`,
      game_number: 1,
      started_at: '2026-12-01T21:40:00',
      ended_at: '2026-12-01T21:50:00',
      duration_seconds: 600,
      total_turns: 3,
      player_turns: 2,
      opponent_turns: 1,
      outcome: 'loss',
      outcome_reason: 'You conceded',
      raw_format: 'Ladder',
      format_label: 'Standard Best-of-1 (Ranked)',
      best_of: 1,
      replay: { state: 'recorded', reason: null },
    },
    player: { role: 'player', display_name: PLAYER_NAME, deck_name: 'Golgari Midrange', went_first: 1, mulligans: 1, starting_life: 20, ending_life: 17 },
    opponent: { role: 'opponent', display_name: OPPONENT_NAME, deck_label: `${OPPONENT_NAME}'s Boros`, starting_life: 20, ending_life: 19 },
    annotation: { game_id: gameId, note: 'Should have held the removal.', tags: [] },
    participant_stats: [],
    opening_hand: ['Forest', 'Llanowar Elves', 'Swamp', 'Cut Down', 'Forest', 'Mosswood Dreadknight'].map((name, index) => ({
      display_name: name,
      type_category: name === 'Forest' || name === 'Swamp' ? 'Land' : 'Creature',
      hand_position: index + 1,
      copy_number: 1,
    })),
    drawn: [],
    draw_quality: { total_draws: 2, identified_draws: 2, land_draws: 1, land_draw_pct: 50, is_flood: false },
    turn_timing: { player: { avg_seconds: null, total_seconds: null, turns_timed: 0 }, opponent: { avg_seconds: null, total_seconds: null, turns_timed: 0 } },
    turns: [],
    cards_played: [],
    opponent_cards: [
      { display_name: 'Mountain', type_category: 'Land', played_count: 3, drawn_count: 0, discarded_count: 0, milled_count: 0, exiled_count: 0 },
      { display_name: 'Monastery Swiftspear', type_category: 'Creature', played_count: 1, drawn_count: 0, discarded_count: 0, milled_count: 0, exiled_count: 0 },
      { display_name: 'Lightning Strike', type_category: 'Instant', played_count: 2, drawn_count: 0, discarded_count: 0, milled_count: 0, exiled_count: 0 },
      { display_name: 'Card #81234', type_category: 'Unknown', played_count: 1, drawn_count: 0, discarded_count: 0, milled_count: 0, exiled_count: 0 },
    ],
    timeline: [
      row(1, 1, 'turn', null, 'Turn 1 - YOUR TURN', [20, 20]),
      row(2, 1, 'land', 'player', '[0:10] You played [Forest]', [20, 20], 'Forest'),
      row(3, 1, 'cast', 'player', '[0:20] You cast [Llanowar Elves (Creature 1/1)]', [20, 20], 'Llanowar Elves'),
      row(4, 2, 'turn', null, "Turn 2 - OPPONENT'S TURN", [20, 20]),
      row(5, 2, 'land', 'opponent', '[0:40] Opponent played [Mountain]', [20, 20], 'Mountain'),
      {
        // A line that names the opponent: the recap takes the name out.
        ...row(6, 2, 'cast', 'opponent', `[0:50] ${OPPONENT_NAME}'s [Lightning Strike] hit you`, [17, 20]),
        text_segments: [
          { kind: 'text', text: `[0:50] ${OPPONENT_NAME}'s ` },
          { kind: 'card', text: 'Lightning Strike', card_name: 'Lightning Strike' },
          { kind: 'text', text: ' hit you' },
        ],
      },
      row(7, 3, 'turn', null, 'Turn 3 - YOUR TURN', [17, 20]),
      row(8, 3, 'attack', 'player', '[1:10] You attacking [Opponent] with [Llanowar Elves (1/1)]', [17, 19]),
      row(9, 3, 'game_end', null, `[1:20] ${PLAYER_NAME} conceded`, [17, 19]),
    ],
    life_curve: [],
  } as GameDetail;
}

/** A made-up win row: the loss row's shape with `worth_a_look`. */
export function win(id: string, extra: Partial<ReviewLoss> = {}): ReviewLoss {
  return loss(id, {
    outcome_reason: 'Opponent reached 0 life',
    player_life: 14,
    opponent_life: 0,
    worth_a_look: [],
    ...extra,
  });
}

/** The wins' payload (`result: "win"`) over these wins. */
export function winData(wins: ReviewLoss[], extra: Partial<ReviewData> = {}): ReviewData {
  const base = reviewData(wins);
  const count = (n: number, before: number | null = 0) => ({ count: n, before, by_week: [n] });
  return {
    ...base,
    result: 'win',
    reasons: WIN_OPTIONS,
    worth_a_look_count: wins.filter((item) => !item.reviewed && !item.quick && (item.worth_a_look ?? []).length).length,
    toughest_matchup: { opponent_deck: 'Mono-Red Aggro', colors: 'R', losses: 4 },
    tracker_saw: {
      opponent_conceded_by_turn_6: count(1, 0),
      after_mulligan: { ...count(1, 2), to_five_or_fewer: 0, to_five_or_fewer_before: 0 },
      won_at_low_life: count(1, 1),
      play: { games: 8, wins: 5, win_rate: 62.5, before: { games: 4, wins: 2, win_rate: 50 } },
      draw: { games: 6, wins: 3, win_rate: 50, before: { games: 0, wins: 0, win_rate: null } },
      beat_most: { opponent_deck: 'Azorius Lifegain', colors: 'WU', count: 3, before: 1, by_week: [3] },
    },
    older_tags: [],
    ...extra,
  };
}
