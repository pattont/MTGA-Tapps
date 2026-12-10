/**
 * `GET /api/coach-report`: one deck (or every deck) over one period, for the
 * deck report PDF (coach_report.py). No player name is ever in it; with
 * `hide_names` the opponents' names are also out of the notes and tags.
 */
import type { DeckInteractionProfile } from '../api';

export interface CoachRecord {
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface CoachStandout {
  kind: 'play_draw' | 'best_matchup' | 'worst_matchup' | 'mana' | string;
  /** The bold start of the line ("Better on the draw."). */
  title: string;
  text: string;
}

export interface CoachMatchup {
  /** null: opponents with only a colour name. */
  opponent_deck: string | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

/** A listed game: a loss in `loss_games`, a win in `win_games` (the same fields). */
export interface CoachLoss {
  game_id: string;
  started_at: string | null;
  deck: string;
  format_label: string;
  game_number: number | null;
  best_of: number;
  opponent_deck: string | null;
  colors: string;
  went_first: boolean | null;
  mulligans: number;
  total_turns: number | null;
  outcome_reason: string;
  player_life: number | null;
  opponent_life: number | null;
  lands_seen: number | null;
  total_cards_seen: number | null;
  expected_lands_seen: number | null;
  flags: Array<'flood' | 'screw' | 'land_streak'>;
  note: string;
  tags: string[];
  /**
   * The game's match (the tracker's id), so the report can group a Best-of-3.
   * The tallies count every recorded game of the match, listed or not.
   */
  match_id?: string | null;
  match_games?: number;
  match_wins?: number;
  match_losses?: number;
  /** `match_results.match_outcome`: the stored result, else two game wins, else null (not finished). */
  match_result?: 'win' | 'loss' | 'draw' | null;
  /**
   * A Brawl game: your commander card names and the opponent's. Both present
   * together, only on a game with a commander on either seat; either may be
   * empty (not seen). Absent from an older tracker.
   */
  commanders?: string[];
  opponent_commanders?: string[];
}

/** A listed game's newest saved game review (AI Coach), names already out. */
export interface CoachReview {
  game_id: string;
  started_at: string | null;
  opponent_deck: string | null;
  colors: string;
  provider: string;
  provider_label: string;
  model: string;
  created_at: string;
  status: 'structured' | 'plain';
  question: string | null;
  verdict: string | null;
  answer: string | null;
  moments: Array<{ turn: number; title: string; what_happened: string; assessment: string; advice: string | null }>;
  takeaways: string[];
  /** A plain reply's text (null for a structured one). */
  text: string | null;
}

/** The deck's newest losses review (AI Coach on your losses), names already out. */
export interface CoachLossesReview {
  provider: string;
  provider_label: string;
  model: string;
  created_at: string;
  status: 'structured' | 'plain';
  losses_sent: number;
  losses_total: number | null;
  summary: string | null;
  patterns: Array<{ title: string; games: string[]; explanation: string; kind: string | null; advice: string | null }>;
  luck_note: string | null;
  next_steps: string[];
  /** A plain reply's text (null for a structured one). */
  text: string | null;
  /** The losses it read, lettered A (newest) on. */
  games: Array<{
    letter: string;
    game_id: string;
    started_at: string | null;
    opponent_deck: string | null;
    colors: string;
    went_first: boolean | null;
    total_turns: number | null;
    outcome_reason: string | null;
  }>;
}

/**
 * One card of the deck's list (`deck_list`): the deck page's Copy Arena Deck
 * list, the Brawl commander added back, the type as stored with the list and
 * the printed cost from the card table (null when it has none).
 */
export interface CoachDeckCard {
  display_name: string;
  quantity: number;
  type_category: string;
  deck_zone: 'deck' | 'sideboard' | 'commander';
  /** "{1}{U}{U}"; null for a land or a card the card table has no cost for. */
  mana_cost: string | null;
  mana_value: number | null;
}

export interface CoachReportData {
  deck: string | null;
  deck_colors: string;
  format: string | null;
  format_label: string | null;
  period: {
    since: string | null;
    until: string | null;
    days: number | null;
    first: string | null;
    last: string | null;
    /** Asked for with `newest=N`: the report is the newest N games of all time (absent for a period). */
    newest?: number;
    /** With `newest`: every game of all time with the deck and format, so N of them were picked. */
    of?: number;
  };
  games: number;
  wins: number;
  losses: number;
  draws: number;
  win_rate: number | null;
  ranked: CoachRecord;
  unranked: CoachRecord;
  play: CoachRecord;
  draw: CoachRecord;
  flood_games: number;
  screw_games: number;
  normal_games: number;
  classified_games: number;
  flood_losses: number;
  screw_losses: number;
  deck_lands: number | null;
  deck_size: number | null;
  avg_turns: number | null;
  standouts: CoachStandout[];
  matchups: CoachMatchup[];
  matchups_rest: { decks: number; games: number; wins: number; losses: number };
  loss_games: CoachLoss[];
  /** The losses' saved game reviews, when asked for (`reviews=1`) and Game review is on. */
  reviews: CoachReview[];
  /** Losses in view with a saved game review, while Game review is on; absent at 0. */
  reviews_available?: number;
  /** The deck's newest losses review, when asked for (`reviews=1`) and Losses review is on. */
  losses_review?: CoachLossesReview;
  /** 1 when the deck has a losses review and Losses review is on; absent otherwise. */
  losses_review_available?: number;
  /** Asked for with `results=wins|both` (absent for the losses alone). */
  results?: 'wins' | 'both';
  /** Every win in view, newest first, read as the losses are; only with `results=wins|both`. */
  win_games?: CoachLoss[];
  /** The wins' saved game reviews, when asked for (`reviews=1`) and Game review is on. */
  win_reviews?: CoachReview[];
  /** Wins in view with a saved game review, while Game review is on; absent at 0. */
  win_reviews_available?: number;
  /** One deck with a registered list in view: its cards (absent for every deck, or with no list). */
  deck_list?: { source_game_id: string | null; cards: CoachDeckCard[] };
  /** The deck page's Combat & Resources averages over the same games (absent with no stats). */
  interaction?: DeckInteractionProfile;
}

export interface CoachReportParams {
  deck?: string | null;
  format?: string | null;
  days?: number | null;
  since?: string | null;
  until?: string | null;
  hideNames: boolean;
  /** Ask for the saved AI Coach answers too. */
  reviews?: boolean;
  /** Which games to list: the losses (left out of the query, as before), the wins, or both. */
  results?: 'losses' | 'wins' | 'both';
  /** The newest N games of all time (10, 25, 50 or 100) instead of the period; null for the period. */
  newest?: number | null;
}

/** The query string for the endpoint, `hide_names` always stated. */
export function coachReportQuery(params: CoachReportParams): string {
  const query = new URLSearchParams();
  if (params.deck) query.set('deck', params.deck);
  if (params.format) query.set('format', params.format);
  if (params.days) query.set('days', String(params.days));
  if (params.since) query.set('since', params.since);
  if (params.until) query.set('until', params.until);
  query.set('hide_names', params.hideNames ? '1' : '0');
  if (params.reviews) query.set('reviews', '1');
  if (params.results && params.results !== 'losses') query.set('results', params.results);
  if (params.newest) query.set('newest', String(params.newest));
  return query.toString();
}

export async function fetchCoachReport(params: CoachReportParams, signal?: AbortSignal): Promise<CoachReportData> {
  const response = await fetch(`/api/coach-report?${coachReportQuery(params)}`, { signal });
  if (!response.ok) {
    throw new Error(`The dashboard could not read these games (error ${response.status}).`);
  }
  return response.json() as Promise<CoachReportData>;
}
