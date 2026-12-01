/**
 * The `/api/overlay` payload, as overlay_state.py writes it. The in-game
 * overlay keeps its own copy of these shapes (overlay/src/types.ts); this is
 * the subset the stream widgets read.
 */

export interface OverlayCard {
  name: string;
  type_category: string;
  mana_cost: string | null;
  mana_value: number | null;
  total: number;
  left: number;
  land: boolean;
  basic: boolean;
  odds: Record<'1' | '2' | '3', number>;
}

export interface OverlaySideCard {
  name: string;
  type_category: string;
  mana_cost: string | null;
  mana_value: number | null;
  count: number;
  land: boolean;
}

export interface OverlayState {
  game_active: boolean;
  game_over: boolean;
  mid_game_attach: boolean;
  deck_name: string | null;
  format_label: string | null;
  turn_number: number | null;
  match_type?: string | null;
  opponent_name?: string | null;
  on_play?: boolean | null;
  player_commanders: string[];
  deck_size: number;
  library_size: number;
  lands_left: number;
  lands_total: number;
  land_odds: Record<'1' | '2' | '3', number>;
  cards: OverlayCard[];
  /** Cards in the library the tracker can't name. */
  unaccounted?: number;
  /** Cards that left the library without the log naming them: every `left` is then a ceiling. */
  unseen?: number;
  /** Arena summarized a message and has not listed the library since. */
  log_gap?: boolean;
  /** The submitted sideboard, one row per distinct card. */
  sideboard?: OverlaySideCard[];
}

/** A sideboard plan line (overlay/src/types.ts PlanCard). */
export interface PlanCard {
  name: string;
  quantity: number;
  mana_cost: string | null;
}

/** Between the games of a Bo3 (overlay/src/types.ts OverlaySideboardPlan). */
export interface OverlaySideboardPlan {
  source: 'plan' | 'last_match';
  deck: string;
  opponent: string;
  group: string;
  next_game: number;
  games: { number: number; outcome: string | null }[];
  chooser: 'you' | 'them' | null;
  cards_in: PlanCard[];
  cards_out: PlanCard[];
  note: string | null;
  total: number | null;
  match_date: string | null;
  match_record: { wins: number; losses: number } | null;
}

export interface OverlayPayload {
  tracker: { state: 'live' | 'idle' | 'offline' };
  state: OverlayState | null;
  head_to_head?: { wins: number; losses: number } | null;
  /** Between the games of a Bo3: the plan the panel shows in place of the library; absent from older trackers. */
  sideboard_plan?: OverlaySideboardPlan | null;
}
