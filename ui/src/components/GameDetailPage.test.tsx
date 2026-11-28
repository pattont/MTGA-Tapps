import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameParticipant } from '../api';
import { OpponentDeckTypeCard } from './GameDetailPage';

const SOURCE_LINES = [
  'Matches current meta decks',
  'From its signature cards',
  'Named by Deck AI',
  'By its colors and cards',
];

function opponent(fields: Partial<GameParticipant>): GameParticipant {
  return { role: 'opponent', colors: 'UR', color_label: 'Izzet', ...fields };
}

function shownLines(): string[] {
  return SOURCE_LINES.filter((line) => screen.queryByText(line) !== null);
}

describe('OpponentDeckTypeCard', () => {
  it('shows the deck label with the line saying where it came from', () => {
    const cases: Array<[GameParticipant['deck_label_source'], string]> = [
      ['list', 'Matches current meta decks'],
      ['rule', 'From its signature cards'],
      ['ai', 'Named by Deck AI'],
      ['role', 'By its colors and cards'],
      ['makeup', 'By its colors and cards'],
    ];
    for (const [source, line] of cases) {
      const { unmount } = render(
        <OpponentDeckTypeCard
          opponent={opponent({ deck_label: 'Izzet Prowess', deck_label_source: source })}
        />,
      );
      expect(screen.getByText('Opponent Deck Type')).toBeInTheDocument();
      expect(screen.getByText('Izzet Prowess')).toBeInTheDocument();
      expect(shownLines()).toEqual([line]);
      unmount();
    }
  });

  it('adds the Deck AI name only when it differs from the label', () => {
    const { unmount } = render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: 'Izzet Prowess',
          deck_label_source: 'list',
          deck_archetype: 'Izzet Tempo',
        })}
      />,
    );
    expect(screen.getByText('Deck AI: Izzet Tempo')).toBeInTheDocument();
    unmount();

    render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: 'Izzet Tempo',
          deck_label_source: 'ai',
          deck_archetype: 'Izzet Tempo',
        })}
      />,
    );
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    expect(screen.getByText('Named by Deck AI')).toBeInTheDocument();
  });

  it('shows the colour label with no source line', () => {
    render(
      <OpponentDeckTypeCard opponent={opponent({ deck_label: 'Izzet', deck_label_source: 'colors' })} />,
    );
    expect(screen.getByText('Izzet')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
  });

  it('says Unknown with no name and no colours', () => {
    render(
      <OpponentDeckTypeCard
        opponent={opponent({ colors: '', color_label: null, deck_label: null, deck_label_source: 'colors' })}
      />,
    );
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
  });

  it('falls back to the AI name or colour label from an older server', () => {
    const { unmount } = render(<OpponentDeckTypeCard opponent={opponent({ deck_archetype: 'Izzet Tempo' })} />);
    expect(screen.getByText('Izzet Tempo')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    unmount();

    render(<OpponentDeckTypeCard opponent={opponent({})} />);
    expect(screen.getByText('Izzet')).toBeInTheDocument();
  });

  it('shows no Deck AI line for a blank Deck AI name', () => {
    const { unmount } = render(
      <OpponentDeckTypeCard
        opponent={opponent({ deck_label: 'Izzet Prowess', deck_label_source: 'list', deck_archetype: '   ' })}
      />,
    );
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    unmount();

    // An older server (no deck_label): a blank AI name falls back to the colour label.
    render(<OpponentDeckTypeCard opponent={opponent({ deck_archetype: '  ' })} />);
    expect(screen.getByText('Izzet')).toBeInTheDocument();
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
  });
});
