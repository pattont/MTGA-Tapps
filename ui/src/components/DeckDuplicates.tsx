import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FolderInput, GitCompareArrows, Trash2 } from 'lucide-react';
import { fetchDuplicates, type DuplicateDeck, type DuplicateResults } from '../deckManagerApi';
import { reviewResults, type DuplicateGroup } from '../deckDuplicateGroups';
import { DeckCompare, type CompareSide } from './DeckCompare';
import { DeckModal } from './DeckModal';

type Pair = Omit<DuplicateResults['pairs'][number], 'percent'>;
const labels = { all: 'All', exact: 'Same cards', similar: 'Similar lists', name: 'Same name' };
const PAGE = 20;

interface Props {
  scope: 'saved' | 'arena';
  refresh: number;
  removed: boolean;
  description: (id: string) => string;
  compareSide: (id: string) => CompareSide;
  busy: boolean;
  blocked: string;
  onRemove: (remove: DuplicateDeck, keep: DuplicateDeck) => void;
}

function ResultGroup({ group, description, onCompare }: {
  group: DuplicateGroup;
  description: Props['description'];
  onCompare: (pair: Pair) => void;
}) {
  const { decks, kind, percent } = group;
  const [picks, setPicks] = useState<DuplicateDeck[]>([]);
  const choose = decks.length > 2;
  const selected = choose ? picks : decks;
  const detail = kind === 'exact' ? `${decks.length} copies of this list`
    : choose ? `${decks.length} decks`
    : percent === 100 ? 'Only the main deck matches' : `${percent}% main deck match`;
  return (
    <div className={`deck-manager-toolbar deck-duplicate-pair${choose ? ' deck-duplicate-multi' : ''}`}
      role="group" aria-label={`${labels[kind]} · ${detail}`}>
      <span>
        <strong>{labels[kind]}</strong>
        <small>{detail}</small>
        {choose && <small className="deck-duplicate-prompt" aria-live="polite">
          {picks.length === 0 ? 'Select two to compare' : picks.length === 1 ? 'Select one more' : '2 selected'}
        </small>}
      </span>
      <span>{decks.map(deck => {
        const text = <span className="deck-duplicate-copy">{deck.name}<small>{description(deck.id)}</small></span>;
        if (!choose) return <span key={deck.id}>{text}</span>;
        const checked = picks.includes(deck);
        return <label key={deck.id} className="deck-duplicate-option">
          <input type="checkbox" aria-label={`Compare ${deck.name}`} checked={checked}
            disabled={!checked && picks.length === 2}
            onChange={() => setPicks(checked ? picks.filter(d => d !== deck) : [...picks, deck])} />
          {text}
        </label>;
      })}</span>
      <button disabled={selected.length !== 2} onClick={() => onCompare({ kind, left: selected[0], right: selected[1] })}>
        <GitCompareArrows size={16} />Compare
      </button>
    </div>
  );
}

function DuplicateComparison({ pair, scope, compareSide, busy, blocked, onRemove, onBack }: Props & {
  pair: Pair; onBack: () => void;
}) {
  const [choice, setChoice] = useState<{ remove: DuplicateDeck; keep: DuplicateDeck; opener: HTMLElement }>();
  const arena = scope === 'arena';
  const action = arena ? 'Remove from Arena' : 'Move to Trash';
  function side(deck: DuplicateDeck, other: DuplicateDeck): CompareSide {
    const info = compareSide(deck.id);
    const name = deck.name;
    return {
      ...info, name, source: { kind: scope, id: deck.id, version: deck.version },
      action: <span className="deck-manager-toolbar deck-duplicate-action">
        <button disabled={busy || !!blocked} aria-label={`${action} — ${name}`}
          onClick={event => setChoice({ remove: deck, keep: other, opener: event.currentTarget })}>
          {arena ? <FolderInput size={16} /> : <Trash2 size={16} />}{action}
        </button>
      </span>,
    };
  }
  return <>
    <div className="deck-manager-toolbar">
      <button autoFocus onClick={onBack}><ArrowLeft size={16} />Back to results</button>
      <span className="deck-duplicate-hint">{blocked || (arena
        ? 'Removing a deck frees an Arena slot and keeps a backup in Saved Locally.'
        : 'Moving a saved deck to Trash leaves Arena unchanged.')}</span>
    </div>
    <DeckCompare sides={[side(pair.left, pair.right), side(pair.right, pair.left)]} />
    {choice && <DeckModal title={arena ? 'Remove this deck from Arena?' : 'Move this saved deck to Trash?'}
      busy={busy} onClose={() => setChoice(undefined)} returnFocus={choice.opener} className="deck-duplicate-confirm">
      <dl>
        {[choice.remove, choice.keep].map((deck, index) => <div key={deck.id}>
          <dt>{index ? 'Keep' : arena ? 'Remove' : 'Trash'}</dt>
          <dd><strong>{deck.name}</strong><small>{compareSide(deck.id).note}</small></dd>
        </div>)}
      </dl>
      <p>{blocked || (arena
        ? 'Tapps Tracker will save and verify a backup in Saved Locally before removing this deck from Arena.'
        : 'You can restore the deck and its revisions from the Trash tab. Arena stays unchanged.')}</p>
      <div className="deck-manager-toolbar">
        <button disabled={busy} onClick={() => setChoice(undefined)}>Cancel</button>
        <button className="deck-manager-delete" disabled={busy || !!blocked}
          onClick={() => { setChoice(undefined); onRemove(choice.remove, choice.keep); }}>
          {arena ? 'Back up and remove' : 'Move to Trash'}
        </button>
      </div>
    </DeckModal>}
  </>;
}

export function DeckDuplicates(props: Props) {
  const { scope, refresh } = props;
  const names = useRef(new Map<string, Map<string, string>>());
  const [scan, setScan] = useState<{ refresh: number; results?: ReturnType<typeof reviewResults>; error?: string }>();
  const [keeper, setKeeper] = useState<DuplicateDeck>();
  const [filter, setFilter] = useState<keyof typeof labels>('all');
  const [pair, setPair] = useState<Pair>();
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const controller = new AbortController();
    fetchDuplicates(scope, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setPair(undefined);
      setScan({ refresh, results: reviewResults(data, names.current) });
    }).catch(err => {
      if (!controller.signal.aborted) setScan({ refresh, error: err instanceof Error ? err.message : 'Could not compare decks.' });
    });
    return () => controller.abort();
  }, [scope, refresh]);

  if (scan?.refresh === refresh && scan.error) return <p role="alert">{scan.error}</p>;
  if (scan?.refresh !== refresh || !scan.results) return <p role="status">Checking deck lists…</p>;
  const results = scan.results;
  if (pair) return <DuplicateComparison {...props} pair={pair} onBack={() => setPair(undefined)}
    onRemove={(remove, keep) => {
      setKeeper(pair.kind === 'exact' ? keep : undefined);
      props.onRemove(remove, keep);
    }} />;

  const remaining = props.removed && keeper ? results.copies.get(keeper.id)?.length : undefined;

  const groups = results.groups.filter(p => filter === 'all' || p.kind === filter);
  const total = results.groups.length;
  return <>
    {remaining && <p role="status" className="deck-manager-notice">
      {remaining} copies of this list remain in {scope === 'saved' ? 'Saved Locally' : 'Arena'}, including “{keeper?.name}”.
    </p>}
    <div className="deck-duplicate-summary">
      <strong>{total} {total === 1 ? 'group' : 'groups'} to review</strong>
      <span>{results.checked} {results.checked === 1 ? 'deck' : 'decks'} checked in {scope === 'saved' ? 'Saved Locally' : 'Arena'}</span>
    </div>
    <details className="deck-duplicate-rules">
      <summary>How matches are found</summary>
      <p>This search includes decks hidden by filters. It checks {scope === 'saved' ? 'the latest revision of each saved deck' : 'the last Arena scan'} and skips decks with incomplete lists or unknown cards.</p>
      <p><strong>Same cards</strong> means every section has the same cards and counts. All copies appear together, even when deck names or card printings differ.</p>
      <p><strong>Similar lists</strong> share at least 90% of the larger main deck, counting commanders and companions. For each deck, we show the closest match among decks listed before it alphabetically.</p>
      <p><strong>Same name</strong> flags decks that share a name but have different lists.</p>
    </details>
    {total > 0 && <div className="deck-manager-toolbar deck-duplicate-filters" role="group" aria-label="Match type">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(kind => (
        <button key={kind} aria-pressed={filter === kind} onClick={() => { setFilter(kind); setLimit(PAGE); }}>
          {labels[kind]} ({kind === 'all' ? total : results.groups.filter(p => p.kind === kind).length})
        </button>
      ))}
    </div>}
    {!groups.length && <p className="empty-state">{total ? 'No groups in this category.' : 'No matching decks found.'}</p>}
    {groups.slice(0, limit).map(group => (
      <ResultGroup key={group.key} group={group} description={props.description} onCompare={setPair} />
    ))}
    {groups.length > limit && <div className="deck-manager-toolbar"><button onClick={() => setLimit(limit + PAGE)}>Show more</button></div>}
  </>;
}
