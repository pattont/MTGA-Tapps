import { useEffect, useState } from 'react';
import { ArrowLeft, GitCompareArrows, Layers } from 'lucide-react';
import { fetchDuplicates, type DuplicateDeck, type DuplicateResults } from '../deckManagerApi';
import { DeckCompare, type CompareSide } from './DeckCompare';

type Pair = DuplicateResults['pairs'][number];
const labels = { all: 'All', exact: 'Same cards', similar: 'Similar lists', name: 'Same name' };
const PAGE = 20;

export function DeckDuplicates({ scope }: { scope: 'saved' | 'arena' }) {
  const [results, setResults] = useState<DuplicateResults>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<keyof typeof labels>('all');
  const [pair, setPair] = useState<Pair>();
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const controller = new AbortController();
    fetchDuplicates(scope, controller.signal).then(data => {
      if (!controller.signal.aborted) setResults(data);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not compare decks.');
    });
    return () => controller.abort();
  }, [scope]);

  if (error) return <p role="alert">{error}</p>;
  if (!results) return <p role="status">Checking lists…</p>;
  const side = ({ id, name, version }: DuplicateDeck): CompareSide => ({
    key: id, name, summary: (scope === 'saved' ? 'Saved Locally' : 'Arena') + ' · ' + id.slice(0, 8),
    art: <Layers />, source: { kind: scope, id, version },
  });
  if (pair) return <>
    <div className="deck-manager-toolbar"><button autoFocus onClick={() => setPair(undefined)}><ArrowLeft size={16} />Back to results</button></div>
    <DeckCompare sides={[side(pair.left), side(pair.right)]} />
  </>;
  const pairs = results.pairs.filter(p => filter === 'all' || p.kind === filter);
  return <>
    <p>Checked {results.checked} complete lists across {scope === 'saved' ? 'Saved Locally (latest revisions)' : 'the last Arena read'}, including decks hidden by filters.</p>
    <p className="deck-detail-note"><strong>Same cards</strong> means every section matches, including quantities. Deck names and printings can differ. <strong>Similar lists</strong> share at least 90% of the larger main deck, including commanders and companions. Each list is paired with its closest earlier match in name order.</p>
    {results.pairs.length > 0 && <div className="deck-manager-toolbar" role="group" aria-label="Match type">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(kind => (
        <button key={kind} aria-pressed={filter === kind} onClick={() => { setFilter(kind); setLimit(PAGE); }}>
          {labels[kind]} ({kind === 'all' ? results.pairs.length : results.pairs.filter(p => p.kind === kind).length})
        </button>
      ))}
    </div>}
    {!pairs.length && <p className="empty-state">No matches found.</p>}
    {pairs.slice(0, limit).map(p => (
      <div className="deck-manager-toolbar deck-duplicate-pair" key={p.left.id + ':' + p.right.id}>
        <span><strong>{labels[p.kind]}</strong>{p.kind !== 'exact' && <small>{p.percent}% main deck match</small>}</span>
        <span>{[p.left, p.right].map(d => <span key={d.id}>{d.name} <small>· {d.id.slice(0, 8)}</small></span>)}</span>
        <button onClick={() => setPair(p)}><GitCompareArrows size={16} />Compare</button>
      </div>
    ))}
    {pairs.length > limit && <div className="deck-manager-toolbar"><button onClick={() => setLimit(limit + PAGE)}>Show more</button></div>}
  </>;
}
