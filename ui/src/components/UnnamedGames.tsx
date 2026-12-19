import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { fetchDeckRenames, fetchDeckTypes, saveGameDeckName } from '../api';
import { colorComboLabel } from '../colorCombos';
import { formatDateTime, outcomeLabel, outcomeTone } from '../format';
import { gameRouteHash } from '../routes';
import { Badge } from './Badge';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { DeckModal } from './DeckModal';
import { DeckNameEditor } from './DeckNameEditor';
import './unnamedGames.css';

interface UnnamedGame {
  game_id: string;
  started_at: string;
  deck: string;
  format: string;
  format_label: string;
  outcome: string;
  colors: string;
  cards: string[];
  editable: boolean;
}

interface UnnamedGamesProps {
  query: string;
  onClose: () => void;
  onChanged: () => void;
  returnFocus: HTMLElement | null;
}

const PAGE_SIZE = 8;

function NameGame({
  game, onSave, onCancel,
}: {
  game: UnnamedGame;
  onSave: (colors: string, type: string) => Promise<void>;
  onCancel: () => void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [usedTypes, setUsedTypes] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    editor.current?.scrollIntoView?.({ block: 'nearest' });
    fetchDeckTypes(game.format, controller.signal).then(
      (loaded) => { if (!controller.signal.aborted) setTypes(loaded); },
      () => undefined,
    );
    fetchDeckRenames(undefined, controller.signal).then(
      (loaded) => { if (!controller.signal.aborted) setUsedTypes(loaded.used_types); },
      () => undefined,
    );
    return () => controller.abort();
  }, [game.format]);

  return (
    <div className="unnamed-game-editor" ref={editor}>
      <DeckNameEditor
        colors={game.colors}
        type=""
        types={['Non-Meta', ...types]}
        usedTypes={usedTypes}
        saveLabel="Save name"
        note={<p className="unnamed-editor-note">The name applies to every game of this match. Choose Non-Meta for a deck outside the usual archetypes, or enter a type of your own.</p>}
        onSave={onSave}
        onCancel={onCancel}
      />
    </div>
  );
}

/** Name previously unidentified decks in the selected Matchups view. */
export function UnnamedGames({ query, onClose, onChanged, returnFocus }: UnnamedGamesProps) {
  const [games, setGames] = useState<UnnamedGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const count = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/personal-meta/unnamed?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Could not read unnamed games (HTTP ${response.status}).`);
        return await response.json() as { games: UnnamedGame[] };
      })
      .then(({ games: next }) => {
        if (controller.signal.aborted) return;
        setGames(next);
        setPage((current) => Math.min(current, Math.max(0, Math.ceil(next.length / PAGE_SIZE) - 1)));
        setLoading(false);
        setError('');
      }, (reason: unknown) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setError(reason instanceof Error ? reason.message : 'Could not read unnamed games.');
      });
    return () => controller.abort();
  }, [query, reload]);

  function refresh() {
    setLoading(true);
    setError('');
    setReload((current) => current + 1);
  }

  async function save(game: UnnamedGame, colors: string, type: string) {
    setSaving(true);
    try {
      const answer = await saveGameDeckName(game.game_id, colors, type);
      setNotice(`Saved ${answer.name ?? type} for the match.`);
      setEditing(null);
      count.current?.focus();
      refresh();
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  const first = page * PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(games.length / PAGE_SIZE));

  return (
    <DeckModal title="Unnamed opponent decks" busy={saving} onClose={onClose} returnFocus={returnFocus} wide className="unnamed-games-modal">
      <div className="unnamed-games-body">
        <p className="unnamed-games-intro">Use the colors and up to six cards you saw to name a deck. Short games may have too few clues.</p>
        <p role="status" tabIndex={-1} ref={count} className="unnamed-games-count">
          {notice ? <span className="unnamed-games-saved">{notice} </span> : null}
          {loading ? 'Reading games…' : error ? '' : `${games.length} unnamed ${games.length === 1 ? 'game' : 'games'}`}
        </p>
        {error ? (
          <p role="alert" className="unnamed-games-error">{error} <button type="button" onClick={refresh}>Try again</button></p>
        ) : !loading && games.length === 0 ? (
          <p className="empty-state">There are no unnamed games in this period.</p>
        ) : !loading ? (
          <ol className="unnamed-games-list">
            {games.slice(first, first + PAGE_SIZE).map((game) => {
              const isEditing = editing === game.game_id;
              return (
                <li className="unnamed-game" key={game.game_id}>
                  <div className="unnamed-game-row">
                    <div className="unnamed-game-facts">
                      <div className="unnamed-game-title">
                        <Badge tone={outcomeTone(game.outcome)}>{outcomeLabel(game.outcome)}</Badge>
                        <strong>{game.deck}</strong>
                      </div>
                      <small>{formatDateTime(game.started_at)} · {game.format_label}</small>
                    </div>
                    <div className="unnamed-game-evidence">
                      <div className="unnamed-game-colors">
                        <ColorPips colors={game.colors} />
                        <strong>{colorComboLabel(game.colors) ?? 'Colors unknown'}</strong>
                      </div>
                      <div className="unnamed-game-cards">
                        {game.cards.length ? game.cards.map((card) => <CardLink previewOnly key={card} cardName={card} />) : <span>No cards recorded</span>}
                      </div>
                    </div>
                    <div className="unnamed-game-actions">
                      <a href={gameRouteHash(game.game_id)} target="_blank" rel="noreferrer">Game details<span className="visually-hidden"> (opens a new tab)</span> ↗</a>
                      {game.editable ? (
                        <button type="button" className="deck-name-change" disabled={Boolean(editing)}
                          onClick={(event) => { opener.current = event.currentTarget; setEditing(game.game_id); setNotice(''); }}>
                          <Pencil aria-hidden="true" /> Name deck
                        </button>
                      ) : <small>Editing unavailable</small>}
                    </div>
                  </div>
                  {isEditing ? (
                    <NameGame game={game} onSave={(colors, type) => save(game, colors, type)} onCancel={() => {
                      setEditing(null);
                      requestAnimationFrame(() => opener.current?.focus());
                    }} />
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        {!loading && !error && pages > 1 ? (
          <nav className="unnamed-games-pagination" aria-label="Unnamed games pages">
            <button type="button" disabled={page === 0 || Boolean(editing)} onClick={() => setPage((current) => current - 1)}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button type="button" disabled={page + 1 === pages || Boolean(editing)} onClick={() => setPage((current) => current + 1)}>Next</button>
          </nav>
        ) : null}
      </div>
    </DeckModal>
  );
}
