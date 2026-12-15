import type { GameOpeningHandRow, MulliganHand } from '../api';
import { CardPicture } from '../ai/ReviewParts';
import { typeToneClass } from '../cardTypes';
import { handSizeText, handTypeCounts, typeCountText } from '../openingHand';
import { CardLink } from './CardLink';

/** In the Review dialog the chips stay on the recap and only preview the card. */
export function MulliganHistory({ hands, previewOnly = false }: { hands: MulliganHand[]; previewOnly?: boolean }) {
  const Heading = previewOnly ? 'h5' : 'h4';
  return (
    <div className="mulligan-history">
      {hands.map((hand) => {
        const bottomedCount = hand.cards.filter((card) => card.bottomed).length;
        const kept = bottomedCount > 0;
        return (
          <div key={hand.hand_number} className="mulligan-hand">
            <div className="mulligan-hand-head">
              <span className="mulligan-hand-title">
                {hand.hand_number === 1
                  ? 'Hand 1 — first seven'
                  : `Hand ${hand.hand_number} — after mulligan ${hand.hand_number - 1}`}
              </span>
              <span className={kept ? 'mulligan-hand-verdict mulligan-hand-kept' : 'mulligan-hand-verdict'}>
                {kept
                  ? `Kept · bottomed ${bottomedCount} ${bottomedCount === 1 ? 'card' : 'cards'}`
                  : 'Mulliganed away'}
              </span>
            </div>
            <ul className="mulligan-cards">
              {hand.cards.map((card) => (
                <li
                  key={`${hand.hand_number}-${card.hand_position}`}
                  className={`mulligan-card ${typeToneClass(card.type_category)}${
                    card.bottomed ? ' mulligan-card-bottomed' : ''
                  }`}
                >
                  <CardLink cardName={card.display_name} previewOnly={previewOnly} />
                  {card.bottomed ? <span className="mulligan-card-note">bottomed</span> : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <Heading className="mulligan-kept-title">Kept hand</Heading>
    </div>
  );
}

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
  previewOnly = false,
}: {
  cards: GameOpeningHandRow[];
  /** Local picture urls by the hand's display name (the game payload's `opening_hand_images`). */
  images: Record<string, string>;
  label: string;
  /** The compact, hover-only grid in Review. */
  previewOnly?: boolean;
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
      <ol aria-label={label} className={previewOnly ? 'review-gd-hand' : 'opening-hand-row'}>
        {cards.map((card) => {
          const local = images[card.display_name];
          return (
            <li key={`${card.hand_position}-${card.copy_number}-${card.display_name}`}>
              <CardLink
                cardName={card.display_name}
                className={previewOnly ? 'review-gd-hand-card' : 'opening-hand-card'}
                previewOnly={previewOnly}
              >
                <CardPicture
                  className={previewOnly ? 'so-hand-card review-gd-card' : 'so-hand-card opening-hand-picture'}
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
