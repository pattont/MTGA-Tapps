/**
 * Pure helpers for the panel's between-games sideboard plan (the payload's
 * `sideboard_plan`). The Stream Kit `overlay` widget mirrors these in
 * ui/src/stream/overlayView.ts: change both.
 */

import type { OverlayPayload, OverlaySideboardPlan, PlanCard } from './types';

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

/** A card's front face: the panel's rows are narrow. */
export function frontFace(name: string): string {
  return name.split(' // ')[0];
}
