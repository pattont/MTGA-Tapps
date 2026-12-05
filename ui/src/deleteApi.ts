// Deleting games (All Games) and decks (All Decks), and the All Decks list.
// The tracker's side is src/mtga_tracker/game_delete.py: a delete takes the
// whole Best-of-3 match, backs the database up first and never comes back
// through a backup merge.
import { snapshotQueryString, type DeckRow, type FilterOptions, type SnapshotFilters } from './api';

/** One game a delete removes. `selected` is false for a game its match pulled in. */
export interface DeleteGameRow {
  game_id: string;
  match_id: string | null;
  game_number: number | null;
  started_at: string | null;
  outcome: string | null;
  format_label: string;
  best_of: number;
  deck_name: string;
  opponent_deck: string | null;
  selected?: boolean;
}

export interface DeletePreview {
  /** False on a database the tracker has not opened since this version. */
  ready: boolean;
  games: DeleteGameRow[];
  game_count: number;
  asked: number;
  /** Games added because their Best-of-3 match goes whole. */
  added: number;
  matches: number;
  bo3_matches: number;
  notes: number;
  reasons: number;
  bookmarks: number;
  ai_answers: number;
  /** Why the delete must wait (a game being played), else null. */
  blocked: string | null;
}

export interface DeckDeletePreviewRow {
  deck_name: string;
  games: number;
  matches: number;
  sideboard_plans: number;
  ai_answers: number;
}

export interface DecksDeletePreview extends DeletePreview {
  decks: DeckDeletePreviewRow[];
  sideboard_plans: number;
  /** Games of other decks that share a match with these decks' games. */
  other_deck_games: number;
}

export interface DeleteResult {
  ok: boolean;
  deleted: { games: number; matches: number; sessions: number; sideboard_plans?: number; ai_answers?: number; decks?: number };
  backup: { name: string; path: string };
}

/** A deck row of the All Decks page: the Overview's, plus its matches. */
export interface DeckListRow extends DeckRow {
  matches?: number;
}

export interface DeckListResponse {
  decks: DeckListRow[];
  total: number;
  filter_options: FilterOptions;
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `The tracker answered ${response.status}.`;
    throw new Error(message);
  }
  return payload as T;
}

export function previewGameDelete(gameIds: string[], signal?: AbortSignal): Promise<DeletePreview> {
  return postJson('/api/games/delete/preview', { game_ids: gameIds }, signal);
}

export function deleteGames(gameIds: string[]): Promise<DeleteResult> {
  return postJson('/api/games/delete', { game_ids: gameIds, confirm: true });
}

export function previewDeckDelete(deckNames: string[], signal?: AbortSignal): Promise<DecksDeletePreview> {
  return postJson('/api/decks/delete/preview', { deck_names: deckNames }, signal);
}

export function deleteDecks(deckNames: string[]): Promise<DeleteResult> {
  return postJson('/api/decks/delete', { deck_names: deckNames, confirm: true });
}

/**
 * `formats` is the page's format pill as raw formats (`quickFilterFormats`):
 * left out for no filter, an empty list for a pill nothing on record matches.
 */
export async function fetchDeckList(
  filters: SnapshotFilters = {},
  signal?: AbortSignal,
  formats?: string[] | null,
): Promise<DeckListResponse> {
  const params = new URLSearchParams(snapshotQueryString({ ...filters, deck: undefined }).slice(1));
  if (formats) {
    if (formats.length === 0) params.append('formats', '');
    for (const name of formats) params.append('formats', name);
  }
  const query = params.toString();
  const response = await fetch(`/api/decks${query ? `?${query}` : ''}`, { signal });
  if (!response.ok) {
    throw new Error(`Decks API returned ${response.status}`);
  }
  return response.json() as Promise<DeckListResponse>;
}
