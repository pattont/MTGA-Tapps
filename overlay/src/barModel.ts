/**
 * Pure rules for the bar (the minimized style chosen in the tracker's
 * Settings): which items it has, the order they are shown in, what a drag
 * does, and what each pill reads from the `/api/overlay` body.
 */

import { DRAW_STATUS_LABEL, floodGauge, type DrawStatus } from './floodMeter';
import { deckTone, landDanger, showsLibrary } from './model';
import { opponentOf } from './opponentModel';
import { showsPlan } from './sideboardPlan';
import type { BarEdges, Minimized, OverlayPayload } from './types';

/** There are no rails and the bar window is up: the bar, or the same bar in
    its minimal black-and-white look (settings.rs `Minimized::is_bar`). */
export function isBarStyle(minimized: Minimized | null | undefined): boolean {
  return minimized === 'bar' || minimized === 'minimal';
}

/** A bar floating clear of every screen edge. */
export const NO_EDGES: BarEdges = { top: false, bottom: false, left: false, right: false };

/** The classes that square a bar's corners on the edges it is attached to. */
export function edgeClasses(edges: BarEdges | null | undefined): string {
  const at = edges ?? NO_EDGES;
  return (['top', 'bottom', 'left', 'right'] as const)
    .filter((side) => at[side])
    .map((side) => ` at-${side}`)
    .join('');
}

/** The two panel buttons: they can be moved, never hidden. */
export const BAR_BUTTONS = ['deck', 'opponent'] as const;
/** Every pill, in the order the Hidden row lists them. A new pill goes at
    the end: it is in no saved order, so it starts hidden for everyone. */
export const BAR_PILLS = ['land', 'library', 'today', 'turn', 'flood', 'oppLands', 'rank'] as const;

export type BarButtonId = (typeof BAR_BUTTONS)[number];
export type BarPillId = (typeof BAR_PILLS)[number];
export type BarItemId = BarButtonId | BarPillId;

const KNOWN = new Set<string>([...BAR_BUTTONS, ...BAR_PILLS]);

/** Mirrors `settings::default_bar_order` in settings.rs. */
export const DEFAULT_BAR_ORDER: BarItemId[] = ['deck', 'opponent', 'turn', 'land'];
export const DEFAULT_OPP_RAIL: OppRailId[] = ['oppLibrary', 'oppLands', 'oppHand', 'oppGrave'];

/** Each item's small label on the bar, and what it is in words (tooltips, screen readers). */
export const BAR_LABELS: Record<BarItemId, { label: string; name: string }> = {
  deck: { label: 'Deck', name: 'Deck panel' },
  opponent: { label: 'Opponent', name: 'Opponent panel' },
  land: { label: 'Land', name: 'Chance of a land on the next draw' },
  library: { label: 'Library', name: 'Cards left in your library' },
  today: { label: 'Today', name: "Today's record" },
  turn: { label: 'Turn', name: 'Turn' },
  flood: { label: 'Draws', name: 'Flood or mana screw' },
  oppLands: { label: 'Opp lands', name: 'Lands played by your opponent' },
  rank: { label: 'Rank', name: 'Your rank' },
};

export const OPP_RAIL = {
  oppLands: { label: 'Lands played', short: 'Lands', name: BAR_LABELS.oppLands.name },
  oppLibrary: { label: 'Library', short: 'Deck', name: 'Cards left in their library / starting deck size' },
  oppHand: { label: 'Hand', short: 'Hand', name: 'Cards in their hand' },
  oppGrave: { label: 'Graveyard', short: 'Grave', name: 'Cards in their graveyard' },
  oppMana: { label: 'Grave mana', short: 'Mana', name: 'Total mana value of cards in their graveyard' },
};
export type OppRailId = keyof typeof OPP_RAIL;
export type RailId = BarPillId | OppRailId;

export function isHideable(id: BarItemId): boolean {
  return !(BAR_BUTTONS as readonly string[]).includes(id);
}

/**
 * The shown items of a saved order: ids this build has no item for and
 * repeats are dropped, and both panel buttons are always there (put first,
 * in their own order, when a file lost them). Not a list at all: the default.
 */
export function normalizeBarOrder(order: unknown): BarItemId[] {
  if (!Array.isArray(order)) return [...DEFAULT_BAR_ORDER];
  const shown: BarItemId[] = [];
  for (const id of order) {
    if (typeof id === 'string' && KNOWN.has(id) && !shown.includes(id as BarItemId)) shown.push(id as BarItemId);
  }
  const missing = BAR_BUTTONS.filter((id) => !shown.includes(id));
  return [...missing, ...shown];
}

/** The pills an order does not show, in `BAR_PILLS` order. */
export function hiddenItems(order: readonly BarItemId[]): BarPillId[] {
  return BAR_PILLS.filter((id) => !order.includes(id));
}

/** Hide a shown pill, or show a hidden one at the end. A panel button stays. */
export function toggleShown(order: readonly BarItemId[], id: BarItemId): BarItemId[] {
  if (!order.includes(id)) return [...order, id];
  if (!isHideable(id)) return [...order];
  return order.filter((other) => other !== id);
}

/** Move a shown item one place left (-1) or right (1); the ends stop it. */
export function nudge(order: readonly BarItemId[], id: BarItemId, delta: -1 | 1): BarItemId[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Where things are while a pill is dragged, in the page's pixels. */
export interface DropGeometry {
  /** The shown items' horizontal centres, in order (the dragged one may be among them). */
  centers: Array<{ id: BarItemId; x: number }>;
  /** The line between the bar's own row and the Hidden row. */
  boundary: number;
  /** The Hidden row is above the bar's row (the bar sits at the bottom of the screen). */
  trayAbove: boolean;
}

export interface DropTarget {
  row: 'shown' | 'hidden';
  /** Place among the other shown items. */
  index: number;
}

/**
 * Where a dragged item would land: on the Hidden row's side of the line it
 * is hidden (a panel button never is), otherwise it goes among the other
 * shown items by where the pointer is across them.
 */
export function dropTarget(id: BarItemId, point: { x: number; y: number }, geometry: DropGeometry): DropTarget {
  const overTray = geometry.trayAbove ? point.y < geometry.boundary : point.y > geometry.boundary;
  if (overTray && isHideable(id)) return { row: 'hidden', index: 0 };
  const index = geometry.centers.filter((item) => item.id !== id && item.x < point.x).length;
  return { row: 'shown', index };
}

/** The order after a drop. */
export function applyDrop(order: readonly BarItemId[], id: BarItemId, target: DropTarget): BarItemId[] {
  const others = order.filter((other) => other !== id);
  if (target.row === 'hidden') return isHideable(id) ? others : [...order];
  const index = Math.max(0, Math.min(others.length, target.index));
  return [...others.slice(0, index), id, ...others.slice(index)];
}

/** What a pill has to show; null when it has nothing right now (and is then not drawn). */
export type PillValue =
  | { id: 'land'; pct: number; danger: boolean }
  | { id: 'library'; left: number; size: number; tone: 'ok' | 'warn' | 'low' }
  | { id: 'today'; wins: number; losses: number; draws: number }
  | { id: 'turn'; turn: number }
  | { id: 'flood'; status: DrawStatus; label: string }
  | { id: 'oppLands'; count: number }
  | { id: 'rank'; text: string; step: string | null };

/**
 * One pill's reading of the overlay body. The game pills follow the rail
 * (the library on screen, live or on the results screen), the opponent's
 * follow the opponent rail, and today's follow the panel's footer.
 * `landsInPlay` is the rail's bound for the land odds' danger tone.
 */
export function pillValue(id: BarPillId, payload: OverlayPayload | null | undefined, landsInPlay: number | null): PillValue | null {
  if (!payload || payload.tracker.state === 'offline') return null;
  const state = payload.state;
  const active = showsLibrary(state) ? state : null;
  switch (id) {
    case 'land':
      return active ? { id, pct: Math.round(active.land_odds['1']), danger: landDanger(active, landsInPlay) } : null;
    case 'library':
      return active ? { id, left: active.library_size, size: active.deck_size, tone: deckTone(active.library_size, active.deck_size) } : null;
    case 'turn':
      return active && active.turn_number ? { id, turn: active.turn_number } : null;
    case 'flood': {
      // Shown with the game's library, as the panel's flood meter is.
      const gauge = active && !showsPlan(payload) && payload.draw_quality ? floodGauge(payload.draw_quality) : null;
      return gauge ? { id, status: gauge.status, label: DRAW_STATUS_LABEL[gauge.status] } : null;
    }
    case 'today': {
      const today = payload.today;
      return today && today.wins + today.losses + today.draws > 0 ? { id, wins: today.wins, losses: today.losses, draws: today.draws } : null;
    }
    case 'rank': {
      const rank = payload.today?.rank;
      if (!rank) return null;
      if (rank.rank_class === 'Mythic') {
        const text = rank.mythic_rank ? `Mythic #${rank.mythic_rank}` : rank.mythic_percentile != null ? `Mythic ${rank.mythic_percentile}%` : 'Mythic';
        return { id, text, step: null };
      }
      return { id, text: `${rank.rank_class} ${rank.rank_level}`, step: `${rank.rank_step}/${rank.rank_steps}` };
    }
    case 'oppLands': {
      const opponent = opponentOf(payload);
      return opponent ? { id, count: opponent.lands } : null;
    }
  }
}
