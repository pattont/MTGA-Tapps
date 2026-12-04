import type { GameOpeningHandRow } from '../api';
import { CardPicture } from '../ai/ReviewParts';
import { typeToneClass } from '../cardTypes';
import { handSizeText, handTypeCounts, typeCountText } from '../openingHand';
import { CardLink } from './CardLink';

/**
 * The kept hand as card pictures, in hand order, under a line that counts the
 * hand by type. Each card links to its page and shows the site's hover
 * preview. A card with no picture known locally is looked up once (throttled);
 * until then, and when it cannot be found, it is a tile with its name.
 */
export function OpeningHandCards({
  cards,
  images,
  label,
}: {
  cards: GameOpeningHandRow[];
  /** Local picture urls by the hand's display name (the game payload's `opening_hand_images`). */
  images: Record<string, string>;
  label: string;
}) {
  if (cards.length === 0) {
    return <p className="opening-hand-empty">No opening hand was saved for this game.</p>;
  }
  const counts = handTypeCounts(cards);
  return (
    <div className="opening-hand-cards">
      <ul aria-label={`${label} by type`} className="opening-hand-summary">
        <li className="opening-hand-size">{handSizeText(cards.length)}</li>
        {counts.map((entry) => (
          <li key={entry.type} className={`type-chip ${typeToneClass(entry.type)}`}>
            {typeCountText(entry)}
          </li>
        ))}
      </ul>
      <ol aria-label={label} className="opening-hand-row">
        {cards.map((card) => {
          const local = images[card.display_name];
          return (
            <li key={`${card.hand_position}-${card.copy_number}-${card.display_name}`}>
              <CardLink cardName={card.display_name} className="opening-hand-card">
                <CardPicture
                  className="so-hand-card opening-hand-picture"
                  image={local ? { image_url: local, art_url: null } : undefined}
                  name={card.display_name}
                />
              </CardLink>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
