import type { DeckChanges, GameDeckCardRow } from '../api';
import { useCardImage } from '../ai/cardImages';
import { typeToneClass } from '../cardTypes';
import {
  cardLabel,
  deckStacks,
  deckSummary,
  deckSwaps,
  sideboardRows,
  stackHeading,
  swapText,
  swapTotalsText,
  type DeckStack,
  type DeckSwap,
} from '../gameDeck';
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
 * pictures. Each card links to its page with the site's hover preview. In game
 * 2 or 3 of a Bo3 the cards boarded in and out are pills in a box of their own
 * above the count line, and the sideboard is rows of whole, smaller cards under
 * the stacks, not a stack.
 */
export function GameDeckStacks({
  cards,
  images,
  mana,
  returnHash,
  changes,
}: {
  cards: GameDeckCardRow[];
  /** Local picture urls by display name (the game payload's `deck_card_images`). */
  images: Record<string, string>;
  /** The page's mana costs by display name (payload costs, then Scryfall). */
  mana: Map<string, CardManaInfo | null>;
  returnHash?: string;
  /** Bo3 game 2 or 3: this game's main deck against the deck that started the match. */
  changes?: DeckChanges | null;
}) {
  if (cards.length === 0) {
    return <p className="game-deck-empty">No decklist was saved for this game.</p>;
  }
  const { main, sideboard } = deckStacks(cards, (name) => mana.get(name)?.cmc);
  const summary = deckSummary(cards);
  const swaps = deckSwaps(changes);
  const props = { images, mana, returnHash };
  return (
    <div className="game-deck">
      {swaps && changes ? (
        <section aria-label="Sideboard changes" className="mulligan-hand game-deck-swaps">
          <div className="mulligan-hand-head">
            <span className="mulligan-hand-title">Sideboard changes from game {changes.base_game_number}</span>
            <span className="mulligan-hand-verdict">{swapTotalsText(changes)}</span>
          </div>
          {swaps.in.length + swaps.out.length === 0 ? (
            <p className="game-deck-swaps-none">No cards changed from game {changes.base_game_number}.</p>
          ) : (
            <div className="game-deck-swap-rows">
              <SwapRow direction="in" label="In" swaps={swaps.in} />
              <SwapRow direction="out" label="Out" swaps={swaps.out} />
            </div>
          )}
        </section>
      ) : null}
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
      {sideboard ? <SideboardRow group={sideboard} {...props} /> : null}
    </div>
  );
}

interface CardProps {
  images: Record<string, string>;
  mana: Map<string, CardManaInfo | null>;
  returnHash?: string;
}

/** The cards boarded in (or out) as pills, each with the site's hover preview. */
function SwapRow({ direction, label, swaps }: { direction: 'in' | 'out'; label: string; swaps: DeckSwap[] }) {
  if (swaps.length === 0) return null;
  const total = swaps.reduce((sum, swap) => sum + swap.count, 0);
  return (
    <div className="game-deck-swap-row">
      <span className="game-deck-swap-label">
        {label} <small>{total}</small>
      </span>
      <ul aria-label={direction === 'in' ? 'Cards boarded in' : 'Cards boarded out'} className="game-deck-swap-list">
        {swaps.map((swap) => (
          <li key={swap.name} className={`mulligan-card game-deck-swap game-deck-swap-${direction}`}>
            <CardLink cardName={swap.name} previewOnly>
              {swapText(swap, direction)}
            </CardLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The sideboard: whole cards side by side, a little smaller than the deck's, each with its count and name under it. */
function SideboardRow({ group, ...props }: CardProps & { group: DeckStack }) {
  const heading = stackHeading(group);
  const rows = sideboardRows(group.columns.flat());
  return (
    <section aria-label={heading} className="game-deck-sideboard">
      <h4 className="game-deck-heading">{heading}</h4>
      {rows.map((row) => (
        <ol key={row[0].display_name} className="game-deck-side-row">
          {row.map((card) => (
            <SideCard key={card.display_name} card={card} {...props} />
          ))}
        </ol>
      ))}
    </section>
  );
}

function SideCard({ card, images, mana, returnHash }: CardProps & { card: GameDeckCardRow }) {
  const url = useCardImage(card.display_name, images[card.display_name], 'normal');
  const cost = mana.get(card.display_name);
  return (
    <li className="game-deck-side-card">
      <CardLink
        aria-label={cardLabel(card)}
        cardName={card.display_name}
        className="game-deck-link"
        returnHash={returnHash}
      >
        {url ? (
          <img alt="" className="game-deck-picture" loading="lazy" src={url} />
        ) : (
          <span className="game-deck-side-tile">
            <span>{card.display_name}</span>
            {cost?.mana_cost ? <ManaCost info={cost} /> : null}
          </span>
        )}
      </CardLink>
      <span aria-hidden="true" className="game-deck-side-caption">
        <b>{card.quantity}</b> {card.display_name}
      </span>
    </li>
  );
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
