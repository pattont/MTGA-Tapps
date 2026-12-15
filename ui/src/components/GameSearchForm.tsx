import { choices, readSearch, type GameSearch } from '../gameSearch';

const labels = { result: 'Outcome', seat: 'Turn order', status: 'Draw status', mull: 'Mulligans' };

export function GameSearchForm({ search, count, apply }: {
  search?: GameSearch; count: number; apply: (search?: GameSearch) => void;
}) {
  return (
    <details className="history-tool game-search" open={Boolean(search)}>
      <summary>Advanced search {search && `· ${count} matching game${count === 1 ? '' : 's'}`}</summary>
      <form className="history-controls history-search" key={JSON.stringify(search)} onSubmit={(event) => {
        event.preventDefault();
        const data = new URLSearchParams();
        new FormData(event.currentTarget).forEach((value, key) => data.set(key, String(value)));
        const min = Number(data.get('minTurns'));
        const max = Number(data.get('maxTurns'));
        const end = event.currentTarget.querySelector<HTMLInputElement>('[name=maxTurns]')!;
        if (max && min > max) {
          end.setCustomValidity('Max turns must be at least Min turns.');
          end.reportValidity();
          end.setCustomValidity('');
          return;
        }
        apply(readSearch(data));
      }}>
        <label>Deck, opponent or commander<input type="search" name="find" maxLength={100} defaultValue={search?.find} /></label>
        {(Object.keys(choices) as (keyof typeof choices)[]).map((field) => (
          <label key={field}>{labels[field]}
            <select name={field} defaultValue={search?.[field]}>
              <option value="">Any</option>
              {Object.entries(choices[field]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        ))}
        <label>Min turns<input name="minTurns" type="number" min={1} max={999} defaultValue={search?.minTurns} /></label>
        <label>Max turns<input name="maxTurns" type="number" min={1} max={999} defaultValue={search?.maxTurns} /></label>
        <div className="history-search-actions">
          <button className="deck-export-button" type="submit">Apply</button>
          <button className="deck-neutral-button" type="reset" onClick={() => apply(undefined)}>Reset</button>
        </div>
      </form>
      <p>Bookmark this page to save your search. Games Report follows these filters. Deck Report covers the selected deck and period.</p>
    </details>
  );
}
