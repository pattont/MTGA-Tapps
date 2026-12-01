import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEMO_OVERLAY } from './demo';
import { parseStreamOptions } from './options';
import { chooserText, gameChips, planColors, planFooter, showsPlan } from './overlayView';
import type { OverlayPayload, OverlaySideboardPlan } from './types';
import { PlanView } from './widgets/OverlayWidget';

function plan(overrides: Partial<OverlaySideboardPlan> = {}): OverlaySideboardPlan {
  return {
    source: 'plan',
    deck: 'Golgari Midrange',
    opponent: 'Azorius Lifegain',
    group: 'Lifegain',
    next_game: 3,
    games: [
      { number: 1, outcome: 'win' },
      { number: 2, outcome: 'loss' },
    ],
    chooser: 'you',
    cards_in: [{ name: 'Duress', quantity: 2, mana_cost: '{B}' }],
    cards_out: [{ name: 'Requiting Hex', quantity: 2, mana_cost: '{B}' }],
    note: 'Discard first.',
    total: 60,
    match_date: null,
    match_record: null,
    ...overrides,
  };
}

function payload(overrides: Partial<OverlayPayload> = {}): OverlayPayload {
  return {
    ...DEMO_OVERLAY,
    tracker: { state: 'idle' },
    state: { ...DEMO_OVERLAY.state!, game_active: false, game_over: true },
    sideboard_plan: plan(),
    ...overrides,
  };
}

describe('the overlay widget between games (mirrors overlay/src/sideboardPlan.ts)', () => {
  it('shows the plan only between games with the tracker on', () => {
    expect(showsPlan(payload())).toBe(true);
    expect(showsPlan(payload({ state: { ...DEMO_OVERLAY.state!, game_active: true } }))).toBe(false);
    expect(showsPlan(payload({ tracker: { state: 'offline' } }))).toBe(false);
    expect(showsPlan(payload({ sideboard_plan: null }))).toBe(false);
  });

  it('labels the chips, the chooser and the foot as the overlay does', () => {
    expect(gameChips(plan()).map((chip) => `${chip.label}:${chip.tone}`)).toEqual(['W:w', 'L:l', '3:next']);
    expect(chooserText(plan())).toBe('You choose play');
    expect(planFooter(plan())).toEqual(['60 cards after swaps', 'Your plan']);
    expect(planFooter(plan({ source: 'last_match', match_record: { wins: 0, losses: 2 } }))[1]).toBe('Last match');
  });

  it('draws the plan and hides the opponent name when the link says so', () => {
    const options = parseStreamOptions('?widget=overlay');
    const { unmount } = render(<PlanView plan={plan()} options={options} />);
    expect(screen.getByText('Game 3 next')).toBeTruthy();
    expect(screen.getByText('vs Azorius Lifegain')).toBeTruthy();
    expect(screen.getByText('Discard first.')).toBeTruthy();
    unmount();
    render(<PlanView plan={plan({ source: 'last_match', note: null })} options={{ ...options, opponent: false }} />);
    expect(screen.getByText('vs Opponent')).toBeTruthy();
    expect(screen.getByText('No plan saved. Last time you boarded:')).toBeTruthy();
  });
});

describe('the plan header pips', () => {
  it('come from the deck, as the overlay takes them, not from the swapped cards', () => {
    const state = { cards: [{ mana_cost: '{1}{G}' }, { mana_cost: '{W/B}' }] } as unknown as Parameters<typeof planColors>[1];
    expect(planColors(plan(), state)).toBe('WBG');
    expect(planColors(plan(), { cards: [] } as unknown as Parameters<typeof planColors>[1])).toBe('B');
    expect(planColors(plan(), null)).toBe('B');
  });

  it('draws the deck colours in the widget', () => {
    const options = parseStreamOptions('?widget=overlay');
    render(<PlanView plan={plan()} state={{ ...DEMO_OVERLAY.state!, cards: [{ ...DEMO_OVERLAY.state!.cards[0], mana_cost: '{R}' }] }} options={options} />);
    expect(screen.getByRole('img', { name: 'Colors: R' })).toBeTruthy();
  });
});
