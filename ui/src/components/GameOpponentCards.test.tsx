import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { OpponentVisibleCardRow } from '../api';
import { opponentDecklist } from '../gameDeck';
import { GameOpponentCards } from './GameOpponentCards';

vi.mock('../useBatchedCardImage', () => ({ useBatchedCardImage: () => null }));

function card(display_name: string, fields: Partial<OpponentVisibleCardRow>): OpponentVisibleCardRow {
  return {
    display_name,
    type_category: 'Instant',
    played_count: 0,
    drawn_count: 0,
    discarded_count: 0,
    exiled_count: 0,
    milled_count: 0,
    ...fields,
  };
}

it('keeps plays and reveals together and updates counts and totals when filtering', () => {
  const { container } = render(
    <GameOpponentCards
      timeline={[]}
      opponent={{ role: 'opponent', colors: 'R', deck_label_source: 'user', deck_label: 'Izzet Prowess' }}
      cards={[
        card('Opt', { played_count: 2, drawn_count: 1, first_seen_turn: 2, turns_played: [2, 5] }),
        card('Island', { type_category: 'Land', played_count: 1, first_seen_turn: 1 }),
        card('Shock', { milled_count: 1 }),
        card('Unused', {}),
      ]}
      mana={new Map()}
      returnHash="#/game/g1"
    />,
  );
  expect(screen.getByRole('img', { name: 'Colors: U, R' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Opt' })).toHaveLength(1);
  const rows = container.querySelectorAll('tbody tr');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent('Island');
  expect(rows[1]).toHaveTextContent('T2, T5');
  expect(rows[1]).toHaveTextContent('1 drawn');
  expect(rows[2]).toHaveTextContent('Shock');
  expect(container.textContent).not.toContain('Tundefined');
  expect(container.querySelector('tfoot')).toHaveTextContent('Total plays31 drawn · 1 milled');
  fireEvent.click(screen.getByLabelText('Hide lands'));
  fireEvent.click(screen.getByRole('button', { name: 'Played 1' }));
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(container.querySelector('tfoot')).toHaveTextContent('Total plays21 drawn');
  fireEvent.click(screen.getByRole('button', { name: 'Revealed only 1' }));
  expect(screen.queryByRole('link', { name: 'Opt' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Shock' })).toBeInTheDocument();
  expect(container.querySelector('tfoot')).toHaveTextContent('Total reveals1 milled');
});

it('copies every known card in Arena format even with the table filtered', async () => {
  const user = userEvent.setup();
  render(
    <GameOpponentCards
      opponent={{ role: 'opponent' }}
      cards={[
        card('Island', { type_category: 'Land', played_count: 3 }),
        card('Opt', { played_count: 2, drawn_count: 1, discarded_count: 1 }),
        card('Shock', { milled_count: 2 }),
        card('Negate', { exiled_count: 1 }),
        card('Unused', {}),
        card('Card #123', { drawn_count: 1 }),
      ]}
      timeline={[]}
      mana={new Map()}
      returnHash="#/game/g1"
    />,
  );
  await user.click(screen.getByLabelText('Hide lands'));
  await user.click(screen.getByRole('button', { name: 'Played 1' }));
  const button = screen.getByRole('button', { name: 'Copy Opponent Decklist' });
  expect(screen.getByRole('group', { name: 'Opponent card filter' }).nextElementSibling).toBe(button);
  await user.click(button);
  expect(await navigator.clipboard.readText()).toBe('Deck\n3 Island\n2 Opt\n2 Shock\n1 Negate');
  expect(button).toHaveTextContent('Copied');
});

it('includes public hand reveals and lists a commander only once even after recasts', () => {
  expect(opponentDecklist(
    [card('Etali, Primal Conqueror', { played_count: 2 }), card('Mountain', { played_count: 1 })],
    [{ card_name: 'Etali, Primal Conqueror // Etali, Primal Sickness', colors: 'RG' }],
    [
      { text: '[0:15] Opponent: revealed [Forest], [Forest], [Mountain] from hand' },
      { text: 'Opponent: revealed [Forest] from library' },
      { text: 'You: revealed [Opt] from hand' },
      { text: 'Opponent: cast [Your spell]' },
    ],
  )).toBe('Commander\n1 Etali, Primal Conqueror // Etali, Primal Sickness\n\nDeck\n1 Mountain\n2 Forest');
});

it('disables copying when nothing was seen', () => {
  render(
    <GameOpponentCards
      opponent={{ role: 'opponent' }}
      cards={[]}
      timeline={[]}
      mana={new Map()}
      returnHash="#/game/g1"
    />,
  );
  expect(screen.getByRole('button', { name: 'Copy Opponent Decklist' })).toBeDisabled();
});
