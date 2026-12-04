import type { GameDeckCardRow } from '../api';
import { useCardImage } from '../ai/cardImages';
import { typeToneClass } from '../cardTypes';
import { cardLabel, deckStacks, deckSummary, stackHeading, type DeckStack } from '../gameDeck';
import type { CardManaInfo } from '../manaCosts';
import { typeCountText } from '../openingHand';
import { CardLink } from './CardLink';
import { ManaCost } from './ManaCost';

/**
 * Your Deck on the game page: the deck the game was played with, in stacks by
 * type. Each card is its picture with the next one laid over it, so only its
 * title bar (name and cost) shows; the last of a column shows whole. The count
 * sits in a gutter to the left of each strip. A card with no picture yet is a
 * strip with its name and cost, so the list reads the same with or without
 * pictures. Each card links to its page with the site's hover preview.
 */
export function GameDeckStacks({
  cards,
  images,
  mana,
  returnHash,
}: {
  cards: GameDeckCardRow[];
  /** Local picture urls by display name (the game payload's `deck_card_images`). */
  images: Record<string, string>;
  /** The page's mana costs by display name (payload costs, then Scryfall). */
  mana: Map<string, CardManaInfo | null>;
  returnHash?: string;
}) {
  if (cards.length === 0) {
    return <p className="game-deck-empty">No decklist was saved for this game.</p>;
  }
  const { main, sideboard } = deckStacks(cards, (name) => mana.get(name)?.cmc);
  const summary = deckSummary(cards);
  const props = { images, mana, returnHash };
  return (
    <div className="game-deck">
      <ul aria-label="Your deck by type" className="opening-hand-summary">
        <li className="opening-hand-size">{summary.size}</li>
        {summary.types.map((entry) => (
          <li key={entry.type} className={`type-chip ${typeToneClass(entry.type)}`}>
            {typeCountText(entry)}
          </li>
        ))}
      </ul>
      <div className="game-deck-groups">
        {main.map((group) => (
          <StackGroup key={group.key} group={group} {...props} />
        ))}
      </div>
      {sideboard ? (
        <div className="game-deck-groups game-deck-sideboard">
          <StackGroup group={sideboard} {...props} />
        </div>
      ) : null}
    </div>
  );
}

interface CardProps {
  images: Record<string, string>;
  mana: Map<string, CardManaInfo | null>;
  returnHash?: string;
}

function StackGroup({ group, ...props }: CardProps & { group: DeckStack }) {
  const heading = stackHeading(group);
  return (
    <section aria-label={heading} className={`game-deck-group game-deck-group-${group.key.toLowerCase()}`}>
      <h4 className="game-deck-heading">{heading}</h4>
      <div className="game-deck-columns">
        {group.columns.map((column, index) => (
          <ol key={index} className="game-deck-column">
            {column.map((card) => (
              <StackCard key={`${card.deck_zone}-${card.display_name}`} card={card} {...props} />
            ))}
          </ol>
        ))}
      </div>
    </section>
  );
}

function StackCard({ card, images, mana, returnHash }: CardProps & { card: GameDeckCardRow }) {
  const url = useCardImage(card.display_name, images[card.display_name], 'normal');
  const cost = mana.get(card.display_name);
  return (
    <li className={url ? 'game-deck-card game-deck-card-picture' : 'game-deck-card'}>
      <span aria-hidden="true" className="game-deck-count">
        {card.quantity}
      </span>
      <CardLink
        aria-label={cardLabel(card)}
        cardName={card.display_name}
        className="game-deck-link"
        returnHash={returnHash}
      >
        {url ? (
          <img alt="" className="game-deck-picture" loading="lazy" src={url} />
        ) : (
          <span className="game-deck-strip">
            <span className="game-deck-strip-name">{card.display_name}</span>
            {cost?.mana_cost ? <ManaCost info={cost} /> : null}
          </span>
        )}
      </CardLink>
    </li>
  );
}
