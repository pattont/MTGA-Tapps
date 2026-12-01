/**
 * The full-overlay widget's view helpers. These copy the in-game overlay's
 * own rules (overlay/src/model.ts, overlay/src/App.tsx) so the stream shows
 * the same labels, colours and background as the player sees; keep them in
 * step when the overlay changes.
 */

import { deckSections, isSingleton, type DeckRow } from './deckRows';
import type { DeckSort } from './options';
import type { OverlayPayload, OverlaySideboardPlan, OverlayState, PlanCard } from './types';

/**
 * The overlay's background slider (0–100) → charcoal alpha. Tops out at 88 %
 * so the board still shows through a little, and keeps the default (60)
 * reasonably dark. Text is never faded.
 */
export function tintAlpha(slider: number): number {
  const v = Math.max(0, Math.min(1, slider / 100));
  return Math.round(0.88 * Math.pow(v, 0.4) * 1000) / 1000;
}

/** "Std. Ranked": abbreviated so the header line fits. */
export function shortFormat(label: string | null | undefined): string {
  if (!label) return '';
  return label
    .replace(/Best-of-(\d)/i, 'BO$1')
    .replace(/\(Ranked\)/i, 'Ranked')
    .replace(/\(Unranked\)/i, '')
    .replace(/Standard/i, 'Std.')
    .replace(/Historic Brawl/i, 'Hist. Brawl')
    .replace(/Historic/i, 'Hist.')
    .replace(/Modern/i, 'Mod.')
    .replace(/Pioneer/i, 'Pio.')
    .replace(/Timeless/i, 'Time.')
    .replace(/Limited|Premier Draft|Quick Draft|Sealed/i, 'Ltd.')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Deck colours from the decklist's casting costs, as WUBRG letters. */
export function deckColors(cards: Array<{ mana_cost: string | null }>): string {
  const letters = new Set<string>();
  for (const card of cards) {
    for (const symbol of card.mana_cost?.matchAll(/\{([WUBRG])(?:\/([WUBRG]))?\}/g) ?? []) {
      letters.add(symbol[1]);
      if (symbol[2]) letters.add(symbol[2]);
    }
  }
  return ['W', 'U', 'B', 'R', 'G'].filter((c) => letters.has(c)).join('');
}

/** "{2}{W/U}{G}" → ["2", "W/U", "G"], as the overlay splits a cost. */
export function manaSymbols(cost: string | null | undefined): string[] {
  if (!cost) return [];
  return Array.from(cost.matchAll(/\{([^}]+)\}/g), (match) => match[1]);
}

export function oddsTone(percent: number): 'hot' | 'warm' | 'cold' {
  if (percent >= 10) return 'hot';
  if (percent >= 5) return 'warm';
  return 'cold';
}

export interface OverlaySections {
  spells: DeckRow[];
  /** Each land, listed under the Lands row when lands=all. */
  lands: DeckRow[];
  /** Singleton decks: cards fully drawn, shown as a count like the overlay's folded Drawn group. */
  drawn: number;
}

export function overlaySections(state: OverlayState, sort: DeckSort): OverlaySections {
  const { spells, lands } = deckSections(state, sort, 'all');
  const drawn = isSingleton(state) ? state.cards.filter((card) => !card.land && card.left === 0).length : 0;
  return { spells, lands, drawn };
}

/** Cards that left the library without Arena's log naming them (the overlay's `unseenCount`). */
export function unseenCount(state: Pick<OverlayState, 'unseen'>): number {
  return Math.max(0, state.unseen ?? 0);
}

/** The overlay's line above the list when the counts cannot be read as they stand. */
export function libraryNotice(state: Pick<OverlayState, 'unseen' | 'log_gap'>): string | null {
  const unseen = unseenCount(state);
  if (unseen > 0) {
    return `${unseen} card${unseen === 1 ? '' : 's'} left your library and Arena's log didn't name ${unseen === 1 ? 'it' : 'them'}. Counts show the most that can be left.`;
  }
  if (state.log_gap) return "Arena's log skipped a large move. Counts may be out of date until your next draw.";
  return null;
}

/** Whether there is a library to show: live, or frozen on the results screen. */
export function showsLibrary(state: OverlayState | null | undefined): state is OverlayState {
  return Boolean(state && !state.mid_game_attach && state.cards.length > 0 && (state.game_active || state.game_over));
}

// --- the between-games sideboard plan (overlay/src/sideboardPlan.ts) ---------

/** The plan shows in place of the library: between games, with the tracker on. */
export function showsPlan(payload: OverlayPayload | null | undefined): payload is OverlayPayload & { sideboard_plan: OverlaySideboardPlan } {
  return Boolean(payload?.sideboard_plan && payload.tracker.state !== 'offline' && !payload.state?.game_active);
}

export function planCount(lines: readonly PlanCard[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

/** "You choose play" / "They choose play": the loser of the last game chooses. */
export function chooserText(plan: OverlaySideboardPlan): string | null {
  if (plan.chooser === 'you') return 'You choose play';
  if (plan.chooser === 'them') return 'They choose play';
  return null;
}

export interface GameChip {
  label: string;
  tone: 'w' | 'l' | 'd' | 'next' | 'later';
}

/** One chip a game of the match: W/L for those played, the next one dashed, any after it faint. */
export function gameChips(plan: OverlaySideboardPlan): GameChip[] {
  const played = new Map(plan.games.map((game) => [game.number, game.outcome]));
  const chips: GameChip[] = [];
  for (let number = 1; number <= 3; number += 1) {
    const outcome = played.get(number);
    if (outcome === 'win') chips.push({ label: 'W', tone: 'w' });
    else if (outcome === 'loss') chips.push({ label: 'L', tone: 'l' });
    else if (played.has(number)) chips.push({ label: 'D', tone: 'd' });
    else chips.push({ label: String(number), tone: number === plan.next_game ? 'next' : 'later' });
  }
  return chips;
}

function shortDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString(undefined, { year: '2-digit', month: 'numeric', day: 'numeric' });
}

/** The panel foot: what the list adds up to, and whose list it is. */
export function planFooter(plan: OverlaySideboardPlan): [string, string] {
  if (plan.source === 'plan') {
    const left = plan.total !== null ? `${plan.total} cards after swaps` : `+${planCount(plan.cards_in)} −${planCount(plan.cards_out)}`;
    return [left, 'Your plan'];
  }
  const record = plan.match_record ? ` · games 2–3 ${plan.match_record.wins}–${plan.match_record.losses}` : '';
  return [`${shortDate(plan.match_date)}${record}`, 'Last match'];
}

/**
 * The header's pips: the deck's colours from its list (the frozen game's
 * library), as the overlay's Panel takes them; from the plan's cards only
 * when no list is on hand.
 */
export function planColors(plan: OverlaySideboardPlan, state: Pick<OverlayState, 'cards'> | null | undefined): string {
  return state && state.cards.length > 0 ? deckColors(state.cards) : deckColors([...plan.cards_in, ...plan.cards_out]);
}

/** A card's front face: the panel's rows are narrow. */
export function frontFace(name: string): string {
  return name.split(' // ')[0];
}
