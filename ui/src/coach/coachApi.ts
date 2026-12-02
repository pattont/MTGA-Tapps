/**
 * `GET /api/coach-report`: one deck (or every deck) over one period, for the
 * coach report PDF (coach_report.py). No player name is ever in it; with
 * `hide_names` the opponents' names are also out of the notes and tags.
 */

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
}

export interface CoachReportData {
  deck: string | null;
  deck_colors: string;
  format: string | null;
  format_label: string | null;
  period: { since: string | null; until: string | null; days: number | null; first: string | null; last: string | null };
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
  /** Saved AI answers; always empty until the game review exists. */
  reviews: unknown[];
}

export interface CoachReportParams {
  deck?: string | null;
  format?: string | null;
  days?: number | null;
  since?: string | null;
  until?: string | null;
  hideNames: boolean;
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
  return query.toString();
}

export async function fetchCoachReport(params: CoachReportParams, signal?: AbortSignal): Promise<CoachReportData> {
  const response = await fetch(`/api/coach-report?${coachReportQuery(params)}`, { signal });
  if (!response.ok) {
    throw new Error(`The dashboard could not read these games (error ${response.status}).`);
  }
  return response.json() as Promise<CoachReportData>;
}
