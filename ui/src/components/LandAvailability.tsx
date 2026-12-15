import type { DeckExport, ManaReadinessRow } from '../api';
import { ManaReadinessTable } from './ManaReadinessTable';
import { ManaOdds } from './ManaOdds';
import './landAvailability.css';

export function LandAvailability({ deck, rows }: { deck: DeckExport; rows: ManaReadinessRow[] }) {
  // The curve includes commanders. Only cards in the library can be drawn.
  let size = 0;
  let lands = 0;
  if (deck.available) {
    for (const card of deck.main_deck) {
      size += card.quantity;
      if (card.type_category === 'Land') lands += card.quantity;
    }
  }
  const canCompare = size >= 7 && size <= 250;
  return (
    <div className="land-availability">
      <div className={canCompare ? 'land-comparison' : undefined}>
        <div className="land-history">
          <div className="land-heading">
            <h4>Recorded games</h4>
            <span>Arena counts both players’ turns.</span>
          </div>
          <ManaReadinessTable caption="Deck land availability" rows={rows} />
          {rows.length > 0 && (
            <p>On time means you saw enough lands by that turn, including your opening hand. Results cover all versions in view.</p>
          )}
        </div>
        {canCompare && <ManaOdds key={`${size}-${lands}`} size={size} lands={lands} />}
      </div>
    </div>
  );
}
