import { useEffect, useState } from 'react';

type Odds = { sources: number; play: number; draw: number };
type Target = { sources: number; need: number; turn: number };

function OddsCell({ probability, baseline }: { probability: number; baseline: number }) {
  const points = Number(((probability - baseline) * 100).toFixed(1));
  return (
    <td>
      {(probability * 100).toFixed(1)}%
      {' '}<span className="land-change">{points === 0 ? '—' : `${points > 0 ? '+' : ''}${points.toFixed(1)}`}</span>
    </td>
  );
}

function OddsTable({ query, sources, custom }: { query: string; sources: number; custom: boolean }) {
  const [rows, setRows] = useState<Odds[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/mana-odds?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setRows(data.rows ?? []);
      } catch {
        if (!controller.signal.aborted) setRows([]);
      }
    }
    void load();
    return () => controller.abort();
  }, [query]);

  if (!rows) return <p role="status">Calculating odds…</p>;
  const base = rows.find(row => row.sources === sources);
  if (!base) return <p role="alert">Couldn’t calculate odds. Check the dashboard connection.</p>;
  return (
    <table aria-label="Chance of seeing enough sources">
      <thead>
        <tr>
          <th scope="col">{custom ? 'Sources' : 'Land count'}</th>
          <th scope="col">On the play</th>
          <th scope="col">On the draw</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.sources} className={row === base ? 'land-baseline' : undefined}>
            <th scope="row">{row.sources}{' '}{row === base && <span>{custom ? 'Selected' : 'Current'}</span>}</th>
            <OddsCell probability={row.play} baseline={base.play} />
            <OddsCell probability={row.draw} baseline={base.draw} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CustomTarget({ size, target, apply }: { size: number; target: Target; apply: (value: Target) => void }) {
  return (
    <form onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      apply({ sources: Number(data.get('sources')), need: Number(data.get('need')), turn: Number(data.get('turn')) });
    }}>
      <p>For a single color, count the cards that can produce it.</p>
      <div className="history-controls">
        <label>Sources in deck<input type="number" name="sources" required min={0} max={size} defaultValue={target.sources} /></label>
        <label>See at least<input type="number" name="need" required min={1} max={10} defaultValue={target.need} /></label>
        <label>By your turn<input type="number" name="turn" required min={1} max={10} defaultValue={target.turn} /></label>
        <button className="deck-export-button" type="submit">Apply</button>
      </div>
      <p>Showing the chance of seeing at least {target.need} {target.need === 1 ? 'source' : 'sources'} by your turn {target.turn}.</p>
    </form>
  );
}

export function ManaOdds({ size, lands }: { size: number; lands: number }) {
  const [choice, setChoice] = useState('3');
  const [target, setTarget] = useState({ sources: lands, need: 3, turn: 3 });
  const custom = choice === 'custom';
  const { sources, need, turn } = custom ? target : { sources: lands, need: Number(choice), turn: Number(choice) };
  const query = `size=${size}&sources=${sources}&need=${need}&turn=${turn}`;
  return (
    <div className="land-odds">
      <div className="land-heading">
        <h4>Compare {custom ? 'sources' : 'land counts'}</h4>
        <select aria-label="Draw target" value={choice} onChange={event => setChoice(event.target.value)}>
          {[2, 3, 4, 5].map(n => <option key={n} value={n}>{n} lands by your turn {n}</option>)}
          <option value="custom">Custom sources</option>
        </select>
      </div>
      {custom && <CustomTarget size={size} target={target} apply={setTarget} />}
      <div aria-live="polite">
        <OddsTable key={query} query={query} sources={sources} custom={custom} />
      </div>
      <p>
        +/− shows the change in percentage points at a fixed size of {size} cards.
        {' '}Odds assume a random seven and normal draws, with no mulligans or hand smoothing. Tapped lands count.
      </p>
    </div>
  );
}
