import type { ParsedDeckImport } from '../deckFinderImport';
import { formatDateTime } from '../format';
import { estimate } from './estimate';
import type { useCrafting } from './useCrafting';

export function CraftingEstimate({ deck, state }: { deck: ParsedDeckImport; state: ReturnType<typeof useCrafting> }) {
  const { snapshot, busy, error, load, clear } = state;
  const result = snapshot && estimate(deck, snapshot);
  return (
    <details className="history-tool">
      <summary>Crafting estimate {result && `· ${result.owned} of ${result.total} owned (basics excluded)`}</summary>
      <p>Choose a JSON collection from Settings → Export collection. It stays in this page until you leave Deck Finder.</p>
      <label className="deck-neutral-button crafting-picker">
        {snapshot ? 'Replace collection' : 'Choose collection JSON'}
        <input aria-label="Collection JSON" type="file" accept=".json" disabled={busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        void load(file);
        }} />
      </label>
      {busy && <p role="status">Checking your cards…</p>}
      {error && <p role="alert">{error}</p>}
      {snapshot && result && <>
        <p>Collection from {formatDateTime(snapshot.date)} · Wildcards {snapshot.inventory ? formatDateTime(snapshot.inventory.captured_at) : 'unknown'}</p>
        <strong>{result.message}</strong>
        <div className="history-stats">
          {result.costs.map(({ tier, needed, available }) => (
            <div key={tier}>{tier}<strong>{needed} needed · {available ?? '—'} held</strong></div>
          ))}
        </div>
        {result.missing.map(({ name, copies, tier }) => <div key={name}>{copies} × {name} · {tier ?? 'unknown rarity'}</div>)}
        <p>Includes sideboard and commanders. Skips the five ordinary basic lands. Uses the lowest Arena rarity found. Check printing availability in Arena before crafting.</p>
        <button type="button" className="deck-neutral-button" onClick={clear}>Clear collection</button>
      </>}
    </details>
  );
}
