import { mergeCards, type ImportCard, type ParsedDeckImport } from '../deckFinderImport';
import type { CardFacts } from '../deckManagerApi';
import { byManaValue, groupByType } from '../deckCardGroups';
import { CardLink } from './CardLink';
// The in-game overlay's symbols, as Deck Manager's deck dialogs draw costs.
import { ManaCost } from '../stream/widgets/ManaCost';

function CardRow({ card, facts }: { card: ImportCard; facts?: CardFacts }) {
  return (
    <li>
      <span className="deckfinder-card-quantity">{card.quantity}</span>
      <span className="deckfinder-card-name" title={card.name}>
        <CardLink cardName={card.name} previewOnly>{card.name}</CardLink>
      </span>
      {facts?.mana_cost ? (
        <span className="deck-card-cost" aria-label={`Mana cost ${facts.mana_cost}`}><ManaCost cost={facts.mana_cost} /></span>
      ) : null}
    </li>
  );
}

/**
 * The deck as the site gave it, section by section, in as many columns as
 * fit. With card facts from Arena's card DB (`card_info`) the main deck goes
 * under type headings, lands last, each by mana value, and every card shows
 * its cost; without them the list keeps the site's order.
 */
export function DeckFinderDeckList({ deck, facts = {} }: { deck: ParsedDeckImport; facts?: Record<string, CardFacts> }) {
  const known = Object.keys(facts).length > 0;
  return (
    <>
      {deck.sections.map((section, sectionIndex) => {
        const cards = mergeCards(section.cards);
        const groups = section.name === 'Deck' ? groupByType(cards, facts) : null;
        return (
          <div className="deckfinder-import-section" key={`${section.name}-${sectionIndex}`}>
            <h4>{section.name}</h4>
            {groups ? (
              <div className="deckfinder-type-groups">
                {groups.map(({ group, cards: members, count }) => (
                  <div className="deckfinder-type-group" key={group.type}>
                    <p className="deckfinder-type-heading" aria-hidden="true">
                      <i className={`ms ms-${group.icon} type-chip-${group.type.toLowerCase()}`} />
                      {group.label}<span>{count}</span>
                    </p>
                    <ul className="deckfinder-card-list" aria-label={`${group.label} (${count})`}>
                      {members.map((card) => <CardRow key={card.name} card={card} facts={facts[card.name]} />)}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="deckfinder-card-list deckfinder-card-columns" aria-label={`${section.name} cards`}>
                {(known ? byManaValue(cards, facts) : cards).map((card) => (
                  <CardRow key={card.name} card={card} facts={facts[card.name]} />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}
