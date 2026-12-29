import type { ReplayBookmark } from './bookmarks';
import type { ReasonOption } from './review/reviewApi';
import type { ReplayAvailability, ReplayStream } from './replay/types';
import type { UpdateSettings } from './updateStatus';
import type { DamageBasis } from './damageCount';
import type { CardFacts } from './deckManagerApi';

export type { ReplayAvailability, ReplayStream } from './replay/types';

export interface DeckVisual {
  card_id: number | null;
  card_name: string | null;
  type_category: string;
  image_url: string | null;
  /** By-name Scryfall URL tried when image_url (arena-id) 404s — new sets
      often reach Scryfall before their Arena-ID mapping does. */
  image_fallback_url?: string | null;
  source: 'local_metadata' | 'deck_name' | 'commander';
}

export interface Summary {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  win_rate: number | null;
  /** Player name owning most of the tracked history (multi-account safe). */
  player_name?: string | null;
}

export interface DeckRow {
  deck_name: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  deck_visual: DeckVisual;
  /** WUBRG letters from the newest decklist's casting costs (e.g. "WR"). */
  colors?: string;
  /** Start of the newest game with this deck (within the current filters). */
  last_played?: string | null;
}

export interface FormatRow {
  format_label: string;
  /** Comma-joined raw queue identifiers, kept for debugging (not displayed). */
  raw_formats: string;
  /** A game without a recorded duration contributes to neither value. */
  duration_seconds?: number | null;
  timed_games?: number;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  /** A Midweek Magic / Momir / Welcome Deck Duels format whose games you chose to save. */
  saved_mode?: boolean;
}

export interface PlayDrawRow {
  play_draw: string | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  avg_mulligans?: number | null;
}

export interface DeckPlayDrawRow {
  deck_name: string;
  play_draw: string | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface DrawQualityRow {
  game_id: string;
  started_at: string;
  deck_name: string;
  outcome: string | null;
  cards_seen: number | null;
  lands_seen: number | null;
  land_seen_pct: number | null;
  opening_cards: number | null;
  known_draws: number | null;
}

export interface DrawnCardRow {
  display_name: string;
  type_category: string | null;
  times_drawn: number;
  games_seen: number;
  pct_of_games: number | null;
}

export interface CombatDeckRow {
  deck_name: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  avg_damage_dealt: number | null;
  avg_damage_taken: number | null;
  avg_attack_steps: number | null;
  attackers_per_attack: number | null;
  attackers_lost: number | null;
  blockers_lost: number | null;
  trade_ratio: number | null;
  avg_life_gained: number | null;
  avg_player_turns: number | null;
  damage_per_turn?: number | null;
  aggression_profile: 'Aggro' | 'Midrange' | 'Control' | null;
  /** Only "new" averages use Arena damage events. Older servers can send "old"
      or omit the field, in which case the damage and profile are unavailable. */
  damage_basis?: DamageBasis;
  /** How many games those averages cover. */
  damage_games?: number;
  /** Damage to creatures and planeswalkers per game; null on the old basis. */
  avg_damage_to_permanents?: number | null;
}

export interface CombatSplitRow {
  split: string;
  games: number;
  avg_damage_dealt: number | null;
  avg_damage_taken: number | null;
  damage_basis?: DamageBasis;
  damage_games?: number;
  avg_damage_to_permanents?: number | null;
  avg_attack_steps: number | null;
  avg_life_gained: number | null;
  avg_cards_drawn: number | null;
  avg_cards_denied: number | null;
  avg_duration_seconds?: number | null;
}

export interface ScheduleRow {
  label: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  weekday?: number;
  bucket?: number;
}

export interface FatigueRow {
  bucket: number;
  label: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface MatchLevelSummary {
  /** Decided matches: a Bo3 counts once (2-1 = one win); Bo1 game = one match. */
  matches: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  longest_win: number;
  longest_loss: number;
}

export interface StreakSummary {
  games: number;
  current: { kind: string; length: number } | null;
  longest_win: number;
  longest_loss: number;
}

export interface OutcomeReasonRow {
  reason: string;
  wins: number;
  losses: number;
  games: number;
}

export interface OpenerLandRow {
  lands: number;
  label: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  avg_mulligans?: number | null;
}

export interface TopOpponentRow {
  opponent_name: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  last_played: string | null;
}

export interface OpponentListRow extends TopOpponentRow {
  first_played: string | null;
}

export interface OpponentColorRow {
  color_label: string;
  colors: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  pct_of_games?: number | null;
}

/** The Opponent Color Meta counts for one colour combination, split by the
 * player's deck; summed over `deck_name` they equal that combination's row. */
export interface OpponentColorDeckRow {
  color_label: string;
  colors: string;
  deck_name: string;
  games: number;
  wins: number;
  losses: number;
}

export interface BrawlQueueRow {
  format_label: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface BrawlSummary {
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  queues: BrawlQueueRow[];
}

export interface CommanderRow {
  commander: string;
  colors: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface OpponentThreatRow {
  display_name: string;
  type_category: string;
  games: number;
  plays: number;
  wins: number;
  losses: number;
  loss_rate: number | null;
}

/** One of your decks against one opponent deck name, as every page shows it
 * (constructed games only; Brawl and limited are left out). */
export interface MatchupRow {
  deck_name: string;
  /** Null for the deck's "Not named" row: opponents with only a colour name. */
  opponent_deck: string | null;
  /** Every game, draws and unknown results included. */
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  /** Bo3 matches only: wins and losses in each match's first game... */
  g1_wins: number;
  g1_losses: number;
  /** ...and in its games 2-3. */
  later_wins: number;
  later_losses: number;
}

/** One shown opponent deck name: its colours (WUBRG letters, '' when unknown)
 * and where the name came from ('list', 'rule', 'ai', 'role', 'makeup', 'user'
 * or 'renamed'). */
export interface MatchupDeckInfo {
  opponent_deck: string;
  colors: string;
  source: string;
  /** The name's type part ("Lifegain" in "Orzhov Lifegain"); absent from an older tracker. */
  type?: string;
  /** The archetype the grid groups it under: the type, or colours and type for the
   * six roles ("Azorius Control"). Absent from an older tracker. */
  group?: string;
}

export interface WinLoss {
  wins: number;
  losses: number;
}

/** A record with its games: draws and unfinished games count in `games` only. */
export interface GameRecord extends WinLoss {
  games: number;
}

/** A nonland card the opponent deck played, and in how many of its games. */
export interface MatchupCard {
  display_name: string;
  type_category: string | null;
  games: number;
}

/** One of the matchup's latest games: an All Games row, with the opponent's shown deck name. */
export interface MatchupRecentGame extends AllGamesRow {
  opponent_deck?: string | null;
}

/** The art behind the matchup page's header: the card the deck played against you most. */
export interface MatchupArt {
  card_name: string;
  image_url: string;
  image_fallback_url?: string | null;
}

/** One of your decks against the opponent deck of a `/api/matchup` answer. */
export interface MatchupOwnDeck {
  deck_name: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

/** A name the answer covers; colours, source and type are absent from an older tracker. */
export interface MatchupName {
  wins?: number;
  losses?: number;
  name: string;
  games: number;
  colors?: string | null;
  source?: string | null;
  type?: string | null;
}

/** `/api/matchup`: every game in view against one opponent deck name, or a group's names. */
export interface MatchupDetail {
  opponent_deck: string;
  /** The group asked for, as the data spells it; null for names. Absent from an older tracker. */
  group?: string | null;
  colors: string;
  source: string | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  last_faced: string | null;
  play: WinLoss;
  draw: WinLoss;
  /** Ranked queues (the label says "(Ranked)") and every other queue or event.
   * These splits are absent from an older tracker. */
  ranked?: GameRecord;
  unranked?: GameRecord;
  /** Games in Best-of-1 and in Best-of-3 matches. */
  bo1?: GameRecord;
  bo3?: GameRecord;
  /** Best-of-3 games by Arena's game number. */
  game1?: GameRecord;
  game2?: GameRecord;
  game3?: GameRecord;
  /** Best-of-3 matches, each once; a match level in view counts only in `matches`. */
  bo3_matches?: { matches: number; wins: number; losses: number };
  /** The plan key also covers exact-name links. Older trackers omit these fields. */
  plan_group?: string;
  insights?: {
    avg_turns: number | null;
    turn_games: number;
    mulliganed: number;
    mulligan_games: number;
  };
  cards: MatchupCard[];
  /** The first card's art; null without cards, absent from an older tracker. */
  art?: MatchupArt | null;
  /** The newest games in view (30 at most), newest first. */
  recent: MatchupRecentGame[];
  /** The names asked for that had games, most games first; absent from an older tracker. */
  names?: MatchupName[];
  /** Your decks against it, most games first; absent from an older tracker. */
  decks?: MatchupOwnDeck[];
}

export interface ManaReadinessRow {
  threshold: number;
  label: string;
  games: number;
  on_time_games: number;
  on_time_pct: number;
  on_time_win_rate: number | null;
  behind_games: number;
  behind_win_rate: number | null;
}

export interface MomentumRow {
  split: string;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  avg_mulligans: number | null;
  on_play_pct: number | null;
}

export interface RecentGameRow {
  game_id: string;
  match_id?: string | null;
  game_number?: number | null;
  started_at: string;
  deck_name: string;
  format_label: string;
  best_of?: number | null;
  match_wins?: number | null;
  match_losses?: number | null;
  /** The match's stored result (Arena's, or settled); absent without it or from older trackers. */
  match_result?: string | null;
  outcome: string | null;
  mulligans: number | null;
  went_first?: number | null;
  duration_seconds: number | null;
  total_turns: number | null;
  flood_reasons: string[];
  is_flood: boolean;
  screw_reasons?: string[];
  is_screw?: boolean;
  /** An unusual run of land draws that was not flood by itself. */
  streak_reasons?: string[];
  is_land_streak?: boolean;
  /** Opponent's revealed WUBRG colors (e.g. "UR"); empty when nothing colored was seen. */
  opp_colors?: string;
  /** Your deck's WUBRG colors (same derivation as the Decks table). */
  deck_colors?: string;
  /** Brawl: commander names (partners joined with " & "); null outside Brawl. */
  player_commander?: string | null;
  opponent_commander?: string | null;
  player_commander_colors?: string | null;
  opponent_commander_colors?: string | null;
  /**
   * The player's and the opponent's commanders as stored (partners: two), on
   * game list rows (All Games, Challenges) only for a game where either seat
   * has one (either list may be empty); absent on every other row.
   */
  commanders?: string[];
  opponent_commanders?: string[];
  /** Opponent's display name; absent on older servers. */
  opponent_name?: string | null;
  /** Replay availability (also inherited by AllGamesRow). */
  replay?: ReplayAvailability;
}

export interface AllGamesRow extends RecentGameRow {
  duration_seconds: number | null;
  total_turns: number | null;
  mulligans: number | null;
  cards_seen: number | null;
  lands_seen: number | null;
  land_seen_pct: number | null;
}

export interface AllGamesResponse {
  games: AllGamesRow[];
  total: number;
}

export interface MatchRow {
  match_id: string;
  started_at: string | null;
  raw_format: string | null;
  format_label: string;
  best_of: number | null;
  deck_name: string;
  games: number;
  wins: number;
  losses: number;
  record: string;
  outcome: string | null;
}

/** One local calendar day with games, by each game's start time. */
export interface DayRow {
  /** YYYY-MM-DD */
  day: string;
  first_game_at: string;
  last_game_at: string | null;
  /** Time in games that day (summed game lengths). */
  duration_seconds: number | null;
  /** Separate stretches of play: a game an hour or more after the last one ended starts a new one. Missing from older trackers. */
  sittings?: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Games on the play / on the draw; games with unknown turn order count in neither. */
  on_play?: number | null;
  on_draw?: number | null;
  win_rate: number | null;
}

export interface TrendRow {
  before_range?: boolean;
  game_id: string;
  started_at: string;
  outcome: string;
}

export interface RankProgressRow {
  match_result?: string | null;
  id: number;
  captured_at: string;
  season_ordinal: number;
  rank_class: string;
  rank_level: number;
  rank_step: number;
  rank_steps: number;
  raw_step?: number | null;
  rank_score: number;
  rank_label: string;
  matches_won: number | null;
  matches_lost: number | null;
  mythic_percentile: number | null;
  mythic_rank: number | null;
  game_id: string | null;
  outcome: string | null;
  best_of: number | null;
  deck_name: string | null;
}

export interface FormatOption {
  raw_format: string;
  format_label: string;
  /** A Midweek Magic / Momir / Welcome Deck Duels format whose games you chose to save. */
  saved_mode?: boolean;
}

export interface FilterOptions {
  decks: string[];
  formats: FormatOption[];
  rank_seasons?: number[];
}

export interface SnapshotFilters {
  search?: import('./gameSearch').GameSearch;
  deck?: string;
  format?: string;
  days?: number;
  season?: number;
  /** ISO date (YYYY-MM-DD) lower bound, inclusive. */
  since?: string;
  /** ISO date (YYYY-MM-DD) upper bound, inclusive. */
  until?: string;
  /** Opponent WUBRG color-combo filter (client-side, All Games page only). */
  colors?: string;
  /** Your deck's WUBRG color-combo filter (client-side: All Games and All Decks). */
  deckColors?: string;
  /** Minimum games per deck in the current view (All Decks only, client-side). */
  minGames?: number;
  /** Format quick-filter chip id (client-side, All Games page only). */
  quick?: string;
  /** Overview Formats drill-down by normalized queue or Limited group, local to All Games. */
  queue?: string;
}

export interface PlayerInventory {
  captured_at: string;
  gems: number | null;
  gold: number | null;
  vault_progress: number | null;
  wc_common: number | null;
  wc_uncommon: number | null;
  wc_rare: number | null;
  wc_mythic: number | null;
}

export interface DashboardSnapshot {
  summary: Summary;
  decks: DeckRow[];
  formats: FormatRow[];
  midweek_formats: FormatRow[];
  play_draw: PlayDrawRow[];
  deck_play_draw: DeckPlayDrawRow[];
  draw_quality: DrawQualityRow[];
  drawn_cards: DrawnCardRow[];
  momentum: MomentumRow[];
  combat_decks: CombatDeckRow[];
  combat_split: CombatSplitRow[];
  mana_readiness: ManaReadinessRow[];
  /** Overall flood/screw/normal split for the homepage Land Statistics. */
  land_profile?: DeckLandProfile | null;
  /** Newest wildcard / currency snapshot Arena restated in its log; absent until seen. */
  inventory?: PlayerInventory | null;
  schedule: { by_weekday: ScheduleRow[]; by_time_of_day: ScheduleRow[] };
  fatigue: FatigueRow[];
  streaks: StreakSummary;
  match_summary?: MatchLevelSummary;
  ranked_summary?: MatchLevelSummary;
  ranked_season_summary?: (MatchLevelSummary & { season_ordinal: number }) | null;
  outcome_reasons: OutcomeReasonRow[];
  opener_lands: OpenerLandRow[];
  opponent_threats: OpponentThreatRow[];
  opponent_colors?: OpponentColorRow[];
  top_opponents?: TopOpponentRow[];
  opponents_total?: number;
  brawl?: BrawlSummary;
  your_commanders?: CommanderRow[];
  faced_commanders?: CommanderRow[];
  matchups: MatchupRow[];
  /** Colours and name source per opponent deck name (absent from an older tracker). */
  matchup_decks?: MatchupDeckInfo[];
  /** `opponent_colors` split by your deck (absent from an older tracker). */
  opponent_color_decks?: OpponentColorDeckRow[];
  recent: RecentGameRow[];
  matches: MatchRow[];
  /** Every day with games matching the filters, newest first; missing from older trackers. */
  days_played?: DayRow[];
  trend: TrendRow[];
  rank_progress?: RankProgressRow[];
  filter_options: FilterOptions;
}

export interface DeckProfile {
  avg_duration_seconds: number | null;
  avg_turns: number | null;
  avg_mulligans: number | null;
  on_play_pct: number | null;
}

export interface CardPerformanceRow {
  display_name: string;
  type_category: string;
  games_seen: number;
  times_played: number;
  times_drawn: number;
  wins_when_seen: number;
  losses_when_seen: number;
  win_rate_when_seen: number | null;
}

export interface OpeningHandRow {
  display_name: string;
  type_category: string;
  games_in_opener: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface MulliganRow {
  mulligans: number;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface DeckGameRow {
  game_id: string;
  started_at: string;
  outcome: string | null;
  is_flood?: boolean;
  is_screw?: boolean;
  is_land_streak?: boolean;
  duration_seconds: number | null;
  total_turns: number | null;
  player_avg_turn_seconds: number | null;
  opponent_avg_turn_seconds: number | null;
  raw_format: string | null;
  format_label: string;
  mulligans: number | null;
  play_draw: string | null;
  opp_colors?: string;
  replay?: ReplayAvailability;
}

export interface DeckPlayedManaCard {
  display_name: string;
  type_category: string;
  times_played: number;
}

export interface DeckPlayedManaSeat {
  /** Total turns this seat took across the deck's games; null if untracked. */
  turns: number | null;
  cards: DeckPlayedManaCard[];
}

/** Raw inputs for client-side mana-value stats (costs come from card_mana / Scryfall). */
export interface DeckPlayedMana {
  player?: DeckPlayedManaSeat;
  opponent?: DeckPlayedManaSeat;
}

/** Arena-card-DB mana costs keyed by display name (Scryfall notation). */
export type CardManaMap = Record<string, { mana_cost: string; mana_value: number }>;

export interface DeckExportCard {
  display_name: string;
  quantity: number;
  type_category: string;
}

export interface DeckExport {
  available: boolean;
  source_game_id: string | null;
  main_deck: DeckExportCard[];
  sideboard: DeckExportCard[];
  text: string | null;
}

export interface DeckCompositionRow {
  display_name: string;
  type_category: string;
  copies: number;
  games_in_deck: number;
  games_seen: number;
  games_seen_multiple: number;
  times_seen: number;
  seen_pct: number | null;
  multiple_pct: number | null;
  expected_seen: number;
  seen_delta: number;
  wins_when_seen: number;
  losses_when_seen: number;
  win_rate_when_seen: number | null;
  wins_when_not_seen: number;
  losses_when_not_seen: number;
  win_rate_when_not_seen: number | null;
  /** Only ever in the main deck of a game 2 or 3 (boarded in), never in a registered list. */
  post_board_only?: boolean;
}

export interface DeckVersionRow {
  version: number;
  first_played: string | null;
  last_played: string | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  added: string[];
  removed: string[];
}

export interface DeckSideboardRecord {
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface SideboardSwapRow {
  display_name: string;
  boarded_in: number;
  boarded_out: number;
  games_in: number;
  wins_in: number;
  losses_in: number;
  win_rate_in: number | null;
  vs_in: string;
  vs_out: string;
}

export interface DeckSideboardSummary {
  matches: number;
  game_one: DeckSideboardRecord;
  post_board: DeckSideboardRecord;
  boarded_in: { display_name: string; copies: number }[];
  swaps?: SideboardSwapRow[];
}

export interface DeckAccountRow {
  name: string;
  games: number;
}

export interface LandSplit {
  flood_games: number;
  screw_games: number;
  normal_games: number;
}

export interface DeckLandProfile extends LandSplit {
  deck_size: number | null;
  lands: number | null;
  classified_games: number;
  /** Only games in mana_readiness. Older trackers return the full split alone. */
  with_turns?: LandSplit;
  /** Deck-level draw-quality averages across the classified games. */
  avg_cards_seen?: number | null;
  avg_lands_seen?: number | null;
  lands_seen_pct?: number | null;
  avg_cards_drawn?: number | null;
  avg_lands_drawn?: number | null;
  lands_drawn_pct?: number | null;
  expected_land_pct?: number | null;
  expected_lands_seen?: number | null;
}

/** One seat's average turn-time telemetry across a deck's games. */
export interface DeckTurnTimingSide {
  avg_total_seconds: number | null;
  avg_turn_seconds: number | null;
  turns_timed: number;
  games: number;
}

/** One seat's per-game averages; null = never tracked. */
export interface DeckInteractionSide {
  attack_steps: number | null;
  attacking_creatures: number | null;
  attackers_lost: number | null;
  blocking_creatures: number | null;
  blockers_lost: number | null;
  damage_dealt: number | null;
  damage_taken: number | null;
  /** New-basis games only (migration 42). */
  damage_to_permanents?: number | null;
  life_lost: number | null;
  self_damage: number | null;
  /** New-basis games only; null where the source of a loss is not known. */
  life_paid?: number | null;
  life_gained: number | null;
  poison_added: number | null;
  cards_played: number | null;
  cards_drawn: number | null;
  cards_discarded: number | null;
  cards_milled: number | null;
  cards_exiled: number | null;
  library_remaining?: number | null;
  removal_played: number | null;
  removal_drawn: number | null;
  wipes_played: number | null;
  wipes_drawn: number | null;
  bounces_played: number | null;
  bounces_drawn: number | null;
  counters_played: number | null;
  counters_drawn: number | null;
  counters_landed: number | null;
  counters_failed: number | null;
  creatures_removed: number | null;
  noncreatures_removed: number | null;
  creatures_bounced: number | null;
  noncreatures_bounced: number | null;
  lands_lost: number | null;
  lands_replaced: number | null;
  lands_unreplaced: number | null;
  land_replacement_pct: number | null;
  tokens_created: number | null;
  tokens_destroyed: number | null;
  tokens_sacrificed: number | null;
  tokens_exiled: number | null;
  scries: number | null;
  scry_cards: number | null;
  scry_top: number | null;
  scry_bottom: number | null;
}

/** Per-game interaction averages for both seats, mirroring the game page. */
export interface DeckInteractionProfile {
  games_tracked: number;
  /** Which games the damage columns average (see CombatDeckRow). */
  damage_basis?: DamageBasis;
  damage_games?: number;
  /** Every game in view, for "from N of M games". */
  games?: number;
  player: DeckInteractionSide;
  opponent: DeckInteractionSide;
}

/** Match-level records by queue. Only splits with matches are present. */
export interface DeckModeSplits {
  standard?: {
    ranked: MatchLevelSummary | null;
    unranked: MatchLevelSummary | null;
    bo1: MatchLevelSummary | null;
    bo3: MatchLevelSummary | null;
  };
  brawl?: {
    competitive: MatchLevelSummary | null;
    casual: MatchLevelSummary | null;
  };
}

export interface DeckPlayDrawSide {
  games: number;
  wins: number;
  losses: number;
}

/** The deck's games by turn order; games with no known turn order are in neither. */
export interface DeckPlayDraw {
  play: DeckPlayDrawSide;
  draw: DeckPlayDrawSide;
}

export interface DeckDetail {
  deck_name: string;
  deck_visual: DeckVisual;
  /** Brawl decks: the commander(s) this deck brought (most recent first). */
  commanders?: CommanderRef[];
  /** Brawl decks: record against each opponent commander faced. */
  faced_commanders?: CommanderRow[];
  /** WUBRG letters from the newest decklist's casting costs (e.g. "B"). */
  deck_colors?: string;
  /** Start of the newest game ever played with this deck (ignores page filters). */
  last_played?: string | null;
  deck_export: DeckExport;
  summary: Summary;
  profile: DeckProfile;
  /** Games, wins and losses on the play and on the draw (absent from an older tracker). */
  play_draw?: DeckPlayDraw | null;
  combat_profile: CombatDeckRow | null;
  interaction_profile?: DeckInteractionProfile | null;
  played_mana?: DeckPlayedMana | null;
  card_mana?: CardManaMap;
  turn_timing?: {
    player?: DeckTurnTimingSide;
    opponent?: DeckTurnTimingSide;
  } | null;
  mode_splits?: DeckModeSplits | null;
  streaks?: StreakSummary | null;
  composition: DeckCompositionRow[];
  versions: DeckVersionRow[];
  opponent_colors?: OpponentColorRow[];
  sideboard: DeckSideboardSummary | null;
  accounts?: DeckAccountRow[];
  land_profile?: DeckLandProfile | null;
  mana_readiness: ManaReadinessRow[];
  formats: FormatRow[];
  midweek_formats: FormatRow[];
  /** This deck's matchups (absent from an older tracker). */
  matchups?: MatchupRow[];
  /** Colours and name source per opponent deck name (absent from an older tracker). */
  matchup_decks?: MatchupDeckInfo[];
  card_performance: CardPerformanceRow[];
  opening_hands: OpeningHandRow[];
  mulligans: MulliganRow[];
  /** Named copies put on the bottom after keeping, and games with recorded choices. */
  bottomed?: { games: number; cards: { display_name: string; copies: number }[] };
  recent: DeckGameRow[];
  trend: TrendRow[];
}

export type CaptureQuality = Partial<Record<"excluded" | "mid_game" | "disabled" | "incomplete" | "dropped" | "summarized" | "fact_errors" | "write_errors" | "retries", number>>;

export interface GameHeader {
  match_result?: string | null;
  capture?: CaptureQuality;
  game_id: string;
  match_id: string;
  game_number: number | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  total_turns: number | null;
  player_turns: number | null;
  opponent_turns: number | null;
  outcome: string | null;
  outcome_reason: string | null;
  raw_format: string | null;
  format_label: string;
  best_of: number | null;
  replay?: ReplayAvailability;
}

export interface CommanderRef {
  card_name: string;
  colors: string;
}

export interface GameParticipant {
  id?: string;
  role: string;
  /** Brawl commander(s) this seat brought; empty/absent outside Brawl. */
  commanders?: CommanderRef[];
  seat_id?: number | null;
  display_name?: string | null;
  deck_name?: string | null;
  deck_archetype?: string | null;
  /** Opponent deck name matched from the deck-names file (absent from older servers). */
  deck_match?: string | null;
  /** Where ``deck_match`` came from; "none" when tried and nothing was found, "user"
   * when the player set it. */
  deck_match_source?: 'list' | 'rule' | 'role' | 'makeup' | 'user' | 'none' | null;
  /** The opponent deck name to show: the shown name, else the colour label. */
  deck_label?: string | null;
  /** Where ``deck_label`` came from ("ai": Deck AI, "colors": the colour label,
   * "user": the player's name for the match, "renamed": a rename rule's). */
  deck_label_source?: 'list' | 'rule' | 'ai' | 'role' | 'makeup' | 'colors' | 'user' | 'renamed' | null;
  /** The automatic name a rename rule replaced (source "renamed" only). */
  deck_label_renamed_from?: string | null;
  /** The type part of the shown name, the name editor's starting value ("" for a colour name). */
  deck_label_type?: string;
  /** Whether the player can change this match's name (constructed, a database with the columns). */
  deck_name_editable?: boolean;
  /** The name the matchup page counts this game under (constructed, with a shown deck
   * name); null for Brawl, limited and a colour label, absent from an older tracker. */
  matchup_name?: string | null;
  matchup_group?: string | null;
  went_first?: number | null;
  mulligans?: number | null;
  opening_hand_size?: number | null;
  starting_life?: number | null;
  ending_life?: number | null;
  colors?: string | null;
  color_label?: string | null;
}

export interface GameCardRow {
  display_name: string;
  type_category: string;
}

/** One card of the deck a game was played with: main deck, sideboard or a Brawl commander. */
export interface GameDeckCardRow {
  display_name: string;
  quantity: number;
  type_category: string;
  deck_zone: 'deck' | 'sideboard' | 'commander';
}

export interface GameOpeningHandRow extends GameCardRow {
  hand_position: number;
  copy_number: number;
}

export interface MulliganHandCard extends GameCardRow {
  hand_position: number;
  bottomed: boolean;
}

export interface MulliganHand {
  hand_number: number;
  cards: MulliganHandCard[];
}

export interface GameDrawnCardRow extends GameCardRow {
  turn_number: number | null;
  draw_position: number;
  copy_number: number;
}

export interface GamePlayedCardRow extends GameCardRow {
  played_count: number;
  /** Turn of every cast/play from the timeline (recasts repeat); absent on old games. */
  turns_played?: number[];
}

export interface OpponentVisibleCardRow extends GamePlayedCardRow {
  drawn_count: number;
  discarded_count: number;
  milled_count: number;
  exiled_count: number;
  /** First turn this card surfaced (cast, land, zone change, revealed draw). */
  first_seen_turn?: number | null;
}

export type TimelineTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'card'; text: string; card_name: string; card_type?: string | null };

export interface GameTimelineRow {
  detail?: boolean;
  /** `game_events.id`; replay stream events carry it as `row_id` for deep links. */
  id?: number | null;
  turn_number: number | null;
  phase: string | null;
  step: string | null;
  event_type: string | null;
  actor_role: string | null;
  text: string;
  text_segments: TimelineTextSegment[];
  player_life: number | null;
  opponent_life: number | null;
}

export interface LifePoint {
  turn_number: number | null;
  player_life: number;
  opponent_life: number;
}

export interface GameDrawQuality {
  total_draws: number;
  identified_draws: number;
  land_draws: number;
  land_draw_pct: number | null;
  total_cards_seen?: number;
  opening_lands?: number;
  lands_seen?: number;
  land_seen_pct?: number | null;
  expected_land_rate?: number;
  /** 'decklist' (this game's list), 'deck_history' (nearest list for the same deck), or 'estimate'. */
  land_rate_source?: 'decklist' | 'deck_history' | 'estimate';
  expected_lands_seen?: number;
  flood_probability_pct?: number | null;
  screw_probability_pct?: number | null;
  longest_land_streak?: number;
  max_lands_in_eight?: number | null;
  longest_low_land_drought?: number;
  low_land_drought_lands?: number | null;
  flood_reasons?: string[];
  is_flood: boolean;
  /** False when only an unusual streak on top of a high land count made it flood. */
  statistical_flood?: boolean;
  land_streak_probability_pct?: number | null;
  land_window_probability_pct?: number | null;
  /** An unusual run of land draws, given this many draws and the deck's land share. */
  streak_reasons?: string[];
  is_land_streak?: boolean;
  screw_reasons?: string[];
  is_screw?: boolean;
}

export interface TurnTimingSummary {
  total_seconds: number | null;
  turns_timed: number;
  avg_seconds: number | null;
}

export interface GameTurnTimingRow {
  turn_number: number;
  seat_id: number | null;
  role: 'player' | 'opponent' | 'unknown';
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  timing_source: 'live' | 'estimated_header_events' | string;
}

export interface GameParticipantStatsRow {
  role: string;
  /** Cards in the deck at the start: the submitted list for you, Arena's
      opening hand + library (+ command zone) for the opponent. */
  deck_size?: number | null;
  attack_steps: number;
  attacking_creatures: number;
  attackers_lost: number | null;
  blocking_creatures: number | null;
  blockers_lost: number | null;
  damage_dealt: number | null;
  damage_taken: number | null;
  life_lost: number;
  self_damage: number | null;
  life_gained: number;
  /** Damage to creatures and planeswalkers. Null on a game counted the old
      way (before migration 42), when damage_dealt included it and could count
      a combat hit twice; that null is how a page tells the two apart. */
  damage_to_permanents?: number | null;
  /** Life lost without damage from the seat's own source; null on an old
      game, or a recounted one where the source of a loss is not known. */
  life_paid?: number | null;
  cards_played: number;
  cards_drawn: number;
  cards_discarded: number;
  cards_milled: number;
  cards_exiled: number;
  /* Removal/token tracking — null on games recorded before the feature. */
  removal_drawn?: number | null;
  removal_played?: number | null;
  wipes_drawn?: number | null;
  wipes_played?: number | null;
  bounces_drawn?: number | null;
  bounces_played?: number | null;
  creatures_removed?: number | null;
  noncreatures_removed?: number | null;
  creatures_bounced?: number | null;
  noncreatures_bounced?: number | null;
  poison_added?: number | null;
  /** Library size when the game ended; null when unknown. */
  library_remaining?: number | null;
  counters_drawn?: number | null;
  counters_played?: number | null;
  spells_countered?: number | null;
  lands_lost?: number | null;
  lands_replaced?: number | null;
  tokens_created?: number | null;
  tokens_destroyed?: number | null;
  tokens_sacrificed?: number | null;
  tokens_exiled?: number | null;
  /* Scry — null on games recorded before it was tracked. */
  scries?: number | null;
  scry_cards?: number | null;
  scry_top?: number | null;
  scry_bottom?: number | null;
}

/** One scry (later: surveil) of a game. Names are only known for the player. */
export interface GameLibraryEvent {
  id: number;
  role: 'player' | 'opponent' | null;
  turn_number: number | null;
  kind: 'scry' | 'surveil';
  looked: number;
  kept_top: number;
  bottomed: number;
  to_graveyard: number;
  source_card: string | null;
  top_names: string[] | null;
  bottom_names: string[] | null;
}

export interface GameAnnotation {
  game_id: string;
  note: string;
  tags: string[];
  updated_at?: string | null;
}

export interface AuditFindingRow {
  code: string;
  severity: string;
  table_name: string;
  row_id: string;
  message: string;
  current_value: string | null;
  suggested_value: string | null;
  repairable: boolean;
}

export interface AuditReport {
  findings: AuditFindingRow[];
  total: number;
  by_code: { code: string; count: number }[];
}

export type MatchSwaps = Record<'in' | 'out', {name: string; quantity: number}[]>;
export interface MatchGameRow {
  replay?: ReplayAvailability;
  went_first?: number | null;
  mulligans?: number | null;
  player_life?: number | null;
  opponent_life?: number | null;
  changes?: MatchSwaps | null;
  from_first?: MatchSwaps | null;
  game_id: string;
  game_number: number | null;
  outcome: string | null;
  started_at: string | null;
  duration_seconds: number | null;
  total_turns: number | null;
}

export interface DeckChangeCard {
  display_name: string;
  type_category: string;
  /** Copies in this game's maindeck (0 for fully sideboarded-out cards). */
  quantity: number;
  /** Copies gained/lost vs the deck that started the match. */
  delta: number;
}

export interface DeckChanges {
  base_game_number: number;
  deck_total: number;
  base_deck_total: number;
  lands: number;
  base_lands: number;
  cards: DeckChangeCard[];
  removed: DeckChangeCard[];
}

export interface GameDetail {
  game: GameHeader;
  /** Every game of this Bo3 match in order; empty for Bo1 games. */
  match_games?: MatchGameRow[];
  multi_account?: boolean;
  /** Bo3 games 2+: the deck taken into this game vs the match's original deck. */
  deck_changes?: DeckChanges | null;
  /** Bo3 games 2+: maindeck changes vs the earliest recorded game of the match. */
  sideboard_changes?: { added: string[]; removed: string[] } | null;
  player: GameParticipant;
  opponent: GameParticipant;
  annotation?: GameAnnotation;
  participant_stats: GameParticipantStatsRow[];
  library_events?: GameLibraryEvent[];
  opening_hand: GameOpeningHandRow[];
  /** Local card picture urls for the kept hand, by display name; only the cards the tracker knows. */
  opening_hand_images?: Record<string, string>;
  mulligan_hands?: MulliganHand[];
  /** The deck this game was played with (Your Deck); absent when no decklist was saved. */
  deck_cards?: GameDeckCardRow[];
  /** Local card picture urls for `deck_cards`, by display name; only the cards the tracker knows. */
  deck_card_images?: Record<string, string>;
  drawn: GameDrawnCardRow[];
  draw_quality: GameDrawQuality;
  turn_timing: {
    player: TurnTimingSummary;
    opponent: TurnTimingSummary;
  };
  turns: GameTurnTimingRow[];
  cards_played: GamePlayedCardRow[];
  opponent_cards: OpponentVisibleCardRow[];
  card_mana?: CardManaMap;
  timeline: GameTimelineRow[];
  timeline_details?: GameTimelineRow[];
  life_curve: LifePoint[];
  /** The Review page's reasons for this game (absent on a database without its tables). */
  reasons?: string[];
  /** Every reason offered, each with `suggested` from this game's Draw Status. */
  reason_options?: ReasonOption[];
  nothing_to_learn?: boolean;
}

export interface OpponentGameRow {
  game_id: string;
  match_id?: string | null;
  game_number?: number | null;
  match_wins?: number | null;
  match_losses?: number | null;
  /** The match's stored result (Arena's, or settled); absent without it or from older trackers. */
  match_result?: string | null;
  started_at: string;
  outcome: string | null;
  duration_seconds: number | null;
  total_turns: number | null;
  player_turns: number | null;
  opponent_turns: number | null;
  raw_format: string | null;
  format_label: string;
  best_of: number | null;
  deck_name: string;
  deck_colors?: string;
  play_draw: string;
  player_final_life: number | null;
  opponent_final_life: number | null;
  replay?: ReplayAvailability;
}

export interface OpponentDetail {
  opponent_name: string;
  summary: Summary & { matches?: number; match_wins?: number; match_losses?: number };
  games: OpponentGameRow[];
}

export interface CardSummary {
  games_seen: number;
  total_played: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface CardByDeckRow {
  deck_name: string;
  games_seen: number;
  total_played: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface CardAllUsage {
  games_seen: number;
  total_played: number;
  player_games_seen: number;
  player_played: number;
  opponent_games_seen: number;
  opponent_played: number;
}

export interface CardByRoleRow {
  role: 'player' | 'opponent';
  side_label: string;
  games_seen: number;
  total_played: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface CardOpenerImpact {
  games_in_opener: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  times_drawn: number;
}

export interface CardOpponentImpact {
  games: number;
  plays: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  loss_rate: number | null;
}

export interface CardMultiplicityBucket {
  copies_seen: number;
  label: string;
  games: number;
  pct_of_games: number;
  pct_at_least: number;
  expected_pct_at_least: number | null;
  wins: number;
  losses: number;
  win_rate: number | null;
}

export interface CardMultiplicity {
  games: number;
  buckets: CardMultiplicityBucket[];
}

export interface CardOpponentPlayable {
  /** Every color appearing in the cost's colored pips, hybrids included
      ("WR" for {R/W}); "" = no colored mana needed at all. */
  required_colors: string;
  games_possible: number;
  games_played: number;
  pct: number | null;
}

export interface CardDetail {
  card_name: string;
  image_url: string | null;
  /** Games where the opponent's revealed colors could cast this card. */
  opponent_playable?: CardOpponentPlayable | null;
  summary: CardSummary;
  all_usage: CardAllUsage;
  by_role: CardByRoleRow[];
  opponent_impact?: CardOpponentImpact;
  by_deck: CardByDeckRow[];
  multiplicity?: CardMultiplicity;
  opponent_multiplicity?: CardMultiplicity;
  opener_impact: CardOpenerImpact;
}

export interface GlobalSearchResult {
  cards: CardSearchResult[];
  decks: { deck_name: string; games: number }[];
  opponents: { display_name: string; games: number }[];
}

export interface CardSearchResult {
  card_name: string;
  type_category: string;
  games_seen: number;
  deck_count: number;
  total_played: number;
  last_seen_at: string | null;
}

export async function fetchDeckDetail(
  deckName: string,
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<DeckDetail> {
  const params = new URLSearchParams({ name: deckName });
  if (filters.format) {
    params.set('format', filters.format);
  }
  if (filters.days) {
    params.set('days', String(filters.days));
  }
  if (filters.since) {
    params.set('since', filters.since);
  }
  if (filters.until) {
    params.set('until', filters.until);
  }
  const response = await fetch(`/api/deck?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`No recorded games for deck: ${deckName}`);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<DeckDetail>;
}

export async function fetchGameDetail(gameId: string, signal?: AbortSignal): Promise<GameDetail> {
  const params = new URLSearchParams({ id: gameId });
  const response = await fetch(`/api/game?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`No recorded game for id: ${gameId}`);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<GameDetail>;
}

/**
 * `GET /api/game/share` (`src/mtga_tracker/game_share.py`): what sharing a
 * game needs beyond its page: the reason exactly as stored, the turn it
 * ended, your deck's colours, card image addresses and replay facts (typed
 * by the PDF report, `F`).
 */
export interface GameShare<F = unknown> {
  game_id: string;
  player_deck_colors: string | null;
  ended_turn: number | null;
  outcome_reason: string | null;
  /** The match's stored result (win / loss / draw); null without one, absent from older trackers. */
  match_result?: string | null;
  cards: Record<string, { image_url: string | null; art_url: string | null; print: string | null }>;
  art: { player: string | null; opponent: string | null };
  facts: Record<string, F>;
}

/**
 * `GET /api/deck/share` (`src/mtga_tracker/deck_share.py`): the deck's newest
 * registered list in view, as the game page reads a game's deck, for the
 * deck page's Share picture. An empty list when the deck has none.
 */
export interface DeckShare {
  deck_name: string;
  source_game_id: string | null;
  /** The day the list's game started (YYYY-MM-DD). */
  list_date: string | null;
  deck_cards: GameDeckCardRow[];
  deck_card_images: Record<string, string>;
  card_mana: CardManaMap;
}

export async function fetchDeckShare(
  deckName: string,
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<DeckShare> {
  const params = new URLSearchParams({ deck: deckName });
  if (filters.format) params.set('format', filters.format);
  if (filters.days) params.set('days', String(filters.days));
  if (filters.since) params.set('since', filters.since);
  if (filters.until) params.set('until', filters.until);
  const response = await fetch(`/api/deck/share?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`Dashboard API returned ${response.status}`);
  return response.json() as Promise<DeckShare>;
}

/** Thrown by fetchGameShare for a game the tracker has no record of. */
export class GameNotFoundError extends Error {}

export async function fetchGameShare<F = unknown>(gameId: string, signal?: AbortSignal): Promise<GameShare<F>> {
  const params = new URLSearchParams({ id: gameId });
  const response = await fetch(`/api/game/share?${params.toString()}`, { signal });
  if (response.status === 404) throw new GameNotFoundError(`No recorded game for id: ${gameId}`);
  if (!response.ok) throw new Error(`Dashboard API returned ${response.status}`);
  return response.json() as Promise<GameShare<F>>;
}

/** Thrown by fetchReplay when the game exists but has nothing to replay. */
export class ReplayUnavailableError extends Error {
  readonly reason: string | null;

  constructor(reason: string | null) {
    super(reason ? `Replay unavailable: ${reason}` : 'Replay unavailable');
    this.name = 'ReplayUnavailableError';
    this.reason = reason;
  }
}

export async function fetchReplay(gameId: string, signal?: AbortSignal): Promise<ReplayStream> {
  const params = new URLSearchParams({ id: gameId });
  const response = await fetch(`/api/replay?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404) {
      let body: { error?: string; reason?: string | null } | null;
      try {
        body = (await response.json()) as { error?: string; reason?: string | null };
      } catch {
        body = null;
      }
      if (body?.error === 'replay_unavailable') {
        throw new ReplayUnavailableError(body.reason ?? null);
      }
      throw new Error(`No recorded game for id: ${gameId}`);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<ReplayStream>;
}

function appendDetailFilters(params: URLSearchParams, filters: SnapshotFilters): void {
  if (filters.deck) {
    params.set('deck', filters.deck);
  }
  if (filters.format) {
    params.set('format', filters.format);
  }
  if (filters.days) {
    params.set('days', String(filters.days));
  }
  if (filters.since) {
    params.set('since', filters.since);
  }
  if (filters.until) {
    params.set('until', filters.until);
  }
}

export async function fetchOpponentDetail(
  opponentName: string,
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<OpponentDetail> {
  const params = new URLSearchParams({ name: opponentName });
  appendDetailFilters(params, filters);
  const response = await fetch(`/api/opponent?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`No recorded games against opponent: ${opponentName}`);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<OpponentDetail>;
}

/** Thrown by fetchMatchupDetail when no game in view was against that deck (404),
 * or no deck was named (400). */
export class MatchupNotFoundError extends Error {
  readonly opponentDeck: string;

  constructor(opponentDeck: string) {
    super(`No games against ${opponentDeck} in view.`);
    this.name = 'MatchupNotFoundError';
    this.opponentDeck = opponentDeck;
  }
}

/** One opponent deck name, several names (`opponent_deck` repeated), or a group by its name. */
export async function fetchMatchupDetail(
  target: string | string[] | { group: string },
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<MatchupDetail> {
  const params = new URLSearchParams();
  let asked: string;
  if (typeof target === 'object' && !Array.isArray(target)) {
    params.set('group', target.group);
    asked = target.group;
  } else {
    const list = typeof target === 'string' ? [target] : target;
    for (const name of list) {
      params.append('opponent_deck', name);
    }
    asked = list[0] ?? '';
  }
  appendDetailFilters(params, filters);
  const response = await fetch(`/api/matchup?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404 || response.status === 400) {
      throw new MatchupNotFoundError(asked);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<MatchupDetail>;
}

/** A rename rule: games whose automatic name is ``from`` show ``to``. */
export interface DeckRename {
  from: string;
  to: string;
  /** Games the rule renames (games the player named themselves are left out). */
  games: number;
}

/** `GET /api/deck-renames`. */
export interface DeckRenamesBody {
  renames: DeckRename[];
  /** Types the player has used, most used first (the editor's second suggestions). */
  used_types: string[];
  /** False on a database the tracker has not opened since the update. */
  ready: boolean;
  /** With `?name=`: how many games show that name now. */
  games?: number;
}

/** Reads the server's `{error}` message, or says the status. */
async function deckNameJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Dashboard API returned ${response.status}`;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) {
        message = body.error;
      }
    } catch {
      // keep the status message
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

async function postDeckName<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return deckNameJson<T>(response);
}

/** The deck types a raw match format's names use, most played first; [] when the
 * format has none or the tracker is older than the endpoint. */
export async function fetchDeckTypes(format: string | null | undefined, signal?: AbortSignal): Promise<string[]> {
  return (await fetchDeckTypeOptions(format, signal)).types;
}

export interface DeckTypeOptions {
  types: string[];
  by_color?: Record<string, string[]>;
}

export async function fetchDeckTypeOptions(
  format: string | null | undefined, signal?: AbortSignal, byColor = false,
): Promise<DeckTypeOptions> {
  if (!format) return { types: [] };
  const query = new URLSearchParams({ format });
  if (byColor) query.set('by_color', '1');
  const response = await fetch(`/api/deck-types?${query}`, { signal });
  if (!response.ok) return { types: [] };
  const body = (await response.json()) as Partial<DeckTypeOptions>;
  const types = Array.isArray(body.types) ? body.types.filter((item) => typeof item === 'string') : [];
  return { types, by_color: body.by_color };
}

/** The rename rules; with `name`, also how many games show that name now. */
export async function fetchDeckRenames(name?: string, signal?: AbortSignal): Promise<DeckRenamesBody> {
  const query = name ? `?${new URLSearchParams({ name }).toString()}` : '';
  const body = await deckNameJson<Partial<DeckRenamesBody>>(await fetch(`/api/deck-renames${query}`, { signal }));
  return {
    renames: Array.isArray(body.renames) ? body.renames : [],
    used_types: Array.isArray(body.used_types) ? body.used_types : [],
    ready: body.ready === true,
    ...(typeof body.games === 'number' ? { games: body.games } : {}),
  };
}

/** The game's shown opponent deck name after a change. */
export interface GameDeckName {
  game_id: string;
  name: string | null;
  source: string | null;
}

/** Change (one match): the name, as colours and a type, on every game of the match. */
export function saveGameDeckName(gameId: string, colors: string, type: string): Promise<GameDeckName> {
  return postDeckName('/api/game/deck-name', { game_id: gameId, colors, type });
}

/** Use the automatic name again for the game's match. */
export function resetGameDeckName(gameId: string): Promise<GameDeckName> {
  return postDeckName('/api/game/deck-name', { game_id: gameId, reset: true });
}

/** Rename (a name, everywhere): a standing rule. */
export function createDeckRename(
  from: string,
  colors: string,
  type: string,
): Promise<DeckRenamesBody & { rename: { from: string; to: string } }> {
  return postDeckName('/api/deck-renames', { from, colors, type });
}

export function removeDeckRename(from: string): Promise<DeckRenamesBody> {
  return postDeckName('/api/deck-renames/remove', { from });
}

export async function fetchCardDetail(
  cardName: string,
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<CardDetail> {
  const params = new URLSearchParams({ name: cardName });
  appendDetailFilters(params, filters);
  const response = await fetch(`/api/card?${params.toString()}`, { signal });
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`No recorded games for card: ${cardName}`);
    }
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<CardDetail>;
}

export async function fetchCardSearch(
  query: string,
  signal?: AbortSignal,
  limit = 8,
): Promise<CardSearchResult[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const response = await fetch(`/api/cards?${params.toString()}`, { signal });
  if (!response.ok) {
    throw new Error(`Card search API returned ${response.status}`);
  }
  return response.json() as Promise<CardSearchResult[]>;
}

export async function fetchGlobalSearch(
  query: string,
  limit = 6,
  signal?: AbortSignal,
): Promise<GlobalSearchResult> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const response = await fetch(`/api/search?${params.toString()}`, { signal });
  if (!response.ok) {
    throw new Error(`Search API returned ${response.status}`);
  }
  return response.json() as Promise<GlobalSearchResult>;
}

export async function fetchAllGames(
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
): Promise<AllGamesResponse> {
  const response = await fetch(`/api/games${snapshotQueryString(filters)}`, { signal });
  if (!response.ok) {
    throw new Error(`Games API returned ${response.status}`);
  }
  return response.json() as Promise<AllGamesResponse>;
}

export async function saveGameAnnotation(
  gameId: string,
  note: string,
  signal?: AbortSignal,
): Promise<GameAnnotation> {
  // The note alone: the Tags line is gone (tags became review reasons).
  const response = await fetch('/api/game/annotation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game_id: gameId, note }),
    signal,
  });
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).trim();
    } catch {
      // Body unavailable; fall back to the status code alone.
    }
    throw new Error(
      detail ? `HTTP ${response.status} — ${detail}` : `Annotation save failed (HTTP ${response.status})`,
    );
  }
  return response.json() as Promise<GameAnnotation>;
}

/**
 * The note sent as the page is left: a keepalive request the browser
 * finishes after the page has gone. Best effort, nothing is read back.
 */
export function saveGameAnnotationOnLeave(gameId: string, note: string): void {
  try {
    void fetch('/api/game/annotation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game_id: gameId, note }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // The page is going; nothing more can be done.
  }
}

export async function resetDatabase(confirm: string): Promise<{ ok: boolean; backup: string }> {
  const response = await fetch('/api/db/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm }),
  });
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).trim();
    } catch {
      // Body unavailable; fall back to the status code alone.
    }
    if (response.status === 409 && detail) {
      throw new Error(detail); // Arena open or a game in progress
    }
    throw new Error(detail ? `HTTP ${response.status} — ${detail}` : `Reset failed (HTTP ${response.status})`);
  }
  return response.json() as Promise<{ ok: boolean; backup: string }>;
}

export async function fetchAuditReport(signal?: AbortSignal): Promise<AuditReport> {
  const response = await fetch('/api/audit', { signal });
  if (!response.ok) {
    throw new Error(`Audit API returned ${response.status}`);
  }
  return response.json() as Promise<AuditReport>;
}

export function snapshotQueryString(filters: SnapshotFilters): string {
  const params = new URLSearchParams();
  if (filters.deck) {
    params.set('deck', filters.deck);
  }
  if (filters.format) {
    params.set('format', filters.format);
  }
  if (filters.days) {
    params.set('days', String(filters.days));
  }
  if (filters.season) {
    params.set('season', String(filters.season));
  }
  if (filters.since) {
    params.set('since', filters.since);
  }
  if (filters.until) {
    params.set('until', filters.until);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export async function fetchDashboardSnapshot(
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
  trendRange?: string,
  previous?: { snapshot: DashboardSnapshot; etag: string | null },
): Promise<{ snapshot: DashboardSnapshot; etag: string | null }> {
  const params = new URLSearchParams(snapshotQueryString(filters).slice(1));
  if (trendRange) {
    const [unit, value] = trendRange.split(':');
    params.set(unit === 'games' ? 'trend_games' : 'trend_days', value);
    params.set('chart_context', '1');
  }
  const response = await fetch(`/api/snapshot${params.size ? `?${params}` : ''}`, {
    signal,
    headers: previous?.etag ? { 'If-None-Match': previous.etag } : undefined,
  });
  if (response.status === 304 && previous?.etag) return previous;
  if (!response.ok) {
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return { snapshot: await response.json(), etag: response.headers?.get('ETag') ?? null };
}

// ---------------------------------------------------------------------------
// Deck Finder (in-app): thin client over /api/deckfinder/*.

export interface DeckFinderProvider {
  key: string;
  display_name: string;
  description: string;
  homepage: string;
  /** Formats worth offering for this site ('any' only means no choice). */
  format_options: string[];
  uses_source_picker: boolean;
  allow_all_sources: boolean;
  source_picker_title: string;
  source_picker_all_label: string;
  /** Configured creators shown next to the format choice (Aetherhub). */
  creators: DeckFinderProviderCreator[];
}

export interface DeckFinderProviderCreator {
  label: string;
  name: string;
  url: string;
  description: string;
}

export interface DeckFinderSource {
  name: string;
  url: string;
  description: string;
  formats: string[];
}

export interface DeckFinderDeck {
  name: string;
  source_site: string;
  source_url: string;
  format_label: string;
  matches: number | null;
  win_rate: number | null;
  player_name: string | null;
  placing: string | null;
  event_name: string | null;
  event_date: string | null;
  deck_text: string | null;
  notes: string | null;
  /** WUBRG letters (C colorless) from Arena's local card DB; only on a deck
      whose list came with it. */
  colors?: string;
  /** Display strings per table column, computed server-side to match the
      terminal Deck Finder's per-site tables. */
  cells?: Record<string, string>;
}

export interface DeckFinderColumn {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface DeckFinderView {
  title: string;
  count_label: string;
  name_column_label: string;
  selection_label: string;
  selection_action: string;
  helper_text: string | null;
  show_notes: boolean | null;
  columns: DeckFinderColumn[];
}

export interface DeckFinderResults {
  decks: DeckFinderDeck[];
  view: DeckFinderView;
}

export interface DeckFinderJobStatus {
  status: 'running' | 'done' | 'error' | 'unknown' | 'cancelled';
  waited?: boolean;
  note?: string;
  error?: string;
  decks?: DeckFinderDeck[];
  view?: DeckFinderView;
  provider?: string;
  deck?: DeckFinderDeck;
}

async function deckFinderJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Deck Finder API returned ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) {
        message = body.error;
      }
    } catch {
      // keep the status message
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export async function fetchDeckFinderProviders(signal?: AbortSignal): Promise<DeckFinderProvider[]> {
  const response = await fetch('/api/deckfinder/providers', { signal });
  const body = await deckFinderJson<{ providers: DeckFinderProvider[]; errors?: string[] }>(response);
  if (body.providers.length === 0) {
    // Every site failed to load: say so (the first reason is usually the one).
    const reason = body.errors?.[0];
    throw new Error(
      reason
        ? `No deck sites could be loaded — ${reason}`
        : 'No deck sites could be loaded. This build may be missing the Deck Finder components.',
    );
  }
  return body.providers;
}

export async function fetchDeckFinderSources(
  provider: string,
  format: string,
  signal?: AbortSignal,
): Promise<DeckFinderSource[]> {
  const response = await fetch(
    `/api/deckfinder/sources?provider=${encodeURIComponent(provider)}&format=${encodeURIComponent(format)}`,
    { signal },
  );
  const body = await deckFinderJson<{ sources: DeckFinderSource[] }>(response);
  return body.sources;
}

export async function startDeckFinderFetch(payload: {
  provider: string;
  format: string;
  source_url?: string;
  source_name?: string;
  limit?: number;
  refresh?: boolean;
}): Promise<{ job?: string; done?: boolean; decks?: DeckFinderDeck[]; view?: DeckFinderView }> {
  const response = await fetch('/api/deckfinder/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return deckFinderJson(response);
}

export async function fetchDeckFinderJob(jobId: string, signal?: AbortSignal): Promise<DeckFinderJobStatus> {
  const response = await fetch(`/api/deckfinder/job?id=${encodeURIComponent(jobId)}&wait=1`, { signal });
  return deckFinderJson(response);
}

export async function cancelDeckFinderJob(job: string) {
  await fetch('/api/deckfinder/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job }),
    keepalive: true,
  }).catch(() => {}); // Best effort on navigation and with older trackers.
}

export async function hydrateDeckFinderDeck(
  provider: string,
  deck: DeckFinderDeck,
  signal?: AbortSignal,
): Promise<DeckFinderDeck> {
  const response = await fetch('/api/deckfinder/hydrate', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, deck }),
  });
  const body = await deckFinderJson<{ deck: DeckFinderDeck }>(response);
  return body.deck;
}

export async function fetchDeckFinderInventory(signal: AbortSignal): Promise<PlayerInventory | null> {
  const response = await fetch('/api/deckfinder/inventory', { signal });
  const body = await deckFinderJson<{ inventory: PlayerInventory | null }>(response);
  return body.inventory;
}

export interface DeckFinderCardInfo {
  colors: string | null;
  card_info: Record<string, CardFacts>;
}

export async function fetchDeckFinderCardInfo(deckText: string, signal?: AbortSignal): Promise<DeckFinderCardInfo> {
  const response = await fetch('/api/deckfinder/card-info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deck_text: deckText }),
    signal,
  });
  return deckFinderJson<DeckFinderCardInfo>(response);
}

export async function startDeckFinderVariants(payload: {
  provider: string;
  format: string;
  deck: DeckFinderDeck;
  source_name?: string;
}): Promise<{ job: string }> {
  const response = await fetch('/api/deckfinder/variants', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return deckFinderJson(response);
}

export async function startDeckFinderSurprise(format: string): Promise<{ job: string }> {
  const response = await fetch('/api/deckfinder/surprise', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format }),
  });
  return deckFinderJson(response);
}

// ---------------------------------------------------------------------------
// Live Log page: thin client over /api/live.

export interface LiveTrackerInfo {
  state: 'live' | 'idle' | 'offline';
  /** `/api/live` only; `/api/overlay` leaves it out so its ETag survives the tracker's heartbeat. */
  updated_at?: string | null;
  session_id: string | null;
}

export interface LiveNow {
  capture?: CaptureQuality | null;
  live_bookmark?: boolean;
  bookmarks?: ReplayBookmark[];
  in_game: boolean;
  /** Between games: these fields are the frozen final snapshot of the last game. */
  last_game_frozen?: boolean;
  match_id: string | null;
  game_id: string | null;
  format: string | null;
  match_type: string | null;
  game_number: number | null;
  player_name: string | null;
  opponent_name: string | null;
  deck_name: string | null;
  turn_number: number | null;
  active_role: 'player' | 'opponent' | null;
  on_play: boolean | null;
  player_life: number | null;
  opponent_life: number | null;
  mulligans: number | null;
  game_started_at: string | null;
  player_commanders: string[];
  opponent_commanders: string[];
  /** WUBRG letters revealed so far this game (from cards actually played). */
  player_colors: string;
  /** Includes the opponent's colors from earlier games in this Bo3. */
  opponent_colors: string;
  /** Live scoreboard extras — null on old trackers/databases. */
  player_lands?: number | null;
  opponent_lands?: number | null;
  turn_started_at?: string | null;
  lands_seen?: number | null;
  cards_seen?: number | null;
  ramped_lands?: number | null;
  deck_size?: number | null;
  deck_lands?: number | null;
  head_to_head?: { wins: number; losses: number } | null;
  /** Brawl: lifetime record vs each of the opponent's commanders (unseen ones omitted). */
  commander_record?: { commander: string; wins: number; losses: number }[] | null;
  /** Lifetime record against decks of the opponent's colours so far ("Azorius"); never in Brawl. */
  color_record?: { label: string; wins: number; losses: number } | null;
  deck_record?: LiveDeckRecord | null;
  rank?: (LiveRank & {
    rank_format: string;
    /** The rank at midnight (the climb today); null when unknown. */
    start?: LiveRank | null;
  }) | null;
  /** Games won and lost so far in this match (a Bo3's score), the current game excluded. */
  match_score?: { wins: number; losses: number; draws: number } | null;
  /** The opponent's played cards this game, first seen first. */
  opponent_seen?: LiveSeenCard[];
  opponent_history?: { game: number; cards: LiveSeenCard[] }[];
  opponent_revealed?: LiveSeenCard[];
  opponent_zones?: {
    library?: number;
    size?: number;
    hand?: number;
    graveyard?: number;
    graveyard_mv?: number;
  };
  /** The player's draw quality so far, by Game Detail's math. */
  draw_quality?: LiveDrawQuality | null;
  archetype_guess?: {
    archetype: string;
    matched_cards: number;
    wins: number;
    losses: number;
  } | null;
  /** The deck-names file's name for their deck from the cards seen so far (a ladder
      list, a rule, the deck's role or makeup); absent from older trackers. */
  deck_match?: LiveDeckMatch | null;
  /** Saved opponent deck on the finished game or carried into a later Bo3 game. */
  opponent_deck?: string;
}

/** Where a deck-names file name came from: `list` and `rule` outrank the history
    guess, `role` and `makeup` come after it. */
export type DeckMatchSource = 'list' | 'rule' | 'role' | 'makeup';

export interface LiveDeckMatch {
  name: string;
  source: DeckMatchSource;
}

export interface LiveRank {
  rank_class: string;
  rank_level: number;
  rank_step: number;
  rank_steps: number;
  mythic_percentile: number | null;
  mythic_rank: number | null;
}

export interface LiveScore {
  wins: number;
  losses: number;
}

/** Lifetime record with the current deck (by name), split like Deck Manager's. */
export interface LiveDeckRecord extends LiveScore {
  win_rate: number;
  today_wins: number;
  today_losses: number;
  ranked?: LiveScore;
  unranked?: LiveScore;
  play?: LiveScore;
  draw?: LiveScore;
  /** Last results, newest first: 'win' | 'loss'. */
  recent?: string[];
}

export interface LiveSeenCard {
  name: string;
  type: string;
  mana_cost: string | null;
  mana_value: number | null;
  /** Times played this game. */
  count: number;
}

export interface LiveDrawQuality {
  lands_seen: number;
  total_cards_seen: number;
  ramped_lands: number;
  expected_lands_seen: number;
  /** Percent of the deck that is lands. */
  expected_land_rate: number;
  deck_size: number;
  deck_lands: number | null;
  flood_probability_pct: number | null;
  screw_probability_pct: number | null;
  is_flood: boolean;
  is_screw: boolean;
  is_land_streak: boolean;
  /** Why, in Game Detail's words; null when normal. */
  reason: string | null;
  /** Chance the next draw is a land, from the overlay's library. */
  next_land_pct: number | null;
  library_size: number | null;
  lands_left: number | null;
}

/** One deck's wins and losses today. */
export interface LiveDeckScore extends LiveScore {
  deck_name: string;
}

/** Every game that started today (local calendar day, from midnight). */
export interface LiveTodayRecord {
  /** YYYY-MM-DD; missing from older trackers. */
  date?: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  win_rate: number | null;
  /** When today's first game started; null before one. Missing from older trackers. */
  started_at?: string | null;
  play: LiveScore;
  draw: LiveScore;
  /** Per deck, most played first; missing from older trackers. */
  decks?: LiveDeckScore[];
  /** Games that were Flood / Mana Screw by Game Detail's rule; missing from older trackers. */
  flood_games?: number;
  screw_games?: number;
}

export interface LiveGameRow {
  id: string;
  match_id?: string;
  /** Whole Bo3, including games outside today's list. Null until decided. */
  match_result?: string | null;
  match_wins?: number;
  match_losses?: number;
  started_at: string | null;
  outcome: string | null;
  outcome_reason: string | null;
  total_turns: number | null;
  duration_seconds: number | null;
  game_number: number | null;
  format: string | null;
  best_of: number | null;
  deck_name: string | null;
  /** 1 on the play, 0 on the draw, null when unknown. */
  went_first: number | null;
  opponent_name: string | null;
  opponent_deck?: string;
  opponent_colors?: string;
  /** Today's draw status, omitted for normal games and older trackers. */
  is_flood?: boolean;
  is_screw?: boolean;
  replay?: ReplayAvailability;
}

/** One live feed row — a GameTimelineRow (same shape the /game Timeline
    renders) plus its game_events id for delta polling. */
export interface LiveEventRow extends GameTimelineRow {
  id: number;
  at: string;
}

export interface LivePayload {
  /** Only offered by the desktop tracker for the game still on the scoreboard. */
  review_game_id?: string;
  tracker: LiveTrackerInfo;
  now: LiveNow | null;
  today: LiveTodayRecord | null;
  games: LiveGameRow[];
  events: LiveEventRow[];
  seq: number;
}

export async function fetchLiveStatus(since: number, signal?: AbortSignal): Promise<LivePayload> {
  const response = await fetch(`/api/live?since=${since}&details=1`, { signal });
  return deckFinderJson(response);
}

export async function reopenGameReview(gameId: string): Promise<void> {
  const response = await fetch('/api/live/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game_id: gameId }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || 'Could not open the game review.');
  }
}

// ---------------------------------------------------------------------------
// Settings page: thin client over /api/settings.

export interface DeckAiProviderSettings {
  key: string;
  label: string;
  api_key: string;
  model: string;
  default_model: string;
  /** The provider's public model page. */
  models_url?: string;
  /** A server on this computer (Ollama, LM Studio): no key, an address, no default model. */
  local?: boolean;
  /** The saved address; "" means default_base_url. */
  base_url?: string;
  default_base_url?: string;
}

export interface DeckAiModel {
  id: string;
  label: string;
}

export interface DeckAiSettings {
  enabled: boolean;
  provider: string;
  providers: DeckAiProviderSettings[];
}

/** One model's price, per million tokens, from the price lookup (ai_prices.py). */
export interface AiModelPrice {
  input: number;
  output: number;
  cached_input: number | null;
  /** The list says the model can reason. */
  reasoning: boolean | null;
  long_from: number | null;
  long_input: number | null;
  long_output: number | null;
  /** "models.dev", "litellm" or "xai" (xAI's own model list). */
  source: string;
  looked_up: string;
  /** What a typical game review would cost with it (see `AiPrices.typical`). */
  typical_usd?: number | null;
  /** Automatic identification, independent of the much larger game review. */
  deck_name_usd?: number;
  deck_name_calibrated?: boolean;
  /** A reasoning model's ceiling for that review. */
  typical_at_most_usd?: number | null;
  counts_reasoning?: boolean;
  /** The typical review is this model's own: five or more reported game reviews. */
  calibrated?: boolean;
}

export interface AiPrices {
  /** The last lookup (ISO, UTC), its sources and its error; null before any. */
  looked_up: string | null;
  source: string | null;
  error: string | null;
  /** A lookup is running now: ask again shortly. */
  running: boolean;
  /** provider -> model id -> price. */
  models: Record<string, Record<string, AiModelPrice>>;
  typical?: { input_tokens: number; expected_output: number; reasoning_allowance: number; max_tokens: number };
}

/** A calendar month of AI requests (ai_usage.month_summary). */
export interface AiUsageMonth {
  /** False on a database the tracker has not opened since the AI tables arrived. */
  ready: boolean;
  month: string;
  requests: number;
  by_kind: Record<string, number>;
  cost_by_kind?: Record<string, number>;
  cost_usd: number | null;
  unpriced: number;
  local: number;
  estimated: number;
  rows?: AiUsageRow[];
}

export interface AiUsageRow {
  id: number;
  kind: string;
  provider: string;
  model: string;
  local: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  reported: boolean;
  cost_usd: number | null;
  ok: boolean;
  created_at: string;
}

/** Settings → AI (settings.json "ai", plus the provider's state). */
export interface AiSettings {
  /** null leaves spending unrestricted. Zero pauses all hosted requests. */
  monthly_limit_cents?: number | null;
  /** The master switch: off sends nothing to any AI provider. */
  enabled: boolean;
  game_review: boolean;
  match_review?: boolean;
  sideboard_plan: boolean;
  losses_review: boolean;
  local_context_tokens: number;
  local_timeout_seconds: number;
  provider_ready: boolean;
  /** What stops requests: "API key", "model", or null. */
  provider_missing: string | null;
  provider: string | null;
  model: string | null;
  local: boolean;
  usage_month: AiUsageMonth | null;
  prices: AiPrices | null;
  /** Saved answers per kind ("game", ...); missing from trackers before the game review. */
  review_counts?: Record<string, number>;
}

/** One turning point of a game review (ai_replies.py, checked against the game). */
export interface CoachCoverage { turns:number; replay:boolean; opener:boolean; kept_lands?:number|null; rules:number; marked:number[] }
export interface AiReviewMoment {
  highlight?: boolean;
  game?:number;
  row_id?:number;
  prior_row_id?: number;
  prior_turn?: number;
  opener?: boolean;
  observations?:string[];
  alternative?:string;
  tradeoff?:string;
  turn: number;
  title: string;
  card: string | null;
  what_happened: string;
  assessment: 'good' | 'mistake' | 'unclear' | 'unlucky';
  advice: string | null;
}

/** A game review's answer as the model gave it, after the checks. */
export interface AiGameReviewReply {
  boarding?: (AiSideboardReply & {game:number; assessment:string | null; keep?: boolean})[];
  plan?: AiSideboardReply;
  verdict: string;
  answer: string | null;
  moments: AiReviewMoment[];
  takeaways: string[];
  confidence: 'high' | 'medium' | 'low' | null;
  limits: string | null;
  /** What the checks left out (a turn outside the game, a card not in it). */
  dropped?: string[];
}

/** The request behind a saved answer, as the provider counted it (ai_usage). */
export interface AiReviewUsage {
  input_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  reported: boolean;
  cost_usd: number | null;
}

/** A saved AI Coach answer (ai_reviews.py). */
export interface AiSavedReview {
  id: number;
  kind: string;
  game_id: string | null;
  question: string | null;
  provider: string;
  provider_label: string;
  local: boolean;
  model: string;
  cut_level: number | null;
  /** "structured": `reply` holds the checked answer; "plain": `text` as written. */
  status: 'structured' | 'plain';
  reply: AiGameReviewReply | null;
  text: string;
  scope: AiSideboardScope & { history?:boolean; game_ids?:string[]; coverage?:CoachCoverage; total_turns?: number | null; folded_turns?: number[]; cut_text?: string | null } | null;
  created_at: string;
  usage: AiReviewUsage | null;
}

/** A card's local image urls (cards.scryfall.io), both null when nothing local knows it. */
export interface AiCardImage {
  image_url: string | null;
  art_url: string | null;
}

export interface AiGameReviews {
  ready: boolean;
  reviews: AiSavedReview[];
  images?: Record<string, AiCardImage>;
}

/** One line of a suggested sideboard plan, spelled as the decklist spells it. */
export interface AiSwapLine {
  card: string;
  count: number;
  why: string | null;
}

/** A suggested sideboard plan as the model gave it, after the checks (ai_replies.py). */
export interface AiSideboardReply {
  on_play?:AiSideboardReply; on_draw?:AiSideboardReply;
  summary: string;
  in: AiSwapLine[];
  out: AiSwapLine[];
  /** Kept as the model gave them: an unbalanced plan is shown, never evened out. */
  in_total: number;
  out_total: number;
  on_play_vs_draw: string | null;
  watch_for: { card: string | null; why: string | null }[];
  confidence: 'high' | 'medium' | 'low' | null;
  /** Lines the checks left out (not in the list, too many copies, ...). */
  dropped?: string[];
}

/** What a suggested plan rests on: the evidence sent, never the model's say. */
export interface AiSideboardScope {
  plan_group?: string;
  decklist_digest?: string | null;
  match_ids?: string[];
  bo3_matches?: number;
  post_games?: number;
  games?: number;
  cards_seen?: number; cards_sent?:number;
  had_plan?: boolean;
  cut_text?: string | null;
  dropped?: string[];
}

/** A saved sideboard suggestion (kind "sideboard"). */
export interface AiSideboardReview extends Omit<AiSavedReview, 'reply' | 'scope'> {
  own_deck: string | null;
  opponent: string | null;
  reply: AiSideboardReply | null;
  scope: AiSideboardScope | null;
  /** The deck's newest list is no longer the one it was made from. */
  stale?: boolean;
}

/** GET /api/ai-review?kind=sideboard&deck=&group=. */
export interface AiSideboardReviews {
  ready: boolean;
  reviews: AiSideboardReview[];
  images?: Record<string, AiCardImage>;
  decklist_digest?: string | null;
}

/** One pattern of a losses review: the games (by letter) that show it. */
export interface AiLossPattern {
  metric?:string;
  title: string;
  /** Letters of the losses sent (A, B, ...); unknown letters were dropped. */
  games: string[];
  explanation: string;
  /** Null when the model gave a kind outside the four. */
  kind: 'play' | 'deck' | 'matchup' | 'luck' | null;
  advice: string | null;
}

/** A losses review's answer as the model gave it, after the checks (ai_replies.py). */
export interface AiLossesReply {
  summary: string;
  patterns: AiLossPattern[];
  luck_note: string | null;
  next_steps: string[];
  confidence: 'high' | 'medium' | 'low' | null;
  dropped?: string[];
}

/** What a losses review read: the losses' game ids, newest first (A, B, ...). */
export interface AiLossesScope {
  metrics?:Record<string,{label:string; loss:number[]; win:number[]; letters:string[]}>;
  excluded?:string[];
  filters?:CoachFilters;
  opponent?: string | null;
  n?: number;
  game_ids?: string[];
  losses_sent?: number;
  losses_total?: number;
  games?: number;
  wins?: number;
  cut_text?: string | null;
  dropped?: string[];
}

/** A saved losses review (kind "losses"). */
export interface AiLossesReview extends Omit<AiSavedReview, 'reply' | 'scope'> {
  own_deck: string | null;
  /** The opponent deck asked for; null for every opponent. */
  opponent: string | null;
  reply: AiLossesReply | null;
  scope: AiLossesScope | null;
}

/** One loss as the deck report reads it (its note and the opponent's deck name without names). */
export interface AiLossGame {
  game_id: string;
  started_at: string | null;
  format_label: string | null;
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
  /** A Brawl game: your commander card names and the opponent's (either may be empty); absent otherwise. */
  commanders?: string[];
  opponent_commanders?: string[];
}

/** GET /api/ai-review?kind=losses&deck=[&group= | &opponent_deck=]. */
export interface AiLossesReviews {
  ready: boolean;
  reviews: AiLossesReview[];
  /** Losses in scope: the section shows from 3. */
  loss_count: number;
  record: { games: number; wins: number; losses: number };
  /** The rows of the losses the newest reviews read, by game id. */
  loss_games: Record<string, AiLossGame>;
}

/** GET /api/ai-review/status: the switches, the provider and the running job. */
export interface AiReviewStatus {
  enabled: boolean;
  features: Record<string, boolean>;
  provider: string | null;
  provider_label: string | null;
  model: string | null;
  local: boolean;
  provider_ready: boolean;
  provider_missing: string | null;
  context_tokens: number;
  timeout_seconds: number;
  job: { id: string; kind: string; game_id: string | null; deck?: string | null; opponent?: string | null } | null;
}

/** POST /api/ai-review/estimate: what a request would send and cost (no network). */
export interface CoachFilters { format?:string; days?:number; since?:string; until?:string; latest?:boolean }
export interface AiReviewEstimate {
  match?: {marked?:string[]; game_ids:string[]; history:boolean; games?:number; bo3_matches?:number; plan_group?:string; had_plan?:boolean};
  coverage?:CoachCoverage;
  estimate_id?:string;
  destination?:string | null;
  spending_pause?: string | null;
  input_tokens: number;
  input_chars: number;
  cut_level: number;
  cut_text: string | null;
  fits: boolean;
  budget_tokens: number | null;
  /** The other log option for this same match, with its own preview and send stamp. */
  alternative?: Pick<AiReviewEstimate,
    'estimate_id' | 'input_tokens' | 'input_chars' | 'cost' | 'fits' | 'budget_tokens' | 'cut_level' | 'cut_text'
  >;
  max_tokens: number;
  folded_turns: number[];
  provider: string | null;
  provider_label: string | null;
  model: string | null;
  local: boolean;
  provider_ready: boolean;
  provider_missing: string | null;
  context_tokens: number;
  /** A sideboard plan's evidence (the card's confidence line) and the group it is saved under. */
  evidence?: { bo3_matches: number; post_games: number; games: number; cards_seen: number; cards_sent?:number };
  plan_group?: string | null;
  /** A losses review: how many losses it reads, of how many, over the games in scope. */
  losses?: { n: number; losses_sent: number; losses_total: number; games: number; wins: number };
  opponent?: string | null;
  cost: {
    about_usd: number | null;
    at_most_usd: number | null;
    priced: boolean;
    local: boolean;
    free_tier: boolean;
    pricing_url: string | null;
    source: string | null;
  };
}

/** A review job: GET /api/ai-review/job?id=. */
export interface AiReviewJob {
  id: string;
  kind: string;
  game_id: string | null;
  deck?: string | null;
  opponent?: string | null;
  state: 'running' | 'done' | 'error' | 'cancelled';
  step: 'sending' | 'reading' | 'writing' | 'saving' | 'done';
  elapsed: number;
  tokens_sent: number;
  chars_received: number;
  provider: string | null;
  provider_label: string | null;
  model: string | null;
  local: boolean;
  error: string | null;
  error_code: string | null;
  error_hint: string | null;
  review: AiSavedReview | AiSideboardReview | AiLossesReview | null;
}

export interface DeckFinderCreator {
  name: string;
  short_name: string | null;
  channel?: string;
}

export interface DeckFinderCreatorSettings {
  path: string;
  moxfield: DeckFinderCreator[];
  aetherhub: DeckFinderCreator[];
  tcgplayer: DeckFinderCreator[];
  youtube?: DeckFinderCreator[];
}

export interface TrackerInfoSettings {
  monitoring: string | null;
  card_db: string | null;
  log_db: string | null;
  deck_ai: string;
  version: string;
  /** Recorded games; null when the database couldn't be read (older trackers omit it). */
  games?: number | null;
  first_game_at?: string | null;
  last_game_at?: string | null;
}

export interface PlatformSettings {
  system: 'macos' | 'windows' | 'other';
  /** Whether the collection exporter can run here (needs a memory reader). */
  collection_export: boolean;
}

/** Which panels the in-game overlay draws: both, your deck alone, or the opponent alone. */
export type OverlayPanels = 'both' | 'deck' | 'opponent';

/** How the in-game overlay looks minimized: a rail on each screen edge, one small bar, or that bar in black and white. */
export type OverlayMinimized = 'rail' | 'bar' | 'minimal';

export interface OverlaySettings {
  /** Saved preference: start the overlay with the tracker. */
  enabled: boolean;
  /** Saved preference: the panels it draws. Absent from a tracker older than the choice (both). */
  panels?: OverlayPanels;
  /** Saved preference: how it looks minimized. Absent from a tracker older than the choice (rail). */
  minimized?: OverlayMinimized;
  /** The overlay executable shipped with this build. */
  available: boolean;
  /** The overlay process is up right now. */
  running: boolean;
  binary: string | null;
  /** The overlay's diagnostic log in the tracker's data folder. */
  log: string;
  error: string | null;
}

/** A failed status check leaves the saved preference and process state unknown. */
export type OverlayStatus = OverlaySettings | {
  enabled: null;
  available: null;
  running: null;
  binary: null;
  log: null;
  error: string;
};

export interface StartupSettings {
  start_at_login: boolean;
  open_dashboard_on_launch: boolean;
  available: boolean;
  registered: boolean;
  error: string | null;
}

export interface TrackerSettings {
  tracker: TrackerInfoSettings;
  deck_ai: DeckAiSettings;
  /** Missing from trackers older than Settings → AI. */
  ai?: AiSettings;
  deck_finder: DeckFinderCreatorSettings;
  platform: PlatformSettings;
  startup: StartupSettings;
  overlay: OverlayStatus;
  /** Absent from trackers older than the in-app updater. */
  updates?: UpdateSettings;
  /** Missing from trackers older than Buy on Paper. */
  buy_on_paper?: BuyOnPaperSettings;
  /** Missing from trackers older than the Deck naming card. */
  deck_names?: DeckNamesSettings;
  /** Missing from trackers older than the Direct Challenge switch. */
  tracking?: TrackingSettings;
  post_game_review?: boolean;
}

/** Settings → Saved game modes: which optional modes are saved to your history. */
export interface TrackingSettings {
  /** Direct Challenge (friend) games; on by default. */
  direct_challenge: boolean;
  /** The rest are off by default. Missing from trackers older than the Saved game modes card. */
  jump_in?: boolean;
  midweek_magic?: boolean;
  momir?: boolean;
  welcome_deck?: boolean;
  practice?: boolean;
}

export type TrackedMode = keyof TrackingSettings;

export interface BuyOnPaperSettings {
  enabled: boolean;
  /** Bytes the saved store price lists take on disk. */
  cache_bytes: number;
}

/** Settings → Deck naming: the daily deck-names download and the file in use. */
export interface DeckNamesSettings {
  /** The daily download; naming goes on with the file in use when it is off. */
  enabled: boolean;
  /** The file in use's build date (YYYY-MM-DD), or null when there is none. */
  built: string | null;
  source?: 'downloaded' | 'bundled' | null;
  checked_at?: string | null;
}

export async function fetchTrackerSettings(signal?: AbortSignal): Promise<TrackerSettings> {
  const response = await fetch('/api/settings', { signal });
  return deckFinderJson(response);
}

// --- Backups ----------------------------------------------------------------

export interface BackupManifest {
  managed_decks?: number;
  managed_deck_revisions?: number;
  format: number;
  app_version: string;
  schema_version: number;
  machine: string;
  install_id: string;
  exported_at: string;
  games: number;
  sessions: number;
  newest_game_at: string | null;
  oldest_game_at: string | null;
  includes: string[];
  include_keys: boolean;
  tag: string | null;
}

export interface BackupFile extends Partial<BackupManifest> {
  path: string;
  name: string;
  size?: number;
  /** Set when the file could not be read as a backup. */
  error?: string;
}

export interface BackupSummary {
  managed_decks?: number;
  managed_deck_revisions?: number;
  schema_version: number;
  games: number;
  newest_game_at: string | null;
  oldest_game_at: string | null;
  sessions: number;
}

export interface BackupSchedule {
  frequency: 'off' | 'daily' | 'weekly';
  keep: number;
  last?: string | null;
  error?: string | null;
}

export interface BackupStatus {
  automatic?: BackupSchedule;
  folder: string | null;
  detected_folders: { name: string; path: string }[];
  default_folder: string;
  machine: string;
  install_id: string;
  last_backup: { at: string; path: string; games: number; machine?: string } | null;
  last_restore: { at: string; path: string; games: number; undo: string | null } | null;
  last_merge?: { at: string; path: string; games_added: number; undo: string | null } | null;
  backups: BackupFile[];
  local: BackupSummary;
  tracker_active: boolean;
}

export type BackupVerdict = 'fresh' | 'same' | 'newer' | 'older' | 'diverged' | 'newer-schema';

export interface BackupPreview {
  deck_adds?: number;
  deck_drops?: number;
  revision_adds?: number;
  revision_drops?: number;
  path: string;
  manifest: BackupManifest;
  local: BackupSummary;
  adds: number;
  drops: number;
  same_install: boolean;
  schema_ok: boolean;
  supported_schema_version: number;
  verdict: BackupVerdict;
  requires_confirm: boolean;
}

export interface BackupRestoreResult {
  ok: boolean;
  restored_from: string;
  manifest: BackupManifest;
  games: number;
  newest_game_at: string | null;
  undo: string | null;
  tracker_restarted: boolean;
}

export async function fetchBackupStatus(signal?: AbortSignal): Promise<BackupStatus> {
  const response = await fetch('/api/backup', { signal });
  return deckFinderJson(response);
}

async function postBackup<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return deckFinderJson<T>(response);
}

export function saveBackupSchedule(frequency: BackupSchedule['frequency'], keep: number) {
  return postBackup<BackupSchedule>('/api/backup/schedule', { frequency, keep });
}

export async function saveBackupFolder(folder: string): Promise<string | null> {
  const body = await postBackup<{ folder: string | null }>('/api/settings/backup', { folder });
  return body.folder;
}

export async function exportBackup(options: {
  folder?: string;
  include_keys: boolean;
}): Promise<{ backup: BackupManifest & { path: string; size: number }; status: BackupStatus }> {
  return postBackup('/api/backup/export', options);
}

export async function inspectBackup(path: string): Promise<BackupPreview> {
  return postBackup('/api/backup/inspect', { path });
}

export async function restoreBackup(path: string, confirm?: string): Promise<{ restore: BackupRestoreResult; status: BackupStatus }> {
  return postBackup('/api/backup/restore', confirm ? { path, confirm } : { path });
}

export interface BackupMergeResult {
  ok: boolean;
  merged_from: string;
  manifest: BackupManifest;
  games_added: number;
  games: number;
  newest_game_at: string | null;
  undo: string | null;
  tracker_restarted: boolean;
}

export async function mergeBackup(path: string): Promise<{ merge: BackupMergeResult; status: BackupStatus }> {
  return postBackup('/api/backup/merge', { path });
}

export async function deleteBackup(path: string): Promise<{ delete: { ok: boolean; deleted: string }; status: BackupStatus }> {
  return postBackup('/api/backup/delete', { path });
}

export async function revealBackup(path: string): Promise<{ ok: boolean }> {
  return postBackup('/api/backup/reveal', { path });
}

// --- Collection export -----------------------------------------------------

export type CollectionExportFormat = 'json' | 'csv' | 'txt' | 'archidekt';

export interface CollectionExportJob {
  job?: string;
  state: 'running' | 'done' | 'error';
  detail: string;
  format: CollectionExportFormat;
  file: string | null;
  unique: number | null;
  total: number | null;
  duration_seconds: number | null;
  warning: string | null;
  error_code: string | null;
}

export async function startCollectionExport(
  format: CollectionExportFormat,
  options: { refresh?: boolean } = {},
): Promise<CollectionExportJob> {
  const response = await fetch('/api/collection/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format, refresh: Boolean(options.refresh) }),
  });
  return deckFinderJson<CollectionExportJob>(response);
}

export async function fetchCollectionExportJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<CollectionExportJob> {
  const response = await fetch(`/api/collection/export?job=${encodeURIComponent(jobId)}`, {
    signal,
  });
  return deckFinderJson<CollectionExportJob>(response);
}

export interface ChallengeGameRow extends AllGamesRow {
  opponent_name?: string | null;
}

export interface ChallengeFriendRow {
  friend: string;
  /** A Bo3 counts once, decided by its games. */
  matches: number;
  games: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  last_played: string | null;
}

export interface ChallengesResponse {
  games: ChallengeGameRow[];
  friends: ChallengeFriendRow[];
  total: number;
}

export async function fetchChallenges(signal?: AbortSignal): Promise<ChallengesResponse> {
  const response = await fetch('/api/challenges', { signal });
  if (!response.ok) {
    throw new Error(`Challenges API returned ${response.status}`);
  }
  return (await response.json()) as ChallengesResponse;
}

export async function fetchTrackingSettings(signal?: AbortSignal): Promise<TrackingSettings> {
  const response = await fetch('/api/settings/tracking', { signal });
  if (!response.ok) {
    throw new Error(`Settings API returned ${response.status}`);
  }
  return ((await response.json()) as { tracking: TrackingSettings }).tracking;
}

export async function fetchOpponents(): Promise<{ opponents: OpponentListRow[]; total: number }> {
  const response = await fetch('/api/opponents');
  if (!response.ok) {
    throw new Error(`Failed to load opponents (${response.status})`);
  }
  return (await response.json()) as { opponents: OpponentListRow[]; total: number };
}

export function collectionDownloadUrl(fileName: string): string {
  return `/api/collection/download?file=${encodeURIComponent(fileName)}`;
}

export async function saveDeckAiSettings(payload: {
  enabled: boolean;
  provider: string;
  keys: Record<string, string>;
  /** Local providers' server addresses; a provider left out keeps its own. */
  urls?: Record<string, string>;
  models: Record<string, string>;
}): Promise<DeckAiSettings> {
  const response = await fetch('/api/settings/deck-ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await deckFinderJson<{ deck_ai: DeckAiSettings }>(response);
  return body.deck_ai;
}

/** Models this key can use, asked of the provider. `apiKey` and a local
 * server's `baseUrl` may be unsaved. */
export async function fetchDeckAiModels(provider: string, apiKey: string, baseUrl = ''): Promise<DeckAiModel[]> {
  const response = await fetch('/api/settings/deck-ai/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(baseUrl ? { provider, api_key: apiKey, base_url: baseUrl } : { provider, api_key: apiKey }),
  });
  const body = await deckFinderJson<{ models?: DeckAiModel[] }>(response);
  return body.models ?? [];
}

export async function requestOverlay(request: 'preview' | 'end-preview' | 'open-settings'): Promise<void> {
  const response = await fetch('/api/settings/overlay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request }),
    keepalive: request === 'end-preview',
  });
  await deckFinderJson(response);
}

export async function setOverlayPanels(panels: OverlayPanels): Promise<OverlaySettings> {
  const response = await fetch('/api/settings/overlay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ panels }),
  });
  const body = await deckFinderJson<{ overlay: OverlaySettings }>(response);
  return body.overlay;
}

export async function setOverlayMinimized(minimized: OverlayMinimized): Promise<OverlaySettings> {
  const response = await fetch('/api/settings/overlay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ minimized }),
  });
  const body = await deckFinderJson<{ overlay: OverlaySettings }>(response);
  return body.overlay;
}

export async function setOverlayEnabled(enabled: boolean): Promise<OverlaySettings> {
  const response = await fetch('/api/settings/overlay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const body = await deckFinderJson<{ overlay: OverlaySettings }>(response);
  return body.overlay;
}

export async function saveDeckNamesEnabled(enabled: boolean): Promise<DeckNamesSettings> {
  const response = await fetch('/api/settings/deck-names', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const body = await deckFinderJson<{ deck_names: DeckNamesSettings }>(response);
  return body.deck_names;
}

// Settings → Updates and `/api/update` live in updateStatus.ts.
export { saveUpdateSettings } from './updateStatus';
export type { UpdateSettings, UpdateStatus } from './updateStatus';

export async function saveStartupSettings(
  payload: Partial<Pick<StartupSettings, 'start_at_login' | 'open_dashboard_on_launch'>>,
): Promise<StartupSettings> {
  const response = await fetch('/api/settings/startup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await deckFinderJson<{ startup: StartupSettings }>(response);
  return body.startup;
}

export async function savePostGameReview(enabled: boolean): Promise<boolean> {
  const response = await fetch('/api/settings/post-game-review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const body = await deckFinderJson<{ post_game_review: boolean }>(response);
  return body.post_game_review;
}

export async function saveTrackingSettings(changes: Partial<TrackingSettings>): Promise<TrackingSettings> {
  const response = await fetch('/api/settings/tracking', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  });
  const body = await deckFinderJson<{ tracking: TrackingSettings }>(response);
  return body.tracking;
}

/** Settings → Restore defaults. `errors` names any setting that could not be restored. */
export async function restoreDefaultSettings(): Promise<{ restored: boolean; errors: string[] }> {
  const response = await fetch('/api/settings/restore-defaults', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
  return deckFinderJson<{ restored: boolean; errors: string[] }>(response);
}

export async function saveDeckFinderCreators(payload: {
  moxfield: DeckFinderCreator[];
  aetherhub: DeckFinderCreator[];
  tcgplayer: DeckFinderCreator[];
  youtube?: DeckFinderCreator[];
}): Promise<DeckFinderCreatorSettings> {
  const response = await fetch('/api/settings/deck-finder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await deckFinderJson<{ deck_finder: DeckFinderCreatorSettings }>(response);
  return body.deck_finder;
}
