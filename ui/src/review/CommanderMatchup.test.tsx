import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LossCard, LossFacts, type LossCardActions, type LossCardLinks } from './LossCard';
import type { ReviewLoss, TrackerSaw, TrackerSawWins } from './reviewApi';
import { OPTIONS, loss, reviewData, win, winData } from './reviewFixture';
import { WhatRepeats, type WhatRepeatsActions } from './WhatRepeats';

const actions: LossCardActions = {
  onToggleReason: vi.fn(async () => {}),
  onNothing: vi.fn(async () => {}),
  onSaveNote: vi.fn(async () => {}),
  onOwnReason: vi.fn(async () => {}),
};

const links: LossCardLinks = {
  onDetails: vi.fn(),
  onShare: vi.fn(),
  shareBusy: () => false,
  shareError: () => null,
};

function renderCard(row: ReviewLoss) {
  return render(
    <LossCard actions={actions} links={links} loss={row} olderTags={[]} options={OPTIONS} ready returnHash="#/review?days=7" />,
  );
}

const BRAWL = { format_label: 'Brawl', opponent_deck: null, colors: 'WUBG' };

describe('a Review card for a Brawl game', () => {
  it('puts the commanders at the top, yours against theirs, each a link to its card', () => {
    renderCard(loss('b1', { ...BRAWL, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Atraxa, Praetors\' Voice'] }));
    const article = screen.getByRole('article', { name: 'Light-Paws, Emperor\'s Voice vs Atraxa, Praetors\' Voice' });
    expect(within(article).getByText('You')).toHaveClass('review-cmdr-label');
    expect(within(article).getByText('Opponent')).toHaveClass('review-cmdr-label');
    const theirs = within(article).getByRole('link', { name: 'Atraxa, Praetors\' Voice' });
    expect(theirs).toHaveAttribute('href', expect.stringContaining('#/card/'));
    expect(within(article).getByRole('link', { name: 'Light-Paws, Emperor\'s Voice' })).toBeInTheDocument();
    // No deck name: no line under the strip; the opponent's colour pips sit beside their label.
    expect(within(article).queryByText(/deck:/i)).toBeNull();
    expect(article.querySelector('.review-cmdr-deck')).toBeNull();
    expect(article.querySelectorAll('.review-cmdr-label .color-pips')).toHaveLength(1);
    expect(article.querySelectorAll('.review-cmdr-art')).toHaveLength(2);
  });

  it('moves the opponent deck name under the strip', () => {
    renderCard(loss('b2', { ...BRAWL, opponent_deck: 'Abzan Counters', commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Atraxa, Praetors\' Voice'] }));
    const article = screen.getByRole('article', { name: 'Light-Paws, Emperor\'s Voice vs Atraxa, Praetors\' Voice' });
    expect(within(article).getByText("Opponent's deck: Abzan Counters")).toHaveClass('review-cmdr-deck-name');
  });

  it('joins partners with one link each', () => {
    renderCard(loss('b3', { ...BRAWL, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] }));
    const article = screen.getByRole('article', { name: 'Light-Paws, Emperor\'s Voice vs Tymna the Weaver / Thrasios, Triton Hero' });
    const name = within(article).getByRole('link', { name: 'Tymna the Weaver' }).closest('.review-cmdr-name') as HTMLElement;
    expect(name).toHaveTextContent('Tymna the Weaver / Thrasios, Triton Hero');
    expect(within(name).getAllByRole('link')).toHaveLength(2);
  });

  it('says an unknown opponent commander was not seen', () => {
    renderCard(loss('b4', { ...BRAWL, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: [] }));
    const article = screen.getByRole('article', { name: 'Light-Paws, Emperor\'s Voice vs Commander not seen' });
    expect(within(article).getByText('Commander not seen')).toHaveClass('review-cmdr-name', 'review-muted');
    expect(within(article).getAllByRole('link', { name: /Voice/ })).toHaveLength(1);
  });

  it('leaves a card without commanders as it was', () => {
    renderCard(loss('c1'));
    const article = screen.getByRole('article', { name: 'Azorius Lifegain' });
    expect(within(article).getByRole('heading', { level: 4 })).toHaveTextContent('Azorius Lifegain');
    expect(article.querySelector('.review-cmdr')).toBeNull();
    expect(within(article).queryByText('You')).toBeNull();
  });
});

describe('a win flagged against the toughest matchup', () => {
  it('names the commander you lose to most in a Brawl game', () => {
    render(<LossFacts loss={win('w1', { ...BRAWL, worth_a_look: ['toughest_matchup'], commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Atraxa, Praetors\' Voice'] })} />);
    expect(screen.getByText('Against the commander you lose to most')).toBeInTheDocument();
  });

  it('keeps the matchup words otherwise', () => {
    render(<LossFacts loss={win('w2', { worth_a_look: ['toughest_matchup'] })} />);
    expect(screen.getByText('Against your toughest matchup')).toBeInTheDocument();
  });
});

const repeatsActions: WhatRepeatsActions = {
  onNoteReason: vi.fn(async () => {}),
  onAddFromTags: vi.fn(async () => {}),
  onSetHidden: vi.fn(async () => {}),
};

describe('What repeats with a commander lost to most', () => {
  it('links the commander to its card, says it is a commander and shows its losses from a button', async () => {
    const base = reviewData([loss('b1', { ...BRAWL, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Atraxa, Praetors\' Voice'] })]);
    const saw = base.tracker_saw as TrackerSaw;
    const data = {
      ...base,
      tracker_saw: { ...saw, lost_to_most: { opponent_deck: 'Atraxa, Praetors\' Voice', colors: 'WUBG', count: 3, before: 1, by_week: [3], commander: true } },
    };
    const onFilter = vi.fn();
    const user = userEvent.setup();
    render(<WhatRepeats actions={repeatsActions} data={data} filter={null} matchupHref={(deck) => `#/matchup/${deck}`} onFilter={onFilter} />);
    expect(screen.getByText('Lost to most (commander)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Atraxa, Praetors\' Voice' })).toHaveAttribute('href', expect.stringContaining('#/card/'));
    expect(screen.queryByRole('link', { name: 'Open matchup' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show these losses' }));
    expect(onFilter).toHaveBeenCalledWith({
      kind: 'fact',
      key: 'lost_to_most',
      label: 'Lost to Atraxa, Praetors\' Voice',
      deck: 'Atraxa, Praetors\' Voice',
      commander: true,
    });
  });

  it('links each partner on the wins', () => {
    const base = winData([win('w1', BRAWL)]);
    const saw = base.tracker_saw as TrackerSawWins;
    const data = {
      ...base,
      tracker_saw: { ...saw, beat_most: { opponent_deck: 'Tymna the Weaver / Thrasios, Triton Hero', colors: 'WUBG', count: 2, before: null, by_week: [2], commander: true } },
    };
    render(<WhatRepeats actions={repeatsActions} data={data} filter={null} matchupHref={(deck) => `#/matchup/${deck}`} onFilter={vi.fn()} />);
    expect(screen.getByText('Beat most (commander)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tymna the Weaver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Thrasios, Triton Hero' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show these wins' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps a deck lost to most as it was', () => {
    render(<WhatRepeats actions={repeatsActions} data={reviewData([loss('d1')])} filter={null} matchupHref={(deck) => `#/matchup/${deck}`} onFilter={vi.fn()} />);
    expect(screen.getByText('Lost to most')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open matchup' })).toHaveAttribute('href', '#/matchup/Mono-Red Aggro');
  });
});
