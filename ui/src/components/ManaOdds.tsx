import { useState } from 'react';

type Odds = { sources: number; play: number; draw: number };
const labels = ['On the play', 'On the draw'];

export function ManaOdds({ size, lands }: { size: number; lands: number }) {
  const [rows, setRows] = useState<Odds[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [target, setTarget] = useState(lands);
  if (size < 7 || size > 250) return null;
  return <details className="history-tool">
    <summary>Mana base analyzer · {size} cards in the library before drawing</summary>
    <p>Start with all lands, or enter the number that produce a chosen color. Compare up to two fewer or two more sources at the same deck size.</p>
    <form onChange={() => setRows([])} onSubmit={async (event) => {
      event.preventDefault();
      const query = new URLSearchParams({ size: String(size) });
      new FormData(event.currentTarget).forEach((value, key) => query.set(key, String(value)));
      setPending(true);
      setError(false);
      setTarget(Number(query.get('sources')));
      try {
        const response = await fetch(`/api/mana-odds?${query}`);
        if (!response.ok) throw new Error();
        setRows((await response.json()).rows);
      } catch {
        setError(true);
      } finally {
        setPending(false);
      }
    }}>
      <div className="history-controls">
        <label>Sources in deck<input type="number" name="sources" required min={0} max={size} defaultValue={lands} disabled={pending} /></label>
        <label>See at least<input type="number" name="need" required min={1} max={10} defaultValue={3} disabled={pending} /></label>
        <label>By turn<input type="number" name="turn" required min={1} max={10} defaultValue={3} disabled={pending} /></label>
        <button className="deck-export-button" type="submit" disabled={pending}>Calculate odds</button>
      </div>
    </form>
    {error && <p role="alert">Couldn’t calculate odds. Check the dashboard connection.</p>}
    {rows.length > 0 && <div className="history-stats" aria-live="polite">
      {rows.map((row) => <div key={row.sources}>
        {row.sources} {row.sources === 1 ? 'source' : 'sources'} {row.sources === target && '· selected'}
        {[row.play, row.draw].map((p, i) => <strong key={i}>{labels[i]} · {(p * 100).toFixed(1)}%</strong>)}
      </div>)}
    </div>}
    <p>Chance of seeing enough sources in a random seven plus normal draws. Excludes mulligans, hand smoothing, extra draws and whether the lands enter tapped.</p>
  </details>;
}
