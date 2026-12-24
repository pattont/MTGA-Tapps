import { useState } from 'react';
import { CircleCheck, CircleDashed, Columns3, TriangleAlert, X } from 'lucide-react';
import { MAX_DECK_COLUMNS } from '../opponentGrid';
import { LOW_SAMPLE } from '../matchups';
import { useBatchedCardImage } from '../useBatchedCardImage';
import { GRID_CHOICES_KEY, MINIMUMS, type Choices, type PlanState, type OverviewOpponent } from '../useMatchupOverview';
import { DeckModal } from './DeckModal';

const PLAN = {
  saved: { label: 'Saved plan', icon: CircleCheck },
  changed: { label: 'List changed', icon: TriangleAlert },
  missing: { label: 'No plan', icon: CircleDashed },
};

function PlanIcon({ state }: { state: PlanState }) {
  const Icon = PLAN[state].icon;
  return <Icon className={'grid-plan-' + state} size={15} aria-hidden="true" />;
}

export function PlanLink({ state, href, label }: { state: PlanState; href: string; label: string }) {
  const title = PLAN[state].label + ' · Open sideboard guide for ' + label;
  return <a className="grid-plan-link" href={href} title={title} aria-label={title}><PlanIcon state={state} /></a>;
}

export function MatchupArt({ card }: { card?: string | null }) {
  const url = useBatchedCardImage({ name: card || undefined, size: 'art_crop', single: false });
  return <span className="grid-opponent-art" aria-hidden="true"
    style={url ? { backgroundImage: 'url("' + url + '")' } : undefined} />;
}

export function MatchupGridTools({ choices, onChange, available, columns, showPlans, storageKey = GRID_CHOICES_KEY }: {
  storageKey?: string;
  choices: Choices;
  onChange: (choices: Choices) => void;
  available: string[];
  columns: string[];
  showPlans: boolean;
}) {
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  function change(patch: Partial<Choices>) {
    const next = { ...choices, ...patch };
    onChange(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Tab storage is optional. */ }
  }
  return (
    <div className="grid-match-tools">
      <label>Min. games
        <select value={choices.minimum} onChange={(event) => change({ minimum: Number(event.target.value) })}>
          {MINIMUMS.map((n) => <option key={n} value={n}>{n === 1 ? 'Any' : n + '+'}</option>)}
        </select>
      </label>
      <label title={'Hide opponent rows with fewer than ' + LOW_SAMPLE + ' wins and losses combined'}>
        <input type="checkbox" checked={choices.hideSmall}
          onChange={(event) => change({ hideSmall: event.target.checked })} />
        Hide small samples
      </label>
      {showPlans && (
        <div className="grid-plan-key">
          <b>Sideboard</b>
          {(['saved', 'changed', 'missing'] as const).map((state) =>
            <span key={state}><PlanIcon state={state} />{PLAN[state].label}</span>)}
        </div>
      )}
      {available.length > 1 && (
        <button className="grid-compare" type="button" onClick={(e) => setOpener(e.currentTarget)}>
          <Columns3 aria-hidden="true" size={15} /> Compare decks ({columns.length})
        </button>
      )}
      {opener && <ColumnChooser available={available} columns={columns} opener={opener}
        onClose={() => setOpener(null)} onApply={(selected) => { change({ selected }); setOpener(null); }} />}
    </div>
  );
}

function ColumnChooser({ available, columns, opener, onClose, onApply }: {
  available: string[];
  columns: string[];
  opener: HTMLButtonElement;
  onClose: () => void;
  onApply: (selected?: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(columns);
  const results = available.filter((name) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const remove = (name: string) => setPicked(picked.filter((n) => n !== name));
  return (
    <DeckModal title="Compare decks" subtitle={'Choose up to ' + MAX_DECK_COLUMNS + ' columns. Totals include all decks.'}
      className="grid-chooser" busy={false} returnFocus={opener} onClose={onClose}>
      <div className="grid-choices-summary">
        <strong aria-live="polite">{picked.length} of {MAX_DECK_COLUMNS} selected</strong>
        <button type="button" onClick={() => setPicked([])}>Clear all</button>
      </div>
      <div className="grid-choices-picked">
        {picked.map((name) => <button type="button" key={name} onClick={() => remove(name)} aria-label={'Remove ' + name}>
          {name}<X size={14} aria-hidden="true" />
        </button>)}
      </div>
      <input type="search" aria-label="Search your decks" placeholder="Search your decks" value={search}
        onChange={(e) => setSearch(e.target.value)} />
      <div className="grid-choice-list">
        {!results.length && <p>No matching decks.</p>}
        {results.map((name) => {
          const checked = picked.includes(name);
          return <label key={name}>
            <input type="checkbox" checked={checked} disabled={!checked && picked.length >= MAX_DECK_COLUMNS}
              onChange={() => checked ? remove(name) : setPicked([...picked, name])} />
            {name}
          </label>;
        })}
      </div>
      <div className="grid-choice-actions">
        <button type="button" onClick={() => onApply()}>Use most played</button>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" disabled={!picked.length} onClick={() => onApply(picked)}>Apply</button>
      </div>
    </DeckModal>
  );
}


export function RecentResults({ results, unit = 'games' }: { results: OverviewOpponent['recent']; unit?: string }) {
  const recent = results.slice().reverse();
  const label = 'Recent ' + unit + ', newest on the right · ' + recent.join(', ');
  return <span className="grid-recent" title={label} role="img" aria-label={label}>
    {recent.map((result, i) => <span key={i} data-result={result}>{result[0].toUpperCase()}</span>)}
  </span>;
}
