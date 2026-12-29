import { DECK_GAME_MINIMUMS } from '../routes';

export function DeckMinimumGames({ value, onChange }: { value: number; onChange: (minimum: number) => void }) {
  return (
    <label className="filter-field">
      <span className="filter-field-label">Min. games</span>
      <select aria-label="Minimum games" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        <option value={0}>All</option>
        {DECK_GAME_MINIMUMS.map((minimum) => <option key={minimum} value={minimum}>{minimum}+</option>)}
      </select>
    </label>
  );
}
