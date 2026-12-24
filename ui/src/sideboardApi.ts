/**
 * The Sideboard guide's endpoints: the evidence (`/api/matchup/sideboard`,
 * cached with the page's filters) and the player's plans
 * (`/api/sideboard-plans`, read outside the cache, written by POST).
 */

import { MatchupNotFoundError, type SnapshotFilters } from './api';

export interface WinLossCount {
  wins: number;
  losses: number;
}

export interface PlayDrawSplit {
  play: WinLossCount;
  draw: WinLossCount;
  all: WinLossCount;
}

export interface SideboardRecord {
  /** Game 1 of finished Bo3 matches, before boarding. */
  game1: PlayDrawSplit;
  /** Games 2 and 3, after boarding. */
  post: PlayDrawSplit;
  game2: WinLossCount;
  game3: WinLossCount;
  /** Each finished match once. */
  matches: WinLossCount;
}

export interface DecklistLine {
  name: string;
  quantity: number;
  type: string;
  arena_id: number | null;
  mana_cost: string | null;
  mana_value: number | null;
}

export interface SideboardDecklist {
  main: DecklistLine[];
  sideboard: DecklistLine[];
  main_count: number;
  digest: string | null;
}

export interface CardCount {
  name: string;
  quantity: number;
}

export interface SideboardMatchGame {
  number: number | null;
  outcome: string | null;
  on_play: boolean | null;
  in: CardCount[];
  out: CardCount[];
}

export interface SideboardMatch {
  match_id: string;
  date: string | null;
  result: 'win' | 'loss' | null;
  games: SideboardMatchGame[];
}

export interface SwapRow {
  name: string;
  direction: 'in' | 'out';
  type: string | null;
  mana_cost?: string | null;
  /** The most copies moved in one game. */
  copies: number;
  /** Post-board games the swap was made in. */
  games: number;
  wins: number;
  losses: number;
}

export interface SideboardDeckOption {
  deck_name: string;
  games: number;
  bo3_games: number;
  last_played: string | null;
}

/** `GET /api/matchup/sideboard`. */
export interface SideboardEvidence {
  opponent_deck: string;
  group: string | null;
  names: string[];
  /** The archetype group a plan is keyed by. */
  plan_group: string;
  deck: string | null;
  deck_id: string | null;
  decks: SideboardDeckOption[];
  decklist: SideboardDecklist;
  record: SideboardRecord;
  matches: SideboardMatch[];
  swaps: SwapRow[];
  bo3_matches: number;
  post_games: number;
  left_out: number;
  /** Matches in the record whose result was settled from a match a player left one game ahead; absent from older trackers. */
  inferred_matches?: number;
}

export interface PlanLine {
  name: string;
  quantity: number;
  arena_id?: number | null;
}

export interface SideboardPlan {
  own_deck: string;
  own_deck_id: string | null;
  opponent: string;
  opponent_kind: 'group' | 'name';
  side: 'any' | 'play' | 'draw';
  note: string | null;
  base_main_count: number | null;
  decklist_digest: string | null;
  created_at: string | null;
  updated_at: string | null;
  cards_in: PlanLine[];
  cards_out: PlanLine[];
}

/** No such endpoint: a tracker older than the Sideboard guide. */
export class SideboardUnavailableError extends Error {
  constructor() {
    super('This tracker has no Sideboard guide yet.');
    this.name = 'SideboardUnavailableError';
  }
}

async function jsonOrError<T>(response: Response): Promise<T> {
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

export async function fetchSideboardEvidence(
  target: string | { group: string },
  filters: SnapshotFilters,
  deck: string | null,
  signal?: AbortSignal,
): Promise<SideboardEvidence> {
  const params = new URLSearchParams();
  const asked = typeof target === 'string' ? target : target.group;
  if (typeof target === 'string') {
    params.set('opponent_deck', target);
  } else {
    params.set('group', target.group);
  }
  if (deck) params.set('deck', deck);
  if (filters.format) params.set('format', filters.format);
  if (filters.days) params.set('days', String(filters.days));
  if (filters.since) params.set('since', filters.since);
  if (filters.until) params.set('until', filters.until);
  const response = await fetch(`/api/matchup/sideboard?${params.toString()}`, { signal });
  if (response.status === 404) {
    const text = await response.text().catch(() => '');
    // An older tracker answers an unknown path with its HTML 404 page.
    if (/^\s*</.test(text)) throw new SideboardUnavailableError();
    throw new MatchupNotFoundError(asked);
  }
  if (!response.ok) {
    throw new Error(`Dashboard API returned ${response.status}`);
  }
  return response.json() as Promise<SideboardEvidence>;
}

export interface PlanRead {
  /** False on a database the tracker has not opened since the update. */
  ready: boolean;
  plan: SideboardPlan | null;
}

export async function fetchSideboardPlan(
  group: string,
  deck: string,
  deckId: string | null,
  signal?: AbortSignal,
): Promise<PlanRead> {
  const params = new URLSearchParams({ group, deck });
  if (deckId) params.set('deck_id', deckId);
  const body = await jsonOrError<Partial<PlanRead>>(await fetch(`/api/sideboard-plans?${params.toString()}`, { signal }));
  return { ready: body.ready === true, plan: body.plan ?? null };
}

/** Every plan against the group, newest saved first: the deck picker's extra decks and its default. */
export async function fetchSideboardPlans(group: string, signal?: AbortSignal): Promise<{ ready: boolean; plans: SideboardPlan[] }> {
  const body = await jsonOrError<{ ready?: boolean; plans?: SideboardPlan[] }>(
    await fetch(`/api/sideboard-plans?${new URLSearchParams({ group }).toString()}`, { signal }),
  );
  return { ready: body.ready === true, plans: Array.isArray(body.plans) ? body.plans : [] };
}

export interface PlanSave {
  check_suggestion?:boolean;
  expected_updated_at?: string | null;
  deck: string;
  deck_id: string | null;
  opponent: string;
  kind: 'group';
  side: 'any';
  note: string;
  base_main_count: number | null;
  decklist_digest: string | null;
  cards_in: PlanLine[];
  cards_out: PlanLine[];
}

async function post<T>(path: string, payload: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return jsonOrError<T>(response);
}

export async function saveSideboardPlan(plan: PlanSave): Promise<SideboardPlan> {
  const body = await post<{ plan: SideboardPlan }>('/api/sideboard-plans', plan);
  return body.plan;
}

export async function removeSideboardPlan(deck: string, opponent: string): Promise<void> {
  await post('/api/sideboard-plans/remove', { deck, opponent, kind: 'group', side: 'any' });
}
