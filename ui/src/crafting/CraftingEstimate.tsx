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
  const facts = info?.crafting;
  if (!facts) return <p className="section-description">{info ? 'Crafting data unavailable.' : 'Checking wildcards…'}</p>;
  const { collection, inventory, scan_platform: platform } = facts;
  const { costs, total, owned, missing, unknown } = estimate(deck, facts);
  const canScan = platform === 'macos' || platform === 'windows';
  const incomplete = unknown.length > 0 || Boolean(collection?.unmapped);
  const costLabel = collection ? 'Need' : 'Cost';
  const action = scan.running ? 'Scanning…' : scan.message ? 'Scan failed'
    : !collection && canScan ? 'Scan collection' : incomplete ? 'Partial estimate'
    : collection && total === owned ? 'All owned' : 'Details';

  return (
    <section className="crafting" aria-label="Deck crafting calculator">
      <details>
        <summary>
          <span className="crafting-heading">
            <strong>Wild Cards</strong>
            <span>{collection ? `Last scan ${formatDateTime(collection.scanned_at)}` : 'Full deck · No scan yet'}</span>
          </span>
          <span className="crafting-costs">
            {costs.map(({ tier, needed, available, short }) => (
              <span key={tier} className="crafting-tier" role="group" aria-label={`${tier} wildcards`}>
                <span className="crafting-rarity">
                  <WildcardIcon rarity={tier} />
                  <strong>{tier}</strong>
                  {short != null && short > 0 && <b>{short} short</b>}
                </span>
                <span>{costLabel} <strong>{needed}</strong> · Have <strong>{available ?? '—'}</strong></span>
              </span>
            ))}
          </span>
          <span className="crafting-action">{action}<ChevronDown size={15} aria-hidden="true" /></span>
        </summary>
        <div className="crafting-details">
          <p>{collection
            ? `${owned} of ${total} copies owned · ${total - owned} missing.`
            : 'Full deck cost before deducting owned cards.'} Ordinary basic lands excluded.</p>
          <p>{inventory ? `Wild card balance as of ${formatDateTime(inventory.captured_at)}` : 'No wildcard balance recorded yet.'}</p>
          {collection && collection.unmapped > 0 && <p>Couldn’t identify {collection.unmapped} collection entries. Costs may be high.</p>}
          {canScan && <div className="crafting-scan">
            <button type="button" className="deck-neutral-button" onClick={() => void scan.start()} disabled={scan.running}>
              <RefreshCw size={14} aria-hidden="true" />
              {scan.running ? 'Scanning…' : collection ? 'Rescan collection' : 'Scan collection'}
            </button>
            <span>Open Decks in Arena outside a match. Saves counts locally for this tracker.
              {platform === 'macos' && ' macOS asks for administrator permission.'}</span>
          </div>}
          {scan.message && <p role={scan.running ? 'status' : 'alert'}>{scan.message}</p>}
          {missing.length > 0 && <>
            <h4>{collection ? 'Missing cards' : 'Full list'}</h4>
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
