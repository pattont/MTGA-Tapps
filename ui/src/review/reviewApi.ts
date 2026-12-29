/**
 * The Review page's data (`GET /api/review`) and its writes: reasons and the
 * nothing-to-learn flag per game, the player's own reasons, and a note saved
 * on its own. The contract is docs/REVIEW_API.md.
 */
import type { FilterOptions, ReplayAvailability } from '../api';

/** One reason the page offers. */
export interface ReasonOption {
  label: string;
  /** The player's own (not a built-in one). */
  own: boolean;
  /** Switched off on this side in Settings: kept on its games and counted, offered only where picked. */
  hidden: boolean;
  /** A built-in reason the player renamed: its built-in name ("Tilted"). Absent otherwise. */
  builtin?: string;
  /** Offered on best-of-three games only (Sideboarding). */
  bo3_only: boolean;
  /** Game Detail only: the tracker's Draw Status suggests it. */
  suggested?: boolean;
}

/** A count this period, the period before (null for all time) and by week. */
export interface ReviewCount {
  count: number;
  before: number | null;
  by_week: number[];
}

export type LossState = 'reason' | 'nothing' | 'note' | 'quick' | 'to_review';

/** Why the tracker hands a win over for a look (review.py `_worth_a_look`). */
export type WorthKey = 'low_life' | 'mulligan' | 'toughest_matchup';

/** The side of the page: the losses (the default) or the wins. */
export type ReviewSide = 'loss' | 'win';

export interface ReviewPeriod {
  days: number | null;
  since: string | null;
  until: string | null;
  first: string | null;
  last: string;
  label: string;
  before: { first: string; last: string } | null;
}

export interface ReviewLoss {
  match?: {result:string|null; games:{number:number|null;outcome:string|null}[]; review:boolean};
  game_id: string;
  started_at: string;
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
  flags: string[];
  note: string;
  tags: string[];
  reasons: string[];
  suggested: string[];
  nothing_to_learn: boolean;
  reviewed: boolean;
  quick: boolean;
  after_two_losses: boolean;
  state: LossState;
  has_second_opinion: boolean;
  /** Whether the game can be replayed (absent from an older tracker: shown as reconstructed). */
  replay?: ReplayAvailability;
  /** Wins only: why the tracker flags it (empty for most, and for a quick win). */
  worth_a_look?: WorthKey[];
  /** Its replay bookmarks (absent before the tracker has added the table). A bookmark reviews a game as a note does. */
  bookmarks?: number;
  pending_bookmarks?: number;
  /**
   * A Brawl game: your commander card names and the opponent's (partners as two
   * names). Both present together, only on a game with a commander on either
   * seat; either may be empty (not seen). Absent from an older tracker.
   */
  commanders?: string[];
  opponent_commanders?: string[];
}

export interface SideRate {
  games: number;
  losses: number;
  loss_rate: number | null;
}

/** On the play or on the draw, over the wins: games, wins and the win rate. */
export interface WinSideRate {
  games: number;
  wins: number;
  win_rate: number | null;
}

/** What the tracker saw over the wins (`result=win`). */
export interface TrackerSawWins {
  opponent_conceded_by_turn_6: ReviewCount;
  after_mulligan: ReviewCount & { to_five_or_fewer: number; to_five_or_fewer_before: number | null };
  won_at_low_life: ReviewCount;
  play: WinSideRate & { before: WinSideRate | null };
  draw: WinSideRate & { before: WinSideRate | null };
  /** With `commander: true`, `opponent_deck` is the opponent commander's card name (partners joined " / "). */
  beat_most: (ReviewCount & { opponent_deck: string; colors: string; commander?: boolean }) | null;
}

export interface TrackerSaw {
  after_two_losses: ReviewCount;
  conceded_by_turn_6: ReviewCount;
  after_mulligan: ReviewCount & { to_five_or_fewer: number; to_five_or_fewer_before: number | null };
  mana_screw: ReviewCount;
  flood: ReviewCount;
  land_streak: ReviewCount;
  play: SideRate & { before: SideRate | null };
  draw: SideRate & { before: SideRate | null };
  /** With `commander: true`, `opponent_deck` is the opponent commander's card name (partners joined " / "). */
  lost_to_most: (ReviewCount & { opponent_deck: string; colors: string; commander?: boolean }) | null;
}

export interface YouSaidRow extends ReviewCount {
  label: string;
  own: boolean;
  hidden: boolean;
}

export interface NoteWithoutReason {
  game_id: string;
  started_at: string;
  note: string;
  deck: string;
  opponent_deck: string | null;
}

export interface ReviewData {
  ready: boolean;
  period: ReviewPeriod;
  weeks: { first: string; last: string }[];
  losses: number;
  reviewed: number;
  to_review: number;
  quick_to_review: number;
  nothing_to_learn: number;
  with_reason: number;
  reviewed_this_week: number;
  last_reviewed_at: string | null;
  oldest_unreviewed: { game_id: string; started_at: string } | null;
  strip: { game_id: string; started_at: string; state: LossState }[];
  loss_games: ReviewLoss[];
  reasons: ReasonOption[];
  you_said: YouSaidRow[];
  /** `TrackerSawWins` on the wins' payload (`result: "win"`). */
  tracker_saw: TrackerSaw | TrackerSawWins;
  /** Always empty: every older tag became a reason at the update. */
  older_tags: unknown[];
  /** The reasons the update made from the old tags, until each is renamed (absent with none). */
  tags_converted?: { shown: number; hidden: number };
  notes_without_reason: NoteWithoutReason[];
  /** The Deck and Format pickers (absent from an older tracker). */
  filter_options?: FilterOptions;
  /** Only on the wins' payload. */
  result?: 'win';
  /** Wins only: the unreviewed wins the tracker flags. */
  worth_a_look_count?: number;
  /** Wins only: the deck lost to most in the period (3 losses or more), or null. */
  toughest_matchup?: { opponent_deck: string; colors: string; losses: number; commander?: boolean } | null;
}

/** What the page asks for: a deck, a format and a period. */
export interface ReviewQuery {
  deck?: string;
  format?: string;
  /** A number of calendar days, or null for all time. */
  days: number | null;
  /** The wins (left out for the losses). */
  result?: 'win';
}

export function reviewQueryString(query: ReviewQuery): string {
  const params = new URLSearchParams();
  if (query.result === 'win') params.set('result', 'win');
  if (query.deck) params.set('deck', query.deck);
  if (query.format) params.set('format', query.format);
  if (query.days) params.set('days', String(query.days));
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** A refusal from a write, with the server's own words (and its whole answer, when it was JSON). */
export class ReviewWriteError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ReviewWriteError';
    this.status = status;
    this.body = body;
  }
}

async function errorBody(response: Response): Promise<{ text: string; body: Record<string, unknown> }> {
  try {
    const text = (await response.text()).trim();
    try {
      const body = JSON.parse(text) as Record<string, unknown>;
      if (body && typeof body.error === 'string' && body.error) return { text: body.error, body };
    } catch {
      // Not JSON: the text itself.
    }
    if (text) return { text, body: {} };
  } catch {
    // No body.
  }
  return { text: `HTTP ${response.status}`, body: {} };
}

async function errorText(response: Response): Promise<string> {
  return (await errorBody(response)).text;
}

export async function fetchReview(query: ReviewQuery, signal?: AbortSignal): Promise<ReviewData> {
  const response = await fetch(`/api/review${reviewQueryString(query)}`, { signal });
  if (!response.ok) {
    throw new Error(`Review API returned ${response.status}: ${await errorText(response)}`);
  }
  return response.json() as Promise<ReviewData>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const failure = await errorBody(response);
    throw new ReviewWriteError(response.status, failure.text, failure.body);
  }
  return response.json() as Promise<T>;
}

export interface GameReviewAnswer {
  game_id: string;
  reasons: string[];
  nothing_to_learn: boolean;
  reviewed: boolean;
}

/** Pick (`on`) or unpick one reason on one game. */
export function setGameReason(gameId: string, reason: string, on: boolean): Promise<GameReviewAnswer> {
  return post('/api/game/reasons', { game_id: gameId, reason, on });
}

/** Set or clear one game's Nothing to learn. */
export function setNothingToLearn(gameId: string, value: boolean): Promise<GameReviewAnswer> {
  return post('/api/game/reasons', { game_id: gameId, nothing_to_learn: value });
}

/** Mark several losses Nothing to learn at once (the quick concessions). */
export function markNothingToLearn(gameIds: string[]): Promise<{ updated: number; game_ids: string[] }> {
  return post('/api/game/reasons', { game_ids: gameIds, nothing_to_learn: true });
}

export interface OwnReasonAnswer {
  reason: ReasonOption;
  created: boolean;
  reasons: ReasonOption[];
}

/**
 * Add a reason on a side: a new one of your own for this outcome, one already on the list switched on there again, or a deleted
 * built-in reason of the side brought back.
 */
export function addOwnReason(label: string, side: ReviewSide = 'loss'): Promise<OwnReasonAnswer> {
  return post('/api/review/reasons', side === 'win' ? { label, side } : { label });
}

// --- Settings → Review reasons ------------------------------------------------

/** One reason as Settings lists it (`GET /api/review/reasons`). */
export interface ReasonEntry {
  label: string;
  /** A built-in reason's name in the tracker (its key), or null for one of your own. */
  builtin: string | null;
  own: boolean;
  /** The sides it is listed on. */
  sides: ReviewSide[];
  hidden_loss: boolean;
  hidden_win: boolean;
  /** A built-in reason you deleted: off the list until added back. */
  deleted: boolean;
  /** "tags": made from your old tags and not renamed since. */
  origin: string | null;
  bo3_only: boolean;
  /** The tracker suggests it from the land draws (Flood, Mana screw). */
  suggested: boolean;
  losses: number;
  wins: number;
}

export interface ReasonList {
  ready: boolean;
  /** False until the tracker has updated the database: the list can be read, not changed. */
  editable: boolean;
  reasons: ReasonEntry[];
  /** Total across both lists. The limit applies independently to each list. */
  own: number;
  max_own: number;
  max_label: number;
}

/** What deleting a reason would take with it. */
export interface ReasonDetail {
  label: string;
  losses: number;
  wins: number;
  /** Games it alone marks as reviewed. */
  back_to_review: number;
  suggested: boolean;
}

export async function fetchReasonList(signal?: AbortSignal): Promise<ReasonList> {
  const response = await fetch('/api/review/reasons', { signal });
  if (!response.ok) throw new Error(await errorText(response));
  return response.json() as Promise<ReasonList>;
}

export async function fetchReasonDetail(label: string, side: ReviewSide): Promise<ReasonDetail | null> {
  const params = new URLSearchParams({ label, side });
  const response = await fetch(`/api/review/reasons?${params.toString()}`);
  if (!response.ok) throw new Error(await errorText(response));
  return ((await response.json()) as { detail?: ReasonDetail | null }).detail ?? null;
}

interface ListAnswer {
  list: ReasonList;
}

/** One side's Shown switch, for any reason. */
export function setReasonShown(label: string, side: ReviewSide, shown: boolean): Promise<ListAnswer> {
  return post('/api/review/reasons', { label, side, hidden: !shown, list: true });
}

/** Add a reason from Settings (see `addOwnReason`). */
export function addReason(label: string, side: ReviewSide): Promise<ListAnswer & { created: boolean; reason: ReasonOption }> {
  return post('/api/review/reasons', { label, side, list: true });
}

/**
 * Rename a reason. A name another reason has is refused (409, `error_code`
 * "exists", with the games that would move) unless `merge` is true.
 */
export function renameReason(
  label: string,
  renameTo: string,
  side: ReviewSide,
  merge = false,
): Promise<ListAnswer & { renamed: string; merged: boolean }> {
  return post('/api/review/reasons', { label, side, rename_to: renameTo, merge, list: true });
}

/** Delete a reason from the list and from every game that has it; `removed.undo` puts it back for a minute. */
export function deleteReason(
  label: string,
  side: ReviewSide,
): Promise<ListAnswer & { removed: { label: string; games: number; undo: string } }> {
  return post('/api/review/reasons', { label, side, delete: true, list: true });
}

export function undoDeleteReason(token: string): Promise<ListAnswer & { restored: { label: string; games: number } }> {
  return post('/api/review/reasons', { undo: token, list: true });
}

/**
 * Save a game's note and nothing else: the tags an older version stored stay
 * as they are.
 */
export async function saveLossNote(gameId: string, note: string): Promise<void> {
  await post('/api/game/annotation', { game_id: gameId, note });
}
