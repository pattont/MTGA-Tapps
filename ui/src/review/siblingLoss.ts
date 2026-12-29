import type { GameDetail } from '../api';
import { replaceOpponentName } from '../share/names';
import type { ReviewLoss } from './reviewApi';

export function siblingLoss(d: GameDetail): ReviewLoss {
  const { game: g, player: p, opponent: o, draw_quality: q } = d;
  const clean = (text: string) =>
    replaceOpponentName(replaceOpponentName(text, o.display_name, 'Opponent'), p.display_name, 'You');
  return {
    game_id: g.game_id,
    deck: clean(p.deck_name ?? 'Unknown deck'),
    started_at: g.started_at,
    format_label: g.format_label,
    game_number: g.game_number,
    best_of: 3,
    opponent_deck: o.deck_label ? clean(o.deck_label) : null,
    colors: o.colors ?? '',
    went_first: p.went_first == null ? null : !!p.went_first,
    mulligans: p.mulligans ?? 0,
    total_turns: g.total_turns,
    outcome_reason: clean(g.outcome_reason ?? ''),
    player_life: p.ending_life ?? null,
    opponent_life: o.ending_life ?? null,
    lands_seen: q?.lands_seen ?? null,
    total_cards_seen: q?.total_cards_seen ?? null,
    expected_lands_seen: q?.expected_lands_seen ?? null,
    flags: q?.is_flood ? ['flood'] : q?.is_screw ? ['screw'] : q?.is_land_streak ? ['land_streak'] : [],
    note: d.annotation?.note ?? '',
    tags: [],
    reasons: d.reasons ?? [],
    suggested: (d.reason_options ?? []).filter((r) => r.suggested).map((r) => r.label),
    nothing_to_learn: !!d.nothing_to_learn,
    reviewed: false,
    quick: false,
    after_two_losses: false,
    state: 'to_review',
    has_second_opinion: false,
    replay: g.replay,
    bookmarks: 0,
  };
}
