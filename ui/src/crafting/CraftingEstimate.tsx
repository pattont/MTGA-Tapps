import { useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import type { DeckFinderCardInfo } from '../api';
import { WildcardIcon } from '../components/WildcardStrip';
import type { ParsedDeckImport } from '../deckFinderImport';
import { formatDateTime } from '../format';
import { estimate } from './estimate';
import type { useCollectionScan } from './useCollectionScan';

interface Props {
  deck: ParsedDeckImport;
  info: DeckFinderCardInfo | null;
  scan: ReturnType<typeof useCollectionScan>;
}

export function CraftingEstimate({ deck, info, scan }: Props) {
  const [expanded, setExpanded] = useState(false);
  const facts = info?.crafting;
  if (!facts) return null;
  const { collection, inventory, scan_platform: platform } = facts;
  const canScan = platform === 'macos' || platform === 'windows';
  const scanControls = canScan && !scan.running && (
    <div className="crafting-scan">
      <button type="button" className="deck-neutral-button" onClick={() => void scan.start()}>
        <RefreshCw size={14} aria-hidden="true" />
        {collection ? 'Rescan collection' : 'Scan collection'}
      </button>
      <span>Open Decks in Arena outside a match. Card counts stay on this computer.
        {platform === 'macos' && ' macOS asks for administrator permission.'}</span>
    </div>
  );

  if (!collection) {
    if (!scanControls) return null;
    return (
      <section className="crafting-start" aria-label="Deck crafting calculator">
        <button type="button" className="quick-filter" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <WildcardIcon rarity="rare" /> Check crafting cost <ChevronDown size={14} aria-hidden="true" />
        </button>
        {expanded && <>
          <p>Scan once to see which cards you’re missing and how many wildcards you need for any deck.</p>
          {scanControls}
        </>}
      </section>
    );
  }

  const { costs, total, owned, missing, unknown } = estimate(deck, facts);
  const incomplete = unknown.length > 0 || collection.unmapped > 0;
  const action = incomplete ? 'Partial estimate' : total === owned ? 'All owned' : 'Details';

  return (
    <section className="crafting" aria-label="Deck crafting calculator">
      <details>
        <summary>
          <span className="crafting-heading">
            <strong>Wild Cards</strong>
            <span>Last scan {formatDateTime(collection.scanned_at)}</span>
          </span>
          <span className="crafting-costs">
            {costs.map(({ tier, needed, available, short }) => (
              <span key={tier} className="crafting-tier" role="group" aria-label={`${tier} wildcards`}>
                <span className="crafting-rarity">
                  <WildcardIcon rarity={tier} />
                  <strong>{tier}</strong>
                  {short != null && short > 0 && <b>{short} short</b>}
                </span>
                <span>Need <strong>{needed}</strong> · Have <strong>{available ?? '—'}</strong></span>
              </span>
            ))}
          </span>
          <span className="crafting-action">{action}<ChevronDown size={15} aria-hidden="true" /></span>
        </summary>
        <div className="crafting-details">
          <p>{owned} of {total} copies owned · {total - owned} missing. Ordinary basic lands excluded.</p>
          <p>{inventory ? `Wild card balance as of ${formatDateTime(inventory.captured_at)}` : 'No wildcard balance recorded yet.'}</p>
          {collection.unmapped > 0 && <p>Couldn’t identify {collection.unmapped} collection entries. Costs may be high.</p>}
          {scanControls}
          {missing.length > 0 && <>
            <h4>Missing cards</h4>
            {costs.map(({ tier, needed }) => needed > 0 && (
              <div className="crafting-cards" key={tier}>
                <strong>{tier} · {needed}</strong>
                <span>{missing.filter((card) => card.tier === tier).map(({ name, copies }) => `${copies}× ${name}`).join(', ')}</span>
              </div>
            ))}
            {unknown.length > 0 && <p>Unknown rarity, excluded from totals · {unknown.join(', ')}</p>}
          </>}
        </div>
      </details>
    </section>
  );
}
