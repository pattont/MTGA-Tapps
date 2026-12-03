/** Made-up Review payloads for the tests (no real player or deck names). */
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
