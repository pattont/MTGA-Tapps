import type { DeckFinderCardInfo } from '../api';
import { WildcardIcon } from '../components/WildcardStrip';
import type { ParsedDeckImport } from '../deckFinderImport';
import { formatDateTime } from '../format';
import { estimate } from './estimate';

export function CraftingEstimate({ deck, info }: { deck: ParsedDeckImport; info: DeckFinderCardInfo | null }) {
  const facts = info?.crafting;
  const result = facts && estimate(deck, facts);
  const date = facts?.inventory?.captured_at;
  return (
    <section className="crafting" aria-label="Deck crafting calculator">
      <div className="crafting-header">
        <h4>Deck crafting calculator</h4>
        {date && <span>Balance as of {formatDateTime(date)}</span>}
      </div>
      {!result ? <p>{info ? 'Crafting data unavailable.' : 'Checking wildcards…'}</p> : <>
        <div className="crafting-grid">
          {result.costs.map(({ tier, needed, available, short }) => (
            <div key={tier} className="crafting-tier">
              <span><WildcardIcon rarity={tier} />{tier}</span>
              <strong>{needed} / {available ?? '—'}</strong>
              {short != null && short > 0 && <b>{short} short</b>}
            </div>
          ))}
        </div>
        <p>Full deck cost / wildcards available. Owned cards aren’t deducted.</p>
        {!date && <p>No wildcard balance recorded yet. Open Arena with the tracker running.</p>}
        {result.unknown.length > 0 && <details>
          <summary>Excluded {result.unknown.length} {result.unknown.length === 1 ? 'card' : 'cards'} with unknown rarity</summary>
          {result.unknown.join(', ')}
        </details>}
      </>}
    </section>
  );
}
