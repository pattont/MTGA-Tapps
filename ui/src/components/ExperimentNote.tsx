import { useState } from 'react';
import type { DeckVersionRow } from '../api';

function read(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/** Scope a question to the actual observations. Version numbers change under filters. */
export function ExperimentNote({ deck, pair }: { deck: string; pair: DeckVersionRow[] }) {
  if (pair.some((row) => !row.first_played)) return null;
  const key = 'tapps.experiment.' + JSON.stringify([deck, ...pair.map((row) => row.first_played)]);
  return <Question key={key} storageKey={key} />;
}

function Question({ storageKey }: { storageKey: string }) {
  const [saved, setSaved] = useState(() => read(storageKey));
  const [question, setQuestion] = useState(saved);
  const [error, setError] = useState(false);
  function store(value: string) {
    try {
      if (value) localStorage.setItem(storageKey, value);
      else localStorage.removeItem(storageKey);
      setSaved(value);
      setQuestion(value);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return <>
    <form className="history-controls" onSubmit={(event) => {
      event.preventDefault();
      store(question.trim());
    }}>
      <label style={{ flex: '1 1 300px' }}>Experiment question
        <input value={question} maxLength={180} placeholder="Does adding a land help against aggro?"
          onChange={(event) => setQuestion(event.target.value)} />
      </label>
      <button type="submit" className="deck-neutral-button" disabled={!question.trim() || question.trim() === saved}>
        Save question
      </button>
      {saved && <button type="button" className="deck-neutral-button" onClick={() => store('')}>Remove question</button>}
    </form>
    {error ? <p role="alert">Couldn’t save this question in the browser.</p>
      : saved && <p role="status">Saved in this browser for these two first-played dates, in this order.</p>}
  </>;
}
