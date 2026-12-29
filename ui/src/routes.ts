import { readSearch } from './gameSearch';
import type { SnapshotFilters } from './api';
import type { PlaybackSpeed } from './replay/player';

export interface DeckRoute {
  name: string;
  filters: SnapshotFilters;
}

export interface GameRoute {
  id: string;
  returnHash: string;
  /** Section to scroll to when returning from a replay or following a game link. */
  focusId: GameFocus | null;
  turn?: number;
  /** `?share=1`: the page opens with its Share dialog open. */
  share?: true;
}

export interface CardRoute {
  name: string;
  returnHash: string;
  filters: SnapshotFilters;
}

export interface OpponentRoute {
  name: string;
  filters: SnapshotFilters;
}

/** An opponent deck's page: one exact name, or an archetype group by its name. */
export interface MatchupRoute {
  /** The exact name, or the group's; '' when the address names none. */
  name: string;
  group: boolean;
  /** What `/api/matchup` reads: deck, format, days, since and until. */
  filters: SnapshotFilters;
  /** The Sideboard guide tab (`tab=sideboard`); absent for Overview. */
  tab?: MatchupTab;
}

/** The matchup page's tabs: Overview (no `tab` in the address) and the Sideboard guide. */
export type MatchupTab = 'overview' | 'sideboard';

function routeQuery(filters: SnapshotFilters, includeDeck = false): string {
  const params = new URLSearchParams();
  if (includeDeck && filters.deck) {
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
  if (filters.colors) {
    params.set('colors', filters.colors);
  }
  if (filters.deckColors) {
    params.set('mine', filters.deckColors);
  }
  if (filters.quick && filters.quick !== 'all') {
    params.set('q', filters.quick);
  }
  return params.toString();
}

export function deckRouteHash(deckName: string): string {
  return deckRouteHashWithFilters(deckName, {});
}

export function deckRouteHashWithFilters(deckName: string, filters: SnapshotFilters = {}): string {
  const query = routeQuery(filters);
  return `#/deck/${encodeURIComponent(deckName)}${query ? `?${query}` : ''}`;
}

/** Game Detail sections a link can open at (`?focus=`). */
export type GameFocus = 'game-timeline' | 'game-notes' | 'game-life';

function isGameFocus(value: string | null | undefined): value is GameFocus {
  return value === 'game-timeline' || value === 'game-notes' || value === 'game-life';
}

export function gameRouteHash(
  gameId: string,
  returnHash?: string,
  focusId?: GameFocus,
  options: { share?: boolean; turn?: number } = {},
): string {
  const params = new URLSearchParams();
  if (returnHash?.startsWith('#')) {
    params.set('return', returnHash);
  }
  if (isGameFocus(focusId)) {
    params.set('focus', focusId);
  }
  if (focusId === 'game-timeline' && options.turn) params.set('turn', String(options.turn));
  if (options.share) {
    params.set('share', '1');
  }
  const query = params.toString();
  return `#/game/${encodeURIComponent(gameId)}${query ? `?${query}` : ''}`;
}

export function cardRouteHash(cardName: string, returnHash?: string): string {
  const params = new URLSearchParams();
  if (returnHash && (parseGameRoute(returnHash) || parseDeckManagerRoute(returnHash))) {
    params.set('return', returnHash);
  }
  const query = params.toString();
  return `#/card/${encodeURIComponent(cardName)}${query ? `?${query}` : ''}`;
}

export function opponentRouteHash(opponentName: string): string {
  return `#/opponent/${encodeURIComponent(opponentName)}`;
}

export const MATCHUP_ROUTE_PREFIX = '#/matchup/';

/** The filters an opponent deck's page carries, in the order its address lists them. */
function matchupFilters(filters: SnapshotFilters): SnapshotFilters {
  const kept: SnapshotFilters = {};
  if (filters.deck) kept.deck = filters.deck;
  if (filters.format) kept.format = filters.format;
  if (filters.days) kept.days = filters.days;
  if (filters.since) kept.since = filters.since;
  if (filters.until) kept.until = filters.until;
  return kept;
}

/**
 * `#/matchup/<name>`, then `group=1` for an archetype group, the page's
 * filters and `tab=sideboard` for the Sideboard guide: everything the page
 * needs to open cold in a new tab.
 */
export function matchupRouteHash(
  name: string,
  options: { group?: boolean; filters?: SnapshotFilters; tab?: MatchupTab } = {},
): string {
  const params = new URLSearchParams();
  if (options.group) {
    params.set('group', '1');
  }
  for (const [key, value] of new URLSearchParams(routeQuery(matchupFilters(options.filters ?? {}), true))) {
    params.set(key, value);
  }
  if (options.tab === 'sideboard') {
    params.set('tab', 'sideboard');
  }
  const query = params.toString();
  return `${MATCHUP_ROUTE_PREFIX}${encodeURIComponent(name)}${query ? `?${query}` : ''}`;
}

export function dashboardRouteHash(filters: SnapshotFilters = {}): string {
  const query = routeQuery(filters, true);
  return `#overview${query ? `?${query}` : ''}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseFilters(query: string, includeDeck = false): SnapshotFilters {
  const params = new URLSearchParams(query);
  const filters: SnapshotFilters = {};
  const deck = params.get('deck');
  const format = params.get('format');
  const daysRaw = params.get('days');
  const days = daysRaw ? Number(daysRaw) : NaN;
  const seasonRaw = params.get('season');
  const season = seasonRaw ? Number(seasonRaw) : NaN;
  const since = params.get('since');
  const until = params.get('until');
  if (includeDeck && deck) {
    filters.deck = deck;
  }
  if (format) {
    filters.format = format;
  }
  if (Number.isFinite(days) && days > 0) {
    filters.days = days;
  }
  if (Number.isFinite(season) && season > 0) {
    filters.season = season;
  }
  if (since && ISO_DATE.test(since)) {
    filters.since = since;
  }
  if (until && ISO_DATE.test(until)) {
    filters.until = until;
  }
  const colors = params.get('colors');
  // "C" alone is the colorless filter; it never mixes with real colors.
  if (colors && /^([WUBRG]{1,5}|C)$/.test(colors)) {
    filters.colors = colors;
  }
  const deckColors = params.get('mine');
  if (deckColors && /^([WUBRG]{1,5}|C)$/.test(deckColors)) {
    filters.deckColors = deckColors;
  }
  const quick = params.get('q');
  if (quick && /^[a-z0-9_-]{1,32}$/.test(quick)) {
    filters.quick = quick;
  }
  return filters;
}

export function parseDashboardRouteFilters(hash: string): SnapshotFilters | null {
  if (!hash.startsWith('#overview?')) {
    return null;
  }
  return parseFilters(hash.slice('#overview?'.length), true);
}

export function parseDeckRoute(hash: string): DeckRoute | null {
  if (!hash.startsWith('#/deck/')) {
    return null;
  }
  const route = hash.slice('#/deck/'.length);
  const [encoded, query = ''] = route.split('?');
  if (!encoded) {
    return null;
  }
  try {
    return { name: decodeURIComponent(encoded), filters: parseFilters(query) };
  } catch {
    return { name: encoded, filters: parseFilters(query) };
  }
}

export function parseGameRoute(hash: string): GameRoute | null {
  if (!hash.startsWith('#/game/')) {
    return null;
  }
  const route = hash.slice('#/game/'.length);
  const [encoded, query = ''] = route.split('?');
  if (!encoded) {
    return null;
  }
  const params = new URLSearchParams(query);
  const returnParam = params.get('return');
  const requestedReturnHash = returnParam?.startsWith('#') ? returnParam : '#overview';
  const returnHash = requestedReturnHash === '#draw-quality' ? '#recent-games' : requestedReturnHash;
  const focus = params.get('focus');
  const focusId = isGameFocus(focus) ? focus : null;
  const turn = Number(params.get('turn'));
  const options = {
    ...(params.get('share') === '1' ? { share: true as const } : {}),
    ...(focusId === 'game-timeline' && Number.isSafeInteger(turn) && turn > 0 ? { turn } : {}),
  };
  try {
    return { id: decodeURIComponent(encoded), returnHash, focusId, ...options };
  } catch {
    return { id: encoded, returnHash, focusId, ...options };
  }
}

export function parseCardRoute(hash: string): CardRoute | null {
  if (!hash.startsWith('#/card/')) {
    return null;
  }
  const route = hash.slice('#/card/'.length);
  const [encoded, query = ''] = route.split('?');
  if (!encoded) {
    return null;
  }
  const returnParam = new URLSearchParams(query).get('return');
  const returnHash = returnParam && (parseGameRoute(returnParam) || parseDeckManagerRoute(returnParam)) ? returnParam : '#overview';
  const filters = parseFilters(query, true);
  try {
    return { name: decodeURIComponent(encoded), returnHash, filters };
  } catch {
    return { name: encoded, returnHash, filters };
  }
}

export function parseOpponentRoute(hash: string): OpponentRoute | null {
  if (!hash.startsWith('#/opponent/')) {
    return null;
  }
  const route = hash.slice('#/opponent/'.length);
  const [encoded, query = ''] = route.split('?');
  if (!encoded) {
    return null;
  }
  const filters = parseFilters(query, true);
  try {
    return { name: decodeURIComponent(encoded), filters };
  } catch {
    return { name: encoded, filters };
  }
}

export function parseMatchupRoute(hash: string): MatchupRoute | null {
  if (hash !== MATCHUP_ROUTE_PREFIX.slice(0, -1) && !hash.startsWith(MATCHUP_ROUTE_PREFIX)) {
    return null;
  }
  const route = hash.slice(MATCHUP_ROUTE_PREFIX.length);
  const queryAt = route.indexOf('?');
  const encoded = queryAt === -1 ? route : route.slice(0, queryAt);
  const query = queryAt === -1 ? '' : route.slice(queryAt + 1);
  const search = new URLSearchParams(query);
  const group = search.get('group') === '1';
  const filters = matchupFilters(parseFilters(query, true));
  let name = encoded;
  try {
    name = decodeURIComponent(encoded);
  } catch {
    // Keep the raw segment.
  }
  const parsed: MatchupRoute = { name: name.trim() ? name : '', group, filters };
  if (search.get('tab') === 'sideboard') {
    parsed.tab = 'sideboard';
  }
  return parsed;
}

export function parseAuditRoute(hash: string): boolean {
  return hash === '#/audit' || hash.startsWith('#/audit?');
}

export function parseDeckFinderRoute(hash: string): boolean {
  return hash === '#/deck-finder' || hash.startsWith('#/deck-finder?');
}

export function parseDeckManagerRoute(hash: string): boolean {
  return ['#/deck-manager', '#deck-manager-library', '#deck-manager-import'].includes(hash.split('?')[0]);
}

export function parseResetRoute(hash: string): boolean {
  return hash === '#/reset' || hash.startsWith('#/reset?');
}

export function parseSettingsRoute(hash: string): boolean {
  return hash === '#/settings' || hash.startsWith('#/settings?');
}

/** The Stream Kit's own page: OBS widget links and their options. */
export const STREAM_KIT_ROUTE_HASH = '#/stream-kit';

export function parseStreamKitRoute(hash: string): boolean {
  return hash === STREAM_KIT_ROUTE_HASH || hash.startsWith(`${STREAM_KIT_ROUTE_HASH}?`);
}

export function parseLiveRoute(hash: string): boolean {
  return hash === '#/live' || hash.startsWith('#/live?');
}

export function gamesRouteHash(filters: SnapshotFilters = {}): string {
  const params = new URLSearchParams(routeQuery(filters, true));
  if (filters.queue) params.set('queue', filters.queue);
  for (const [key, value] of Object.entries(filters.search ?? {})) if (value) params.set(key, value);
  const query = params.toString();
  return `#/games${query ? `?${query}` : ''}`;
}

export const DECK_GAME_MINIMUMS = [5, 10, 20, 50];

/** All Decks (#/decks): every deck with games, with Edit to delete decks. A deck filter shows that deck's row alone. */
export function decksRouteHash(filters: SnapshotFilters = {}): string {
  const params = new URLSearchParams(routeQuery(filters, true));
  if (filters.minGames) params.set('minGames', String(filters.minGames));
  const query = params.toString();
  return `#/decks${query ? `?${query}` : ''}`;
}

export function parseDecksRoute(hash: string): { filters: SnapshotFilters } | null {
  if (hash !== '#/decks' && !hash.startsWith('#/decks?')) {
    return null;
  }
  const query = hash.startsWith('#/decks?') ? hash.slice('#/decks?'.length) : '';
  const filters = parseFilters(query, true);
  const minimum = Number(new URLSearchParams(query).get('minGames'));
  if (DECK_GAME_MINIMUMS.includes(minimum)) filters.minGames = minimum;
  return { filters };
}

export const OPPONENTS_ROUTE_HASH = '#/opponents';

/** Direct Challenge games against friends (#/challenges). */
export const CHALLENGES_ROUTE_HASH = '#/challenges';

export function parseChallengesRoute(hash: string): boolean {
  return hash === CHALLENGES_ROUTE_HASH;
}

export function parseOpponentsRoute(hash: string): boolean {
  return hash === OPPONENTS_ROUTE_HASH;
}

export function parseGamesRoute(hash: string): { filters: SnapshotFilters } | null {
  if (hash !== '#/games' && !hash.startsWith('#/games?')) {
    return null;
  }
  const query = hash.startsWith('#/games?') ? hash.slice('#/games?'.length) : '';
  const filters = parseFilters(query, true);
  const params = new URLSearchParams(query);
  const queue = params.get('queue');
  if (queue) filters.queue = queue;
  const search = readSearch(params);
  if (search) filters.search = search;
  return { filters };
}

export interface ReplayRoute {
  /** null for the Replay list page (`#/replay`). */
  gameId: string | null;
  /** Event seq to open at, from `?at=`. */
  at: number | null;
  /**
   * `game_events.id` to open at, from `?row=` (Game Detail timeline deep
   * links). The viewer seeks to the first event with that `row_id`; `at` wins
   * when both are present.
   */
  row: number | null;
  /**
   * A bookmark's moment (`?step=`): this many events after the first event of
   * `row`, kept within its turn. Absent otherwise.
   */
  step?: number;
  /** `?turn=`: where a bookmark opens when its row is gone or not given. Absent otherwise. */
  turn?: number;
  /** Where the back button goes, from `?return=` (always a `#` hash). */
  returnHash: string | null;
  /**
   * `?export=<speed>` (the Share dialog's Export video): the page opens with
   * the video export dialog open at that speed. Absent otherwise.
   */
  exportSpeed?: PlaybackSpeed;
  /** `&anon=1` with `export`: the export dialog starts with Hide opponent's name ticked. */
  exportHide?: true;
  exportClip?: true;
  /** `&name=<base>` with `export`: the file's base name the Share dialog shows (made safe where it is used). */
  exportName?: string;
}

export const REPLAY_ROUTE_HASH = '#/replay';

/** Speeds `?export=` accepts: the replay's own (player.PLAYBACK_SPEEDS), kept here so routes stay light. */
const EXPORT_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2, 4, 8];

export function replayRouteHash(
  gameId?: string | null,
  options: {
    at?: number | null;
    row?: number | null;
    /** A bookmark's step after the row's first event (see `ReplayRoute.step`). */
    step?: number | null;
    /** A bookmark's turn (see `ReplayRoute.turn`). */
    turn?: number | null;
    returnHash?: string | null;
    exportSpeed?: PlaybackSpeed | null;
    exportHide?: boolean;
    exportClip?: boolean;
    exportName?: string | null;
  } = {},
): string {
  if (!gameId) {
    return REPLAY_ROUTE_HASH;
  }
  const params = new URLSearchParams();
  if (options.at !== null && options.at !== undefined && Number.isInteger(options.at) && options.at >= 0) {
    params.set('at', String(options.at));
  }
  if (options.row !== null && options.row !== undefined && Number.isInteger(options.row) && options.row >= 0) {
    params.set('row', String(options.row));
  }
  if (options.step !== null && options.step !== undefined && Number.isInteger(options.step) && options.step > 0) {
    params.set('step', String(options.step));
  }
  if (options.turn !== null && options.turn !== undefined && Number.isInteger(options.turn) && options.turn >= 0) {
    params.set('turn', String(options.turn));
  }
  if (options.returnHash?.startsWith('#')) {
    params.set('return', options.returnHash);
  }
  if (options.exportSpeed && EXPORT_SPEEDS.includes(options.exportSpeed)) {
    params.set('export', String(options.exportSpeed));
    if (options.exportClip) params.set('clip', '1');
    if (options.exportHide) params.set('anon', '1');
    if (options.exportName) params.set('name', options.exportName);
  }
  const query = params.toString();
  return `#/replay/${encodeURIComponent(gameId)}${query ? `?${query}` : ''}`;
}

export function parseReplayRoute(hash: string): ReplayRoute | null {
  if (hash === REPLAY_ROUTE_HASH || hash.startsWith(`${REPLAY_ROUTE_HASH}?`)) {
    return { gameId: null, at: null, row: null, returnHash: null };
  }
  if (!hash.startsWith(`${REPLAY_ROUTE_HASH}/`)) {
    return null;
  }
  const route = hash.slice(REPLAY_ROUTE_HASH.length + 1);
  const [encoded, query = ''] = route.split('?');
  if (!encoded) {
    return { gameId: null, at: null, row: null, returnHash: null };
  }
  const params = new URLSearchParams(query);
  const atRaw = params.get('at');
  const at = atRaw !== null && /^\d+$/.test(atRaw) ? Number(atRaw) : null;
  const rowRaw = params.get('row');
  const row = rowRaw !== null && /^\d+$/.test(rowRaw) ? Number(rowRaw) : null;
  const stepRaw = params.get('step');
  const turnRaw = params.get('turn');
  const moment = {
    ...(stepRaw !== null && /^\d+$/.test(stepRaw) && Number(stepRaw) > 0 ? { step: Number(stepRaw) } : {}),
    ...(turnRaw !== null && /^\d+$/.test(turnRaw) ? { turn: Number(turnRaw) } : {}),
  };
  const returnParam = params.get('return');
  const returnHash = returnParam?.startsWith('#') ? returnParam : null;
  const exportRaw = Number(params.get('export') ?? NaN);
  const exportSpeed = EXPORT_SPEEDS.find((speed) => speed === exportRaw);
  let gameId = encoded;
  try {
    gameId = decodeURIComponent(encoded);
  } catch {
    // Keep the raw segment.
  }
  const exportName = params.get('name')?.trim();
  const exportParts = exportSpeed
    ? {
        exportSpeed,
        ...(params.get('clip') === '1' ? { exportClip: true as const } : {}),
        ...(params.get('anon') === '1' ? { exportHide: true as const } : {}),
        ...(exportName ? { exportName } : {}),
      }
    : {};
  return { gameId, at, row, ...moment, returnHash, ...exportParts };
}

/** The Review page (#/review): your losses, one at a time, and what keeps coming back. */
export const REVIEW_ROUTE_HASH = '#/review';

/** The Review page's period when the address names none (calendar days). */
export const REVIEW_DEFAULT_DAYS = 30;

const REVIEW_DAYS = [7, 30, 90];

export interface ReviewRoute {
  deck?: string;
  format?: string;
  /** 7, 30 or 90 calendar days, or null for all time. */
  days: number | null;
  /** The wins, not the losses (`result=wins`; left out for the losses). */
  wins?: boolean;
  /** Only games against these opponent colors (`opp=UR`; filtered in the browser). */
  opp?: string;
}

/**
 * `#/review`, then `result=wins` for the wins, the deck, the format and the
 * period: `days=7|90` or `days=all` (30 days, the default, is left out), so
 * the page opens cold.
 */
export function reviewRouteHash(route: Partial<ReviewRoute> = {}): string {
  const params = new URLSearchParams();
  if (route.wins) params.set('result', 'wins');
  if (route.deck) params.set('deck', route.deck);
  if (route.format) params.set('format', route.format);
  const days = route.days === undefined ? REVIEW_DEFAULT_DAYS : route.days;
  if (days === null) params.set('days', 'all');
  else if (days !== REVIEW_DEFAULT_DAYS && REVIEW_DAYS.includes(days)) params.set('days', String(days));
  if (route.opp) params.set('opp', route.opp);
  const query = params.toString();
  return `${REVIEW_ROUTE_HASH}${query ? `?${query}` : ''}`;
}

export function parseReviewRoute(hash: string): ReviewRoute | null {
  if (hash !== REVIEW_ROUTE_HASH && !hash.startsWith(`${REVIEW_ROUTE_HASH}?`)) {
    return null;
  }
  const params = new URLSearchParams(hash.slice(REVIEW_ROUTE_HASH.length + 1));
  const route: ReviewRoute = { days: REVIEW_DEFAULT_DAYS };
  const deck = params.get('deck');
  const format = params.get('format');
  if (deck) route.deck = deck;
  if (format) route.format = format;
  const days = params.get('days');
  if (days === 'all') route.days = null;
  else if (days && REVIEW_DAYS.includes(Number(days))) route.days = Number(days);
  if (params.get('result') === 'wins') route.wins = true;
  const opp = params.get('opp');
  if (opp && /^([WUBRG]{1,5}|C)$/.test(opp)) route.opp = opp;
  return route;
}
